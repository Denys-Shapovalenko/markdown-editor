import { test, expect } from '@playwright/test';
import MarkdownIt from 'markdown-it';
import { mkdir } from 'node:fs/promises';
import { openTableTools } from './ui-helpers.js';

const source = '| A | B | C | D |\n| :--- | ---: | --- | --- |\n| a1 | b1 | c1 | d1 |\n| a2 | b2 | c2 | d2 |\n| a3 | b3 | c3 | d3 |\n';
const independent = new MarkdownIt({ html: true });
const cell = (page, row, column) => page.locator('#editor tr').nth(row).locator('th,td').nth(column);
async function load(page, value = source) { await page.evaluate(value => window.markdownEditor.load(value, 'Table.md'), value); }
async function output(page) { return page.evaluate(() => window.markdownEditor.export()); }
async function caret(locator, end = true) { await locator.evaluate((node, end) => { node.closest('article').focus(); const range = document.createRange(); range.selectNodeContents(node); range.collapse(!end); window.getSelection().removeAllRanges(); window.getSelection().addRange(range); document.dispatchEvent(new Event('selectionchange')); }, end); }
async function command(page, action, surface = 'toolbar') {
  if (surface === 'toolbar') { await openTableTools(page); await page.locator(`#table-tools [data-table="${action}"]`).click(); }
  else if (surface === 'menu') { await page.locator('#menu-bar [data-menu="table"] summary').click(); await page.locator(`#menu-bar [data-table="${action}"]`).click(); }
  else await page.locator(`#context-menu [data-table="${action}"]`).click();
}
async function rectangle(page, first, last) { await drag(page, first, last); }
async function drag(page, first, last) {
  const start = await first.boundingBox(), end = await last.boundingBox();
  await page.mouse.move(start.x + 12, start.y + start.height / 2); await page.mouse.down();
  await page.mouse.move(end.x + 12, end.y + end.height / 2, { steps: 12 }); await page.mouse.up();
}
test.beforeEach(async ({ page }) => { await page.goto('/'); await page.waitForFunction(() => window.markdownEditor); });

test('Enter creates paragraphs inside one cell, preserves formatting, and survives save/reopen and export', async ({ page }) => {
  await load(page); await caret(cell(page, 1, 0)); await page.keyboard.press('Enter'); await page.keyboard.type('Second paragraph');
  await page.keyboard.press('Enter'); await page.keyboard.press('Control+b'); await page.keyboard.type('Third bold'); await page.keyboard.press('Control+b');
  await expect(page.locator('#editor tr')).toHaveCount(4); await expect(cell(page, 1, 0)).toContainText('Second paragraph'); await expect(cell(page, 1, 0).locator('b,strong')).toHaveText('Third bold');
  const saved = await output(page); expect(saved).toContain('a1<br><br>Second paragraph<br><br>**Third bold**');
  expect(independent.render(saved)).toContain('a1<br><br>Second paragraph<br><br><strong>Third bold</strong>');
  await page.evaluate(() => window.markdownEditor.receive({ type: 'saved', payload: { name: 'Table.md' } }));
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
  await load(page, saved); await expect(page.locator('#editor .opaque')).toHaveCount(0); await expect(cell(page, 1, 0).locator('p')).toHaveCount(3);
  await mkdir('artifacts/screenshots', { recursive: true }); await page.screenshot({ path: 'artifacts/screenshots/2.7.2-cell-paragraphs.png' });
  const html = (await page.evaluate(() => window.markdownEditor.receive({ type: 'html' }))).html;
  expect(html).toContain('Second paragraph'); expect(html).toContain('Third bold');
  await caret(cell(page, 1, 0).locator('p').nth(1)); await page.keyboard.type(' edited');
  const edited = await output(page); expect(edited).toContain('a1<br><br>Second paragraph edited<br><br>**Third bold**');
});

