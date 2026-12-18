import { t, translateHtml } from './i18n.js';
import { listSnapshots, snapshotContent, saveSnapshot, removeSnapshot } from './snapshots.js';

const templateKey = 'markdown-editor.templates.v1';
const builtins = [
  { id: 'meeting', name: 'Meeting notes', source: '# Meeting notes\n\n## Date and participants\n\n## Agenda\n\n## Decisions\n\n## Action items\n\n- [ ] Action — owner — due date\n' },
  { id: 'incident', name: 'Incident report', source: '# Incident report\n\n## Summary\n\n## Impact\n\n## Timeline\n\n## Root cause\n\n## Corrective actions\n\n- [ ] Action — owner — due date\n' },
  { id: 'decision', name: 'Decision record', source: '# Decision record\n\n## Context\n\n## Options\n\n## Decision\n\n## Consequences\n' },
  { id: 'snippet', name: 'Action item', source: '- [ ] Action — owner — due date\n' }
];
export function installAuthoring(ctx) {
  let templates = [];
  try { const saved = JSON.parse(localStorage.getItem(templateKey)); if (Array.isArray(saved)) templates = saved.filter(item => typeof item.id === 'string' && typeof item.name === 'string' && typeof item.source === 'string').slice(0, 20); } catch { /* Built-in templates remain available. */ }
  function dialog(id, markup) { const element = document.createElement('dialog'); element.id = id; element.className = 'authoring-dialog'; element.innerHTML = translateHtml(markup); element.querySelector('h2').id = id + '-title'; element.setAttribute('aria-labelledby', id + '-title'); document.body.append(element); element.querySelectorAll('[data-close]').forEach(button => button.onclick = () => element.close()); return element; }
  function command(label, target, open) { const button = document.createElement('button'); button.textContent = t(label); button.dataset.authoring = label; button.onclick = () => { if (!ctx.busy) { ctx.rememberSelection(); open(); } }; document.querySelector(target).append(button); return button; }
  const templateDialog = dialog('templates-dialog', '<h2>Templates and snippets</h2><label>Template<select id="template-choice"></select></label><label>Name<input id="template-name" maxlength="100"></label><label>Markdown<textarea id="template-source" rows="14" maxlength="200000" spellcheck="false"></textarea></label><p>Insert at the current selection, or create a new unsaved document. Templates do not run scripts.</p><div class="dialog-actions"><button data-close>Cancel</button><button id="template-save">Save template</button><button id="template-delete">Delete template</button><button id="template-insert">Insert snippet</button><button id="template-new" class="primary">New from template</button></div>');
  const choice = templateDialog.querySelector('#template-choice'), templateName = templateDialog.querySelector('#template-name'), templateSource = templateDialog.querySelector('#template-source');
  function fillTemplates(selected = 'meeting') {
    choice.replaceChildren();
    for (const item of [...builtins, ...templates]) { const option = document.createElement('option'); option.value = item.id; option.textContent = builtins.includes(item) ? t(item.name) : item.name; choice.append(option); }
    choice.value = selected; if (!choice.value) choice.value = 'meeting'; choice.onchange();
  }
  choice.onchange = () => { const item = [...builtins, ...templates].find(item => item.id === choice.value); templateName.value = builtins.includes(item) ? t(item.name) : item.name; templateSource.value = item.source; templateDialog.querySelector('#template-delete').disabled = builtins.includes(item); };
  function persistTemplates() { try { localStorage.setItem(templateKey, JSON.stringify(templates)); return true; } catch { ctx.showNotice(t('Templates could not be saved.'), true); return false; } }
  templateDialog.querySelector('#template-save').onclick = () => {
    if (!templateName.value.trim() || !templateSource.value.trim()) return;
    const existing = templates.find(item => item.id === choice.value), item = { id: existing?.id ?? crypto.randomUUID(), name: templateName.value.trim(), source: templateSource.value };
    if (existing) Object.assign(existing, item); else if (templates.length < 20) templates.push(item); else { ctx.showNotice(t('The template limit is 20. Delete a template first.'), true); return; }
    if (persistTemplates()) fillTemplates(item.id);
  };
  templateDialog.querySelector('#template-delete').onclick = () => { templates = templates.filter(item => item.id !== choice.value); persistTemplates(); fillTemplates(); };
  templateDialog.querySelector('#template-insert').onclick = () => {
    if (ctx.busy || ctx.features.sourceMode) return;
    templateDialog.close(); ctx.restoreSelection(); ctx.features.clipboard.paste({ text: templateSource.value }, 'markdown');
  };
  templateDialog.querySelector('#template-new').onclick = () => { templateDialog.close(); ctx.post({ type: 'command', command: 'newFromTemplate', markdown: templateSource.value }); };
  command('Templates and snippets…', '[data-menu=insert] .menu-popup', () => { fillTemplates(); templateDialog.querySelector('#template-insert').disabled = ctx.features.sourceMode; templateDialog.showModal(); });

  const snapshotsDialog = dialog('snapshots-dialog', '<h2>Local snapshots</h2><p>Snapshots stay on this computer. Up to 20 per document and 80 MiB total; oldest excess snapshots are removed. Restoring first saves a snapshot of the current text and does not overwrite the file on disk.</p><label>Snapshot label<input id="snapshot-label" maxlength="100"></label><label><input id="snapshots-all" type="checkbox">Show snapshots from all documents</label><select id="snapshot-list" size="5" aria-label="Snapshots"></select><label>Preview<textarea id="snapshot-preview" rows="12" readonly spellcheck="false"></textarea></label><p id="snapshot-status" role="status"></p><div class="dialog-actions"><button data-close>Close</button><button id="snapshot-create">Create snapshot</button><button id="snapshot-delete">Delete snapshot</button><button id="snapshot-restore" class="primary">Restore selected</button></div>');
  const snapshotList = snapshotsDialog.querySelector('#snapshot-list'), preview = snapshotsDialog.querySelector('#snapshot-preview'), snapshotStatus = snapshotsDialog.querySelector('#snapshot-status');
  let snapshotBusy = false, previewVersion = 0;
  const key = () => ctx.documentKey?.toLowerCase() ?? 'untitled:' + ctx.documentId;
  function lockSnapshots(value) { snapshotBusy = value; snapshotsDialog.querySelectorAll('button:not([data-close]),select,input').forEach(element => element.disabled = value); }
  async function selectSnapshot() { const version = ++previewVersion; const id = snapshotList.value; preview.value = ''; const content = id ? await snapshotContent(id) : null; if (version !== previewVersion) return; preview.value = content?.markdown ?? ''; snapshotsDialog.querySelector('#snapshot-delete').disabled = snapshotsDialog.querySelector('#snapshot-restore').disabled = !content; }
  async function refreshSnapshots(selected) {
    const entries = await listSnapshots(snapshotsDialog.querySelector('#snapshots-all').checked ? null : key()); snapshotList.replaceChildren();
    for (const entry of entries) { const option = document.createElement('option'); option.value = entry.id; option.title = entry.key; option.textContent = `${new Date(entry.created).toLocaleString(document.documentElement.lang)} · ${snapshotsDialog.querySelector('#snapshots-all').checked ? entry.key : entry.name}${entry.label ? ' · ' + entry.label : ''}`; snapshotList.append(option); }
    if (selected) snapshotList.value = selected; if (!snapshotList.value && entries.length) snapshotList.selectedIndex = 0;
    snapshotStatus.textContent = entries.length ? t('{0} snapshots', entries.length) : t('No snapshots yet.'); await selectSnapshot();
  }
  async function snapshotAction(action) { if (snapshotBusy || ctx.busy) return; lockSnapshots(true); try { await action(); } catch { snapshotStatus.textContent = t('Snapshot storage is unavailable or full. The document was not replaced.'); } finally { lockSnapshots(false); await selectSnapshot().catch(() => {}); } }
  snapshotList.onchange = () => snapshotAction(selectSnapshot); snapshotsDialog.querySelector('#snapshots-all').onchange = () => snapshotAction(() => refreshSnapshots());
  snapshotsDialog.querySelector('#snapshot-create').onclick = () => snapshotAction(async () => { const entry = await saveSnapshot(key(), ctx.documentName, ctx.features.getSource(), ctx.model.profile, snapshotsDialog.querySelector('#snapshot-label').value); await refreshSnapshots(entry.id); });
  snapshotsDialog.querySelector('#snapshot-delete').onclick = () => snapshotAction(async () => { await removeSnapshot(snapshotList.value); await refreshSnapshots(); });
  snapshotsDialog.querySelector('#snapshot-restore').onclick = () => snapshotAction(async () => {
    const content = await snapshotContent(snapshotList.value); if (!content) return;
    await saveSnapshot(key(), ctx.documentName, ctx.features.getSource(), ctx.model.profile, t('Before restore'));
    snapshotsDialog.close(); await ctx.features.replaceDraft(content.markdown, content.profile);
  });
  command('Local snapshots…', '[data-menu=file] .menu-popup', () => { snapshotsDialog.showModal(); snapshotAction(() => refreshSnapshots()); });

  const checklistDialog = dialog('checklist-dialog', '<h2>Document checklist</h2><label>Document type<select id="checklist-type"><option value="general">General document</option><option value="meeting">Meeting notes</option><option value="incident">Incident report</option><option value="decision">Decision record</option></select></label><p>Structural hints only. Check the content yourself; nothing is rewritten.</p><div id="checklist-results"></div><div class="dialog-actions"><button data-close>Close</button><button id="checklist-refresh">Check again</button></div>');
  function checklist() {
    const source = ctx.features.getSource(), headings = source.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '').split(/\r?\n/).filter(line => /^#{1,6}\s/.test(line)).join('\n');
    const checks = [[t('Has a document title'), /^#\s+\S/m.test(headings)], [t('No TODO or placeholder markers'), !/\bTODO\b|\bTBD\b|\[insert\b|<placeholder>/iu.test(source)]];
    const required = { meeting: [[t('Participants'), /participants|учасник/iu], [t('Decisions'), /decisions|рішення/iu], [t('Action items'), /action items|дії|завдання/iu]], incident: [[t('Impact'), /impact|вплив/iu], [t('Timeline'), /timeline|хронолог/iu], [t('Root cause'), /root cause|першопричин/iu], [t('Corrective actions'), /corrective actions|коригувальн|заходи/iu]], decision: [[t('Context'), /context|контекст/iu], [t('Options'), /options|варіант/iu], [t('Decision'), /decision|рішення/iu], [t('Consequences'), /consequences|наслідк/iu]] }[checklistDialog.querySelector('#checklist-type').value] ?? [];
    for (const [label, pattern] of required) checks.push([label, pattern.test(headings)]);
    const results = checklistDialog.querySelector('#checklist-results'); results.replaceChildren();
    for (const [label, passed] of checks) { const row = document.createElement('p'); row.textContent = `${passed ? '✓' : '○'} ${label}`; results.append(row); }
    for (const label of [t('Facts and links have been verified'), t('Actions have owners and due dates'), t('Spelling and terminology have been reviewed')]) { const row = document.createElement('label'), checkbox = document.createElement('input'); checkbox.type = 'checkbox'; row.append(checkbox, document.createTextNode(label)); results.append(row); }
  }
  checklistDialog.querySelector('#checklist-type').onchange = checklist; checklistDialog.querySelector('#checklist-refresh').onclick = checklist;
  command('Document checklist…', '[data-menu=edit] .menu-popup', () => { checklist(); checklistDialog.showModal(); });
  return { openTemplates() { fillTemplates(); templateDialog.showModal(); } };
}
