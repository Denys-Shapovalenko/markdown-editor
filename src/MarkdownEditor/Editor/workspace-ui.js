import { t, translateHtml } from './i18n.js';
import { buildIndex, pathKey, searchFiles, fragmentOffset } from './workspace-index.js';
import { installRecentFiles } from './recent-files.js';

export function installWorkspace(ctx) {
  const menu = document.querySelector('[data-menu=file] .menu-popup');
  function menuButton(text, command) { const button = document.createElement('button'); button.textContent = text; button.onclick = () => { if (!ctx.busy) ctx.post({ type: 'command', command }); }; menu.append(button); }
  menuButton(t('Close tab'), 'closeTab');
  const recent = installRecentFiles(ctx, menu);
  menuButton(t('Folder navigation…'), 'workspace');
  const dialog = document.createElement('dialog'); dialog.id = 'workspace-dialog'; dialog.setAttribute('aria-labelledby', 'workspace-title');
  dialog.innerHTML = translateHtml('<h2 id="workspace-title">Folder navigation</h2><p id="workspace-root"></p><div class="workspace-controls"><button id="workspace-choose">Choose folder…</button><button id="workspace-refresh">Refresh</button><button id="workspace-close">Close</button></div><label>Search folder<input id="workspace-query" type="search" maxlength="200" autocomplete="off"></label><div class="workspace-controls" role="group" aria-label="Navigation mode"><button data-workspace-mode="search">Files and search</button><button data-workspace-mode="links">Links</button><button data-workspace-mode="backlinks">Backlinks</button><button data-workspace-mode="tags">Tags</button></div><p id="workspace-summary" role="status"></p><div id="workspace-results"></div>');
  document.body.append(dialog);
  let files = [], root = '', status = '', mode = 'search';
  const query = dialog.querySelector('#workspace-query'), results = dialog.querySelector('#workspace-results');
  const send = (command, extra = {}) => ctx.post({ type: 'command', command, ...extra });
  dialog.querySelector('#workspace-close').onclick = () => dialog.close();
  dialog.querySelector('#workspace-choose').onclick = () => { dialog.close(); send('chooseFolder'); };
  dialog.querySelector('#workspace-refresh').onclick = () => { dialog.close(); send('workspace'); };
  query.oninput = render;
  for (const button of dialog.querySelectorAll('[data-workspace-mode]')) button.onclick = () => { mode = button.dataset.workspaceMode; query.value = ''; render(); };
  function relative(path) { return path.replace(/\\/g, '/').slice(root.replace(/\\/g, '/').replace(/\/$/, '').length + 1); }
  function item(result) {
    const button = document.createElement('button'); button.className = 'workspace-result';
    const title = document.createElement('strong'); title.textContent = `${relative(result.path)}:${result.line ?? 1}${result.dirty ? ' ●' : ''}`;
    const snippet = document.createElement('span'); snippet.textContent = result.snippet ?? ''; button.append(title, snippet);
    button.onclick = () => { dialog.close(); send('openWorkspace', { path: result.path, offset: result.offset ?? 0, length: result.length ?? 0, version: files.find(file => pathKey(file.path) === pathKey(result.path)).version }); }; results.append(button);
  }
  function render() {
    results.replaceChildren();
    for (const button of dialog.querySelectorAll('[data-workspace-mode]')) button.setAttribute('aria-pressed', String(mode === button.dataset.workspaceMode));
    const current = files.find(file => pathKey(file.path) === pathKey(ctx.documentKey ?? ''));
    const text = query.value;
    let limited = false;
    if (mode === 'search') {
      const found = searchFiles(files, text); limited = found.limited; found.results.forEach(item);
    } else if (mode === 'links' || mode === 'backlinks') {
      const links = mode === 'links' ? (current?.links ?? []).map(link => ({ file: current, link })) : files.flatMap(file => file.links.filter(link => link.target && current && pathKey(link.target.path) === pathKey(current.path)).map(link => ({ file, link })));
      for (const { file, link } of links.filter(({ file, link }) => `${file.path} ${link.href}`.toLowerCase().includes(text.toLowerCase())).slice(0, 200)) {
        const target = link.target && files.find(file => pathKey(file.path) === pathKey(link.target.path));
        const offset = target ? fragmentOffset(target, link.target.fragment) : null;
        if (mode === 'backlinks') item({ path: file.path, offset: link.offset, length: link.length, line: file.markdown.slice(0, link.offset).split('\n').length, snippet: link.href, dirty: file.dirty });
        else if (target && offset !== null) item({ path: target.path, offset, snippet: link.href, line: target.markdown.slice(0, offset).split('\n').length, dirty: target.dirty });
        else { const p = document.createElement('p'); p.textContent = t('Unresolved or external link: {0}', link.href); results.append(p); }
      }
      limited = links.length > 200;
      if (!current) { const p = document.createElement('p'); p.textContent = t('The active document is outside this folder.'); results.append(p); }
    } else {
      const tags = files.flatMap(file => file.tags.map(tag => ({ file, ...tag }))).filter(entry => entry.tag.toLowerCase().includes(text.toLowerCase()));
      tags.sort((a, b) => a.tag.localeCompare(b.tag));
      for (const tag of tags.slice(0, 200)) item({ path: tag.file.path, offset: tag.offset, length: tag.length, line: tag.file.markdown.slice(0, tag.offset).split('\n').length, snippet: '#' + tag.tag, dirty: tag.file.dirty });
      limited = tags.length > 200;
    }
    dialog.querySelector('#workspace-summary').textContent = status + ' ' + (limited ? t('First 200 results shown. Refine your search.') : t('{0} results', results.children.length));
    if (!results.children.length) { const p = document.createElement('p'); p.textContent = t('No results.'); results.append(p); }
  }
  return {
    receive(message) {
      if (message.type === 'recentFiles') {
        recent.update(message.payload); return true;
      }
      if (message.type !== 'workspaceFiles') return false;
      const payload = message.payload; root = payload.root;
      const merged = new Map(payload.files.map(file => [pathKey(file.path), { ...file, profile: rememberedProfile(file.path) }]));
      for (const file of payload.open ?? []) merged.set(pathKey(file.path), file);
      files = buildIndex(root, [...merged.values()]);
      status = t('{0} documents indexed; {1} skipped.', files.length, payload.skipped);
      if (payload.limited) status += ' ' + t('Folder limit reached (500 files / 32 MiB / 4000 folders).');
      status += ' ' + t('Includes open edits. Refresh after changes.');
      dialog.querySelector('#workspace-root').textContent = root;
      render(); dialog.showModal(); query.focus(); return true;
    }
  };
}
function rememberedProfile(path) { try { return JSON.parse(localStorage.getItem('markdown-editor.profile.' + path.toLowerCase())) ?? { id: 'gfm' }; } catch { return { id: 'gfm' }; } }