test('Shift+Enter inserts a line break; Ctrl+Enter and Tab navigate without jumping to the header', async ({ page }) => {
  await load(page); await caret(cell(page, 1, 1)); await page.keyboard.press('Shift+Enter'); await page.keyboard.type('Next line');
  expect(await output(page)).toContain('b1<br>Next line');
  await page.keyboard.press('Control+Enter'); expect(await page.evaluate(() => window.getSelection().anchorNode.parentElement.closest('tr').rowIndex)).toBe(2);
  await page.keyboard.press('Control+Shift+Enter'); expect(await page.evaluate(() => window.getSelection().anchorNode.parentElement.closest('tr').rowIndex)).toBe(1);
  await page.keyboard.press('Tab'); expect(await page.evaluate(() => { const node = window.getSelection().anchorNode; return (node.nodeType === 3 ? node.parentElement : node).closest('td,th').cellIndex; })).toBe(2);
  await page.keyboard.press('Shift+Tab'); expect(await page.evaluate(() => { const node = window.getSelection().anchorNode; return (node.nodeType === 3 ? node.parentElement : node).closest('td,th').cellIndex; })).toBe(1);
});

test('paragraph insertion supports empty cells, empty paragraphs, middle-of-text splits, and undo/redo', async ({ page }) => {
  await load(page, '| A | B |\n| --- | --- |\n| FirstLast | |\n');
  await cell(page, 1, 0).evaluate(node => { node.closest('article').focus(); window.getSelection().collapse(node.firstChild, 5); });
  await page.keyboard.press('Enter'); expect(await output(page)).toContain('First<br><br>Last');
  await page.keyboard.press('Control+z'); expect(await output(page)).toContain('FirstLast'); await page.keyboard.press('Control+y'); expect(await output(page)).toContain('First<br><br>Last');
  await caret(cell(page, 1, 1)); await page.keyboard.type('First'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.type('Third');
  const result = await output(page); expect(result).toContain('First<br><br><br><br>Third'); await load(page, result); await expect(cell(page, 1, 1).locator('p')).toHaveCount(3);
});

test('safe table breaks stay editable while attributed tags and other raw HTML stay protected', async ({ page }) => {
  for (const tag of ['<br>', '<br/>', '<BR />']) { await load(page, `| A |\n| --- |\n| One${tag}Two${tag}${tag}Three |\n`); await expect(page.locator('#editor .opaque')).toHaveCount(0); }
  for (const tag of ['<br onclick="window.bad=true">', '<img src="https://example.test/">', '<script>window.bad=true</script>']) { await load(page, `| A |\n| --- |\n| One${tag}Two |\n`); await expect(page.locator('#editor .opaque')).not.toHaveCount(0); }
  expect(await page.evaluate(() => window.bad)).toBeUndefined();
});

test('header paragraphs and last-row navigation keep the same column', async ({ page }) => {
  await load(page); await caret(cell(page, 0, 2)); await page.keyboard.press('Enter'); await page.keyboard.type('Header paragraph');
  await expect(cell(page, 0, 2).locator('p')).toHaveCount(2); expect(await output(page)).toContain('C<br><br>Header paragraph');
  await caret(cell(page, 3, 2)); await page.keyboard.press('Control+Enter'); await page.keyboard.type('New last row');
  await expect(page.locator('#editor tr')).toHaveCount(5); await expect(cell(page, 4, 2)).toHaveText('New last row');
});

test('Enter replaces a selection spanning paragraphs inside one cell without losing the remaining text', async ({ page }) => {
  await load(page, '| A |\n| --- |\n| One<br><br>Two<br><br>Three |\n');
  await cell(page, 1, 0).evaluate(node => { const paragraphs = node.querySelectorAll('p'); const range = document.createRange(); range.setStart(paragraphs[0].firstChild, 1); range.setEnd(paragraphs[2].firstChild, 2); node.closest('article').focus(); window.getSelection().removeAllRanges(); window.getSelection().addRange(range); });
  await page.keyboard.press('Enter'); expect(await output(page)).toContain('O<br><br>ree'); await expect(cell(page, 1, 0).locator('p')).toHaveCount(2);
});

test('existing cell paragraphs survive source mode, recovery, and original newline styles', async ({ page }) => {
  for (const newline of ['\n', '\r\n', '\r']) {
    const value = '| A | B |\n| --- | --- |\n| First<br><br>Second | Other |\n'.replace(/\n/g, newline);
    await load(page, value); expect(await output(page)).toBe(value);
    await page.locator('#menu-bar [data-menu="view"] summary').click(); await page.locator('#menu-bar [data-v2="source"]').click();
    await page.locator('#menu-bar [data-menu="view"] summary').click(); await page.locator('#menu-bar [data-v2="source"]').click(); expect(await output(page)).toBe(value);
    await caret(cell(page, 1, 0).locator('p').last()); await page.keyboard.type(' edited');
    const snapshot = await page.evaluate(() => window.markdownEditor.receive({ type: 'recovery' }));
    await load(page, value); await page.evaluate(payload => window.markdownEditor.receive({ type: 'restoreDraft', payload }), snapshot);
    expect(await output(page)).toBe(snapshot.markdown); await expect(cell(page, 1, 0).locator('p')).toHaveCount(2);
  }
});

for (const surface of ['toolbar', 'menu', 'context']) for (const action of ['rowDelete', 'columnDelete']) test(`${surface} deletes every selected ${action === 'rowDelete' ? 'row' : 'column'} and undo restores the table`, async ({ page }) => {
  await load(page); await rectangle(page, cell(page, 1, 1), cell(page, 2, 2)); await expect(page.locator('#editor .cell-selected')).toHaveCount(4);
  if (surface === 'context') await cell(page, 1, 1).click({ button: 'right' });
  await command(page, action, surface);
  if (action === 'rowDelete') { await expect(page.locator('#editor tr')).toHaveCount(2); await expect(page.locator('#editor td')).toHaveText(['a3', 'b3', 'c3', 'd3']); }
  else { await expect(page.locator('#editor th')).toHaveText(['A', 'D']); await expect(page.locator('#editor td')).toHaveText(['a1', 'd1', 'a2', 'd2', 'a3', 'd3']); }
  await page.keyboard.press('Control+z'); expect(await output(page)).toBe(source);
});

for (const action of ['rowDelete', 'columnDelete']) test(`mouse dragging selects a rectangle for ${action}`, async ({ page }) => {
  await load(page); await drag(page, cell(page, 1, 1), cell(page, 2, 2)); await expect(page.locator('#editor .cell-selected')).toHaveCount(4);
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false); await command(page, action);
  await expect(action === 'rowDelete' ? page.locator('#editor tr') : page.locator('#editor th')).toHaveCount(2);
});

