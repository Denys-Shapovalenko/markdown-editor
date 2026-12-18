import { t } from './i18n.js';
export function installTableFeatures(ctx, mutate) {
  const { editor, focusAt, currentCell, selectionRange, showNotice } = ctx;
  let anchor = null, pointerAnchor = null, dragging = false, rectangular = false; let selected = new Set();
  const tools = document.querySelector('#table-tools');
  const labels = {
    selectRow: [t('Select row'), t('Select entire current row')], selectColumn: [t('Select column'), t('Select entire current column')],
    rowUp: [t('Rows ↑'), t('Move selected rows up')], rowDown: [t('Rows ↓'), t('Move selected rows down')],
    columnLeft: [t('Columns ←'), t('Move selected columns left')], columnRight: [t('Columns →'), t('Move selected columns right')],
    alignLeft: [t('Left'), t('Align selected columns left')], alignCenter: [t('Center'), t('Align selected columns center')], alignRight: [t('Right'), t('Align selected columns right')]
  };
  for (const [action, [label, tooltip]] of Object.entries(labels)) {
    const button = document.createElement('button'); button.className = 'icon-only'; button.dataset.tableV2 = action; button.textContent = label; button.title = tooltip; button.setAttribute('aria-label', label); button.disabled = true;
    button.onpointerdown = event => event.preventDefault(); button.onclick = () => run(action); tools.insertBefore(button, document.querySelector('#table-hint'));
  }
  function clear() { for (const cell of selected) { cell.classList.remove('cell-selected'); if (!cell.className) cell.removeAttribute('class'); } selected = new Set(); rectangular = false; }
  function select(cells, explicit = true) { clear(); rectangular = explicit; selected = new Set(cells); for (const cell of selected) cell.classList.add('cell-selected'); update(); }
  function rectangle(first, last) {
    const table = first.closest('table');
    const r0 = Math.min(first.parentElement.rowIndex, last.parentElement.rowIndex), r1 = Math.max(first.parentElement.rowIndex, last.parentElement.rowIndex);
    const c0 = Math.min(first.cellIndex, last.cellIndex), c1 = Math.max(first.cellIndex, last.cellIndex);
    return [...table.rows].slice(r0, r1 + 1).flatMap(row => [...row.cells].slice(c0, c1 + 1));
  }
  function atEdge(cell, node, offset, end) {
    if (!cell.contains(node) && node !== cell) return false;
    while (node !== cell) {
      if (offset !== (end ? node.nodeType === 3 ? node.length : node.childNodes.length : 0) || (end ? node.nextSibling : node.previousSibling)) return false;
      node = node.parentNode; offset = end ? node.childNodes.length : 0;
    }
    return offset === (end ? cell.childNodes.length : 0);
  }
  function nativeCells() {
    const range = selectionRange(); if (!range || range.collapsed) return [];
    const element = range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentElement : range.commonAncestorContainer;
    const table = element.closest('table'); if (!table || !editor.contains(table)) return [];
    return [...table.rows].flatMap(row => [...row.cells]).filter(cell => range.intersectsNode(cell)
      && !atEdge(cell, range.endContainer, range.endOffset, false) && !atEdge(cell, range.startContainer, range.startOffset, true));
  }
  editor.addEventListener('pointerdown', event => {
    const cell = event.target.closest('td,th'); if (!cell) { clear(); return; }
    if (event.button === 2) {
      if (selected.has(cell)) rectangular = true;
      else { clear(); update(); }
      return;
    }
    if (event.button !== 0) return;
    dragging = false;
    if (event.shiftKey) { pointerAnchor = null; clear(); return; }
    pointerAnchor = cell; clear();
  });
  document.addEventListener('pointermove', event => {
    if (!(event.buttons & 1) || !pointerAnchor?.isConnected) return;
    const cell = event.target.closest?.('td,th');
    if (!cell || cell === pointerAnchor || cell.closest('table') !== pointerAnchor.closest('table')) return;
    event.preventDefault(); dragging = true; select(rectangle(pointerAnchor, cell)); focusAt(cell);
  }, { capture: true, passive: false });
  for (const event of ['pointerup', 'pointercancel']) document.addEventListener(event, () => { pointerAnchor = null; dragging = false; });
  editor.addEventListener('selectstart', event => { if (dragging) event.preventDefault(); });
  document.addEventListener('selectionchange', () => {
    if (rectangular || dragging) return;
    if (selected.size) { clear(); update(); }
  });
  editor.addEventListener('keydown', event => {
    if (event.key === 'Tab' || event.key === 'Enter' || event.key.startsWith('Arrow')) { clear(); update(); }
  });
  editor.addEventListener('beforeinput', () => { if (selected.size) { clear(); update(); } });
  function cellsFor(table, cell) {
    if (!rectangular && !selected.size) {
      const cells = nativeCells();
      if (cells.length > 1) return cells;
    }
    const live = [...selected].filter(c => c.isConnected && c.closest('table') === table); return live.length ? live : [cell];
  }
  function removeTable(table) {
    const paragraph = document.createElement('p'); paragraph.append(document.createElement('br')); table.replaceWith(paragraph); clear(); focusAt(paragraph);
  }
  function run(action) {
    const cell = currentCell(); if (!cell || ctx.busy) return;
    const table = cell.closest('table'); const chosen = cellsFor(table, cell);
    if (action === 'selectRow') { select(chosen.flatMap(c => [...c.parentElement.cells])); return; }
    if (action === 'selectColumn') { const indices = new Set(chosen.map(c => c.cellIndex)); select([...table.rows].flatMap(r => [...r.cells].filter(c => indices.has(c.cellIndex)))); return; }
    mutate(() => {
      if (action === 'rowDelete') {
        const alignment = [...table.rows[0].cells].map(c => c.style.textAlign);
        const rows = [...new Set(chosen.map(c => c.parentElement))], index = Math.min(...rows.map(row => row.rowIndex));
        for (const row of rows) row.remove(); clear();
        if (!table.rows.length) { removeTable(table); return; }
        const first = table.rows[0];
        if (first.parentElement.tagName !== 'THEAD') {
          const heading = table.tHead ?? table.createTHead(); heading.append(first);
          [...first.cells].forEach((cell, i) => {
            const header = document.createElement('th'); for (const attribute of cell.attributes) header.setAttribute(attribute.name, attribute.value);
            header.style.textAlign = alignment[i]; header.append(...cell.childNodes); cell.replaceWith(header);
          });
        }
        anchor = table.rows[Math.min(index, table.rows.length - 1)].cells[Math.min(cell.cellIndex, table.rows[0].cells.length - 1)]; focusAt(anchor); return;
      } else if (action === 'columnDelete') {
        const rowIndex = cell.parentElement.rowIndex;
        const indices = [...new Set(chosen.map(c => c.cellIndex))].sort((a, b) => b - a);
        if (indices.length === table.rows[0].cells.length) { removeTable(table); return; }
        clear(); for (const row of table.rows) for (const index of indices) row.cells[index].remove();
        anchor = table.rows[rowIndex].cells[Math.min(indices.at(-1), table.rows[0].cells.length - 1)]; focusAt(anchor); return;
      } else if (action.startsWith('align')) {
        const align = { alignLeft: 'left', alignCenter: 'center', alignRight: 'right' }[action]; const columns = new Set(chosen.map(c => c.cellIndex));
        for (const row of table.rows) for (const c of row.cells) if (columns.has(c.cellIndex)) c.style.textAlign = align;
      } else if (action === 'rowUp' || action === 'rowDown') {
        const rows = [...new Set(chosen.map(c => c.parentElement))].sort((a, b) => a.rowIndex - b.rowIndex);
        if (rows.some(row => row.rowIndex === 0)) { showNotice(t('The table header must remain the first row.')); return; }
        if (action === 'rowUp') { const before = rows[0].previousElementSibling; if (before) for (const row of rows) before.before(row); }
        else { const after = rows.at(-1).nextElementSibling; if (after) for (const row of [...rows].reverse()) after.after(row); }
      } else if (action === 'columnLeft' || action === 'columnRight') {
        const indices = [...new Set(chosen.map(c => c.cellIndex))].sort((a, b) => a - b);
        const pivot = action === 'columnLeft' ? indices[0] - 1 : indices.at(-1) + 1;
        if (pivot < 0 || pivot >= table.rows[0].cells.length) return;
        for (const row of table.rows) {
          const cells = [...row.cells]; const reference = cells[pivot];
          if (action === 'columnLeft') for (const i of indices) reference.before(cells[i]);
          else for (const i of [...indices].reverse()) reference.after(cells[i]);
        }
      }
      focusAt(cell); select(chosen);
    });
  }
  for (const button of document.querySelectorAll('#menu-bar [data-table-v2]')) {
    button.onpointerdown = event => event.preventDefault();
    button.onclick = () => run(button.dataset.tableV2);
  }
  function update() {
    selected = new Set([...selected].filter(c => c.isConnected));
    if (!selected.size) rectangular = false;
    const inTable = Boolean(currentCell());
    tools.classList.toggle('table-active', inTable);
    tools.querySelectorAll('button').forEach(b => b.disabled = ctx.busy || !inTable);
    document.querySelectorAll('#menu-bar [data-table-v2]').forEach(b => b.disabled = ctx.busy || !inTable);
    document.querySelector('#table-tools-trigger').textContent = selected.size > 1 ? t('Table tools ({0})', selected.size) : t('Table tools');
    const cell = currentCell();
    document.querySelector('#table-hint').textContent = selected.size > 1 ? t('{0} cells selected · drag to select a range', selected.size)
      : cell ? t('Row {0} · column {1}', cell.parentElement.rowIndex + 1, cell.cellIndex + 1) + ' · ' + t('Enter: paragraph · Shift+Enter: line break · Tab: next cell') : t('Choose a table cell');
  }
  function reset() { clear(); anchor = pointerAnchor = null; dragging = false; }
  return { run, select, reset, update };
}
