import { t, translateHtml } from './i18n.js';
import { normalizeWord, spellingWords } from './spelling-text.js';

const storageKey = 'markdown-editor.spelling.v1';
export function installSpelling(ctx) {
  const { editor, history, rememberSelection, showNotice } = ctx;
  let settings = { mode: 'both', personal: [], projects: {}, terms: {} };
  try { const saved = JSON.parse(localStorage.getItem(storageKey)); if (saved && ['both', 'uk', 'en', 'off'].includes(saved.mode)) settings = { ...settings, mode: saved.mode, personal: Array.isArray(saved.personal) ? saved.personal.filter(value => typeof value === 'string').slice(0, 2000) : [], projects: saved.projects && typeof saved.projects === 'object' ? saved.projects : {}, terms: saved.terms && typeof saved.terms === 'object' ? saved.terms : {} }; } catch { /* Defaults remain usable without saved settings. */ }
  for (const map of [settings.projects, settings.terms]) for (const key of Object.keys(map)) map[key] = Array.isArray(map[key]) ? map[key].filter(value => typeof value === 'string').slice(0, 2000) : [];
  let worker, timer, generation = 0, serial = 0, working = false, composing = false, issues = [], target = null;
  const pending = new Map(), ignored = new Map(), ignoredOnce = new Map();
  const status = document.createElement('button'); status.id = 'spelling-status'; status.setAttribute('aria-haspopup', 'dialog'); document.querySelector('footer').append(status);
  const menuButton = document.createElement('button'); menuButton.id = 'spelling-command'; menuButton.textContent = t('Spelling and terminology…'); document.querySelector('[data-menu=edit] .menu-popup').append(menuButton);
  const dialog = document.createElement('dialog'); dialog.id = 'spelling-dialog'; dialog.setAttribute('aria-labelledby', 'spelling-title');
  dialog.innerHTML = translateHtml('<h2 id="spelling-title">Spelling and terminology</h2><p>Offline checking. Corrections are applied only when you choose them.</p><label>Checking language<select id="spelling-language"><option value="both">Ukrainian + English</option><option value="uk">Ukrainian</option><option value="en">English (US)</option><option value="off">Off</option></select></label><label>Personal dictionary (one word per line)<textarea id="spelling-personal" rows="4" maxlength="100000" spellcheck="false"></textarea></label><label>Project dictionary (one word per line)<textarea id="spelling-project" rows="4" maxlength="100000" spellcheck="false"></textarea></label><p id="spelling-project-name"></p><label>Preferred terms (old term = preferred term)<textarea id="spelling-terms" rows="4" maxlength="100000" spellcheck="false"></textarea></label><p>Project settings apply to files in the same folder. Unsaved documents use personal settings only. Code, diagrams, URLs and protected Markdown are skipped.</p><div class="dialog-actions"><button id="spelling-cancel">Cancel</button><button id="spelling-apply" class="primary">Apply</button></div>');
  document.body.append(dialog);
  function projectKey() { return ctx.documentKey?.replace(/[/\\][^/\\]+$/, '').toLowerCase() ?? ''; }
  function save() { try { localStorage.setItem(storageKey, JSON.stringify(settings)); return true; } catch { showNotice(t('Spelling settings could not be saved. Changes remain available for this session.'), true); return false; } }
  function open() {
    if (ctx.busy) return;
    rememberSelection(); const key = projectKey();
    dialog.querySelector('#spelling-language').value = settings.mode;
    dialog.querySelector('#spelling-personal').value = settings.personal.join('\n');
    dialog.querySelector('#spelling-project').value = (settings.projects[key] ?? []).join('\n');
    dialog.querySelector('#spelling-project').disabled = !key;
    dialog.querySelector('#spelling-project-name').textContent = key || t('Save the document to enable a project dictionary.');
    dialog.querySelector('#spelling-terms').value = (settings.terms[key] ?? []).join('\n');
    dialog.showModal();
  }
  status.onclick = menuButton.onclick = open;
  dialog.querySelector('#spelling-cancel').onclick = () => dialog.close();
  dialog.querySelector('#spelling-apply').onclick = () => {
    const lines = id => [...new Set(dialog.querySelector(id).value.split(/\r?\n/).map(value => value.trim()).filter(Boolean))].slice(0, 2000);
    settings.mode = dialog.querySelector('#spelling-language').value;
    settings.personal = lines('#spelling-personal');
    const key = projectKey(); if (key) settings.projects[key] = lines('#spelling-project');
    settings.terms[key] = lines('#spelling-terms'); save(); dialog.close(); update();
  };
  function request(message) {
    if (!worker) {
      worker = new Worker(new URL('./spelling-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = event => { const entry = pending.get(event.data.id); if (entry) { pending.delete(event.data.id); clearTimeout(entry.timer); event.data.error ? entry.reject(new Error('Spelling unavailable')) : entry.resolve(event.data); } };
      worker.onerror = () => { for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('Spelling unavailable')); } pending.clear(); worker?.terminate(); worker = null; };
    }
    const id = ++serial;
    return new Promise((resolve, reject) => { const timeout = setTimeout(() => { pending.delete(id); reject(new Error('Spelling timed out')); worker?.terminate(); worker = null; }, 30000); pending.set(id, { resolve, reject, timer: timeout }); worker.postMessage({ id, ...message }); });
  }
  function textBlocks() {
    const blocks = new Map(); const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let node, length = 0;
    while ((node = walker.nextNode())) {
      const block = node.parentElement.closest('p,h1,h2,h3,h4,h5,h6,li,td,th,blockquote') ?? editor;
      if (!blocks.has(block)) blocks.set(block, { text: '', nodes: [] });
      const run = blocks.get(block);
      if (node.nodeType !== 3) { if (node.tagName === 'BR') run.text += '\n'; continue; }
      if (node.parentElement.closest('code,pre,.opaque,[contenteditable=false],[data-mermaid-preview]')) { run.text += '\n'; continue; }
      const available = Math.max(0, 300000 - length);
      run.nodes.push({ node, start: run.text.length }); run.text += node.data.slice(0, available); length += node.length;
      if (length > 300000) break;
    }
    const result = [...blocks.values()]; result.limited = length > 300000; return result;
  }
  function rangeFor(run, start, end) {
    const first = run.nodes.find(item => item.start + item.node.length > start), last = run.nodes.find(item => item.start + item.node.length >= end);
    if (!first || !last) return null;
    const range = document.createRange(); range.setStart(first.node, start - first.start); range.setEnd(last.node, end - last.start); return range;
  }
  function clear() { issues = []; CSS.highlights?.delete('spelling-errors'); CSS.highlights?.delete('terminology-hints'); }
  async function check() {
    if (working) { timer = setTimeout(check, 250); return; }
    const version = generation, documentId = ctx.documentId;
    if (settings.mode === 'off' || editor.hidden || ctx.busy || composing) { clear(); status.textContent = settings.mode === 'off' ? t('Spelling: off') : t('Spelling'); return; }
    const blocks = textBlocks(), occurrences = [];
    const allowed = new Set([...settings.personal, ...(settings.projects[projectKey()] ?? []), ...(ignored.get(documentId) ?? [])].map(normalizeWord));
    let count = 0;
    for (const [blockIndex, run] of blocks.entries()) for (const token of spellingWords(run.text)) {
      if (count++ >= 6000) break;
      if (!allowed.has(normalizeWord(token.word))) occurrences.push({ ...token, run, blockIndex });
    }
    const words = [...new Set(occurrences.map(item => item.word))];
    working = true; status.textContent = t('Checking spelling…');
    try {
      const result = words.length ? await request({ type: 'check', mode: settings.mode, words }) : { incorrect: [] };
      if (version !== generation || documentId !== ctx.documentId) return;
      const incorrect = new Set(result.incorrect); clear();
      for (const item of occurrences) if (incorrect.has(item.word)) {
        const key = `${item.blockIndex}:${item.start}:${item.word}`;
        if (ignoredOnce.get(documentId)?.has(key)) continue;
        const range = rangeFor(item.run, item.start, item.end); if (range) issues.push({ word: item.word, range, key, documentId });
      }
      for (const line of (settings.terms[projectKey()] ?? []).slice(0, 100)) {
        const index = line.indexOf('='); if (index < 1) continue;
        const old = line.slice(0, index).trim(), preferred = line.slice(index + 1).trim(); if (!old || !preferred || old.length > 80 || preferred.length > 120) continue;
        for (const run of blocks) {
          const lower = run.text.toLocaleLowerCase('uk'), needle = old.toLocaleLowerCase('uk'); let at = 0;
          while ((at = lower.indexOf(needle, at)) >= 0) {
            const end = at + old.length;
            if (!/[\p{L}\p{M}\d_]/u.test(run.text[at - 1] ?? '') && !/[\p{L}\p{M}\d_]/u.test(run.text[end] ?? '')) {
              const range = rangeFor(run, at, end); if (range) issues.push({ word: run.text.slice(at, end), range, preferred, documentId });
            }
            at = end; if (issues.length >= 2000) break;
          }
        }
      }
      issues = issues.slice(0, 2000);
      if (globalThis.Highlight) { CSS.highlights.set('spelling-errors', new Highlight(...issues.filter(item => !item.preferred).map(item => item.range))); CSS.highlights.set('terminology-hints', new Highlight(...issues.filter(item => item.preferred).map(item => item.range))); }
      status.textContent = count > 6000 || blocks.limited ? t('Spelling: limited check') : t('Spelling: {0}', issues.length); status.title = t('Spelling and terminology…');
    } catch { if (version === generation) { clear(); status.textContent = t('Spelling unavailable'); } }
    finally { working = false; }
  }
  function update() { generation++; clearTimeout(timer); clear(); status.disabled = menuButton.disabled = ctx.busy; status.textContent = settings.mode === 'off' ? t('Spelling: off') : editor.hidden || ctx.busy ? t('Spelling') : t('Checking spelling…'); timer = setTimeout(check, 600); }
  editor.addEventListener('compositionstart', () => { composing = true; update(); }); editor.addEventListener('compositionend', () => { composing = false; update(); });
  function replace(issue, replacement) {
    if (ctx.busy || editor.hidden || issue.documentId !== ctx.documentId || !issue.range.startContainer.isConnected || issue.range.toString() !== issue.word) return;
    history.before(); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(issue.range); editor.focus();
    document.execCommand('insertText', false, replacement); rememberSelection(); ctx.changed();
  }
  const context = document.querySelector('#context-menu'), section = document.createElement('div'); section.id = 'spelling-context'; context.prepend(section);
  function button(label, action) { const button = document.createElement('button'); button.setAttribute('role', 'menuitem'); button.textContent = label; button.onpointerdown = event => event.preventDefault(); button.onclick = action; return button; }
  function contextAt(caret) {
    section.replaceChildren(); target = null;
    if (!caret) return;
    target = issues.find(item => item.preferred && item.range.isPointInRange(caret.startContainer, caret.startOffset)) ?? issues.find(item => item.range.isPointInRange(caret.startContainer, caret.startOffset));
    if (!target) return;
    const issue = target;
    const label = document.createElement('small'); label.textContent = issue.preferred ? t('Preferred term: {0}', issue.word) : t('Spelling: {0}', issue.word); section.append(label);
    if (issue.preferred) section.append(button(issue.preferred, () => replace(issue, issue.preferred)));
    else {
      section.append(button(t('Ignore once'), () => { if (!ignoredOnce.has(ctx.documentId)) ignoredOnce.set(ctx.documentId, new Set()); ignoredOnce.get(ctx.documentId).add(issue.key); update(); }), button(t('Ignore in this document'), () => { if (!ignored.has(ctx.documentId)) ignored.set(ctx.documentId, new Set()); ignored.get(ctx.documentId).add(issue.word); update(); }), button(t('Add to personal dictionary'), () => { settings.personal.push(issue.word); save(); update(); }));
      if (projectKey()) section.append(button(t('Add to project dictionary'), () => { (settings.projects[projectKey()] ??= []).push(issue.word); save(); update(); }));
      request({ type: 'suggest', word: issue.word }).then(result => {
        if (target !== issue || context.hidden || issue.documentId !== ctx.documentId) return;
        for (const value of [...result.suggestions].reverse()) label.after(button(value, () => replace(issue, value)));
        const rect = context.getBoundingClientRect(); context.style.top = `${Math.max(8, Math.min(rect.top, innerHeight - context.offsetHeight - 8))}px`;
      }).catch(() => {});
    }
    const divider = document.createElement('div'); divider.className = 'menu-divider'; section.append(divider);
  }
  editor.addEventListener('contextmenu', event => contextAt(document.caretRangeFromPoint(event.clientX, event.clientY)), true);
  update();
  return { update, open, contextAt, reset() { ignored.delete(ctx.documentId); ignoredOnce.delete(ctx.documentId); update(); }, get issues() { return issues.map(item => ({ word: item.word, preferred: item.preferred })); } };
}