test('native text selections across cells use all intersected rows and ignore an endpoint at the next row start', async ({ page }) => {
  await load(page);
  await page.evaluate(() => { const rows = document.querySelector('#editor table').rows; const range = document.createRange(); range.setStart(rows[1].cells[0].firstChild, 0); range.setEnd(rows[3].cells[0].firstChild, 0); document.querySelector('#editor').focus(); window.getSelection().removeAllRanges(); window.getSelection().addRange(range); document.dispatchEvent(new Event('selectionchange')); });
  await expect(page.locator('#editor .cell-selected')).toHaveCount(0);
  expect(await page.evaluate(() => window.getSelection().toString())).not.toBe('');
  await command(page, 'rowDelete'); await expect(page.locator('#editor td')).toHaveText(['a3', 'b3', 'c3', 'd3']);
});

test('deleting header ranges promotes content with alignment, paragraphs, and references intact', async ({ page }) => {
  const value = '| Old A | Old B |\n| :--- | ---: |\n| Remove | Remove |\n| [New][id]<br><br>Paragraph | **Bold** |\n\n[id]: /target\n'; await load(page, value);
  await rectangle(page, cell(page, 0, 0), cell(page, 1, 1)); await command(page, 'rowDelete');
  await expect(page.locator('#editor th a')).toHaveText('New'); await expect(page.locator('#editor th p')).toHaveCount(2);
  const result = await output(page); expect(result).toContain('[New][id]<br><br>Paragraph'); expect(result).toContain('| :--- | ---: |');
  await load(page, result); await expect(page.locator('#editor th a')).toHaveAttribute('href', '/target');
});

for (const action of ['rowDelete', 'columnDelete']) test(`deleting all selected cells via ${action} removes the table in one undoable action`, async ({ page }) => {
  await load(page); await rectangle(page, cell(page, 0, 0), cell(page, 3, 3)); await command(page, action); await expect(page.locator('#editor table')).toHaveCount(0);
  await page.keyboard.press('Control+z'); expect(await output(page)).toBe(source);
});
