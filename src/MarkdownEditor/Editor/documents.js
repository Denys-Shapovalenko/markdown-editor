import { t } from './i18n.js';

// Inactive documents retain the model and history snapshots, never a re-parsed export.
export function installDocuments(ctx) {
  let active = 'initial';
  const states = new Map();
  const tabs = document.createElement('div'); tabs.id = 'document-tabs'; tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', t('Open documents'));
  document.querySelector('#menu-bar').append(tabs);
  function command(command, extra = {}) { if (!ctx.busy) ctx.post({ type: 'command', command, ...extra }); }
  const list = document.querySelector('#documents-list');
  document.querySelector('#close-all-documents').onclick = () => command('closeAll');
  // The Documents menu mirrors the tabs, including the unsaved-changes marker, so documents stay reachable when tabs overflow.
  function renderMenu(items) {
    list.replaceChildren();
    for (const item of items) {
      const entry = document.createElement('button'); entry.dataset.documentId = item.id; entry.title = item.path || item.name;
      if (item.id === active) entry.setAttribute('aria-current', 'true');
      entry.setAttribute('aria-label', item.dirty ? `${item.name} — ${t('Unsaved changes')}` : item.name);
      const name = document.createElement('span'); name.className = 'menu-label'; name.textContent = (item.id === active ? '✓ ' : '') + item.name;
      const status = document.createElement('span'); status.className = 'document-status'; status.textContent = item.dirty ? '● ' + t('Unsaved changes') : '';
      entry.append(name, status); entry.onclick = () => command('activateTab', { documentId: item.id }); list.append(entry);
    }
  }
  function render(items) {
    renderMenu(items);
    tabs.replaceChildren();
    for (const item of items) {
      const tab = document.createElement('button'); tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(item.id === active)); tab.tabIndex = item.id === active ? 0 : -1;
      tab.textContent = (item.dirty ? '● ' : '') + item.name; tab.title = item.path || item.name; tab.dataset.documentId = item.id; tab.onclick = () => command('activateTab', { documentId: item.id });
      const close = document.createElement('button'); close.textContent = '×'; close.setAttribute('aria-label', t('Close {0}', item.name)); close.title = t('Close tab'); close.onclick = () => command('closeTab', { documentId: item.id });
      const group = document.createElement('span'); group.className = 'document-tab'; group.append(tab, close); tabs.append(group);
    }
    tabs.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.code === 'KeyW' || event.code === 'Tab')) {
      event.preventDefault(); event.stopImmediatePropagation(); command(event.code === 'KeyW' ? 'closeTab' : 'cycleTab', { step: event.shiftKey ? -1 : 1 });
    }
    if (event.target.getAttribute('role') === 'tab' && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault(); const all = [...tabs.querySelectorAll('[role=tab]')]; const index = all.indexOf(event.target);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + all.length) % all.length;
      command('activateTab', { documentId: all[next].dataset.documentId });
    }
  }, true);
  return {
    get activeId() { return active; },
    changed(message) { if (message.type === 'changed') { const tab = tabs.querySelector('[aria-selected=true]'); if (tab) tab.textContent = (message.dirty ? '● ' : '') + document.querySelector('#file-name').textContent; } },
    receive(message, response) {
      const payload = message.payload;
      if (message.type === 'activateDocument') {
        if (payload.id !== active) {
          states.set(active, ctx.capture()); active = payload.id;
          if (states.has(active)) ctx.restore(states.get(active)); else ctx.load('', t('Untitled'));
        }
        response.dirty = ctx.features.dirty;
      } else if (message.type === 'removeDocument') states.delete(payload.id);
      else if (message.type === 'documentList') render(payload);
      else if (message.type === 'documentRecovery') Object.assign(response, payload.id === active ? ctx.capture().recovery : states.get(payload.id).recovery);
      else if (message.type === 'navigateSource') ctx.features.navigateSource(payload.offset, payload.length);
      else return false;
      return true;
    }
  };
}
