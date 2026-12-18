import { t } from './i18n.js';

export function installRecentFiles(ctx, menu) {
  const fileMenu = menu.closest('details');
  const trigger = document.createElement('button'); trigger.id = 'recent-files-trigger';
  trigger.setAttribute('aria-haspopup', 'menu'); trigger.setAttribute('aria-controls', 'recent-files-menu'); trigger.setAttribute('aria-expanded', 'false');
  const label = document.createElement('span'); label.textContent = t('Recent files');
  const arrow = document.createElement('span'); arrow.textContent = '›'; arrow.setAttribute('aria-hidden', 'true'); trigger.append(label, arrow);
  const submenu = document.createElement('div'); submenu.id = 'recent-files-menu'; submenu.className = 'menu-popup'; submenu.popover = 'auto';
  submenu.setAttribute('role', 'menu'); submenu.setAttribute('aria-label', t('Recent files'));
  menu.append(trigger, submenu);
  function close(focus = false) { if (submenu.matches(':popover-open')) submenu.hidePopover(); trigger.setAttribute('aria-expanded', 'false'); if (focus) trigger.focus(); }
  function position() {
    const anchor = trigger.getBoundingClientRect(), parent = menu.getBoundingClientRect();
    const rect = submenu.getBoundingClientRect();
    const left = parent.right + rect.width <= innerWidth - 8 ? parent.right - 3 : Math.max(8, parent.left - rect.width + 3);
    submenu.style.left = `${left}px`; submenu.style.top = `${Math.max(8, Math.min(anchor.top, innerHeight - rect.height - 8))}px`;
  }
  function open(focus = false) {
    if (!fileMenu.open) return;
    if (!submenu.matches(':popover-open')) submenu.showPopover();
    trigger.setAttribute('aria-expanded', 'true'); position();
    if (focus) (submenu.querySelector('button') ?? trigger).focus();
  }
  trigger.onclick = event => open(event.detail === 0);
  trigger.onpointerenter = () => open();
  menu.addEventListener('pointerover', event => { if (!trigger.contains(event.target) && !submenu.contains(event.target)) close(); });
  fileMenu.addEventListener('pointerleave', () => { if (!submenu.contains(document.activeElement)) close(); });
  fileMenu.addEventListener('toggle', () => {
    if (!fileMenu.open) close(); else ctx.post({ type: 'command', command: 'recent' });
  });
  submenu.addEventListener('toggle', () => trigger.setAttribute('aria-expanded', String(submenu.matches(':popover-open'))));
  window.addEventListener('resize', () => close()); window.addEventListener('scroll', () => close(), { passive: true });
  document.addEventListener('keydown', event => {
    if (event.target === trigger && event.key === 'ArrowRight') { event.preventDefault(); event.stopImmediatePropagation(); open(true); return; }
    if (!submenu.contains(event.target) || !submenu.matches(':popover-open')) return;
    if (['Escape', 'ArrowLeft'].includes(event.key)) { event.preventDefault(); event.stopImmediatePropagation(); close(true); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const items = [...submenu.querySelectorAll('button')], index = items.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }, true);
  return {
    update(paths) {
      submenu.replaceChildren();
      for (const path of paths.slice(0, 10)) {
        const button = document.createElement('button'); button.setAttribute('role', 'menuitem');
        button.textContent = path.split(/[\\/]/).at(-1); button.title = path;
        button.onclick = () => { if (ctx.busy) return; close(); fileMenu.open = false; ctx.post({ type: 'command', command: 'openRecent', path }); };
        submenu.append(button);
      }
      if (submenu.matches(':popover-open')) position();
    }
  };
}
