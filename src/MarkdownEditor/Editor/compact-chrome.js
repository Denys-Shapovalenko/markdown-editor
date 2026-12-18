import { t } from './i18n.js';

// Popovers use the original command buttons so selection, shortcuts, and command state stay shared.
export function installCompactChrome({ rememberSelection }) {
  const toolbar = document.querySelector('.toolbar');
  const more = document.querySelector('#more-tools'), table = document.querySelector('#table-tools');
  const moreTrigger = document.querySelector('#more-tools-trigger'), tableTrigger = document.querySelector('#table-tools-trigger');
  let inTable = false, busy = false;
  function close(panel) { if (panel.matches(':popover-open')) panel.hidePopover(); }
  function position(panel, trigger) {
    const anchor = trigger.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = `${anchor.bottom + 4}px`;
    panel.style.maxHeight = `${Math.max(80, window.innerHeight - anchor.bottom - document.querySelector('footer').offsetHeight - 12)}px`;
  }
  function wire(panel, trigger) {
    trigger.onpointerdown = event => { rememberSelection(); event.preventDefault(); };
    trigger.onclick = event => {
      if (trigger.disabled) return;
      if (panel.matches(':popover-open')) { close(panel); return; }
      panel.showPopover(); position(panel, trigger);
      if (event.detail === 0) panel.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
    };
    panel.addEventListener('toggle', event => trigger.setAttribute('aria-expanded', String(event.newState === 'open')));
    panel.addEventListener('keydown', event => {
      if (!panel.hasAttribute('popover')) return;
      const buttons = [...panel.querySelectorAll('button:not(:disabled)')];
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(panel); trigger.focus({ preventScroll: true }); }
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault(); const index = buttons.indexOf(document.activeElement);
        buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus({ preventScroll: true });
      }
    });
  }
  wire(more, moreTrigger); wire(table, tableTrigger);
  more.addEventListener('click', event => { if (more.hasAttribute('popover') && event.target.closest('button')) close(more); });
  table.addEventListener('click', event => { if (event.target.closest('button:not(:disabled)')) close(table); });
  function resize() {
    const compact = toolbar.clientWidth < 1100;
    moreTrigger.hidden = !compact;
    if (compact !== more.hasAttribute('popover')) {
      const focused = more.contains(document.activeElement) ? document.activeElement : null; close(more);
      if (compact) more.setAttribute('popover', 'auto'); else more.removeAttribute('popover');
      if (focused) (compact ? moreTrigger : focused).focus({ preventScroll: true });
    }
    moreTrigger.disabled = busy;
    for (const [panel, trigger] of [[more, moreTrigger], [table, tableTrigger]]) if (panel.matches(':popover-open')) position(panel, trigger);
  }
  new ResizeObserver(resize).observe(toolbar);
  window.addEventListener('resize', resize);
  window.addEventListener('scroll', () => { for (const [panel, trigger] of [[more, moreTrigger], [table, tableTrigger]]) if (panel.matches(':popover-open')) position(panel, trigger); }, { passive: true });
  tableTrigger.title = t('Table editing'); moreTrigger.title = t('More editing commands');
  function update(nextInTable, nextBusy) {
    inTable = nextInTable; busy = nextBusy;
    tableTrigger.hidden = !inTable; tableTrigger.disabled = busy;
    if (!inTable || busy) close(table);
    if (busy) close(more);
    resize();
  }
  return { update, close() { close(more); close(table); } };
}
