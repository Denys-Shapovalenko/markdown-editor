import { test, expect } from '@playwright/test';

const source = '| Header alpha | Header beta |\n| --- | --- |\n| Alpha bravo charlie | Delta echo foxtrot |\n| Golf hotel india | Juliet kilo lima |\n';
const cell = (page, row, column) => page.locator('#editor tr').nth(row).locator('th,td').nth(column);
async function load(page, value = source) { await page.evaluate(value => window.markdownEditor.load(value, 'Pointer.md'), value); }
async function caret(locator, offset) {
  await locator.evaluate((node, offset) => {
    node.closest('#editor').focus(); const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); let text;
    while ((text = walker.nextNode())) { if (offset <= text.length) { window.getSelection().collapse(text, offset); return; } offset -= text.length; }
  }, offset);
}
async function point(locator, offset) {
  return locator.evaluate((node, offset) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); let text;
    while ((text = walker.nextNode())) {
      if (offset <= text.length) {
        const range = document.createRange(); const end = offset === text.length;
        range.setStart(text, end ? Math.max(0, offset - 1) : offset); range.setEnd(text, end ? offset : offset + 1);
        const box = range.getBoundingClientRect(); return { x: end ? box.right - 0.1 : box.left + 0.1, y: box.y + box.height / 2 };
      }
      offset -= text.length;
    }
    throw new Error('Text position not found');
  }, offset);
}
async function offset(locator) {
  return locator.evaluate(node => { const selection = window.getSelection(); if (!node.contains(selection.focusNode)) return -1; const range = document.createRange(); range.selectNodeContents(node); range.setEnd(selection.focusNode, selection.focusOffset); return range.toString().length; });
}
async function shiftClick(page, locator, index) {
  const end = await point(locator, index); await page.keyboard.down('Shift');
  try { await page.mouse.click(end.x, end.y); } finally { await page.keyboard.up('Shift'); }
}
test.beforeEach(async ({ page }) => { await page.goto('/'); await page.waitForFunction(() => window.markdownEditor); });

for (const row of [0, 1]) test(`mouse release preserves the clicked text position in a ${row ? 'body' : 'header'} cell`, async ({ page }) => {
  await load(page); const target = cell(page, row, 0); await caret(target, 0); const position = await point(target, 7);
  await page.mouse.move(position.x, position.y); await page.mouse.down(); expect(await offset(target)).toBe(7);
  await page.mouse.up(); await expect.poll(() => offset(target)).toBe(7);
  const original = await target.textContent(); await page.keyboard.type('X');
  await expect(target).toHaveText(original.slice(0, 7) + 'X' + original.slice(7));
});

test('repeated ordinary clicks retain each chosen cursor position', async ({ page }) => {
  await load(page); const target = cell(page, 1, 0); await caret(target, 0);
  for (const index of [11, 3, 18, 0, 6]) { const position = await point(target, index); await page.mouse.click(position.x, position.y); await expect.poll(() => offset(target)).toBe(index); }
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
});

test('clicking formatted text and a later cell paragraph preserves the exact insertion point', async ({ page }) => {
  await load(page, '| A |\n| --- |\n| Alpha **bravo** charlie<br><br>Second paragraph |\n'); const target = cell(page, 1, 0);
  await caret(target, 0); let position = await point(target.locator('strong'), 3); await page.mouse.click(position.x, position.y); await page.keyboard.type('X');
  await expect(target.locator('strong')).toHaveText('braXvo');
  position = await point(target.locator('p').nth(1), 7); await page.mouse.click(position.x, position.y); await page.keyboard.type('Y');
  await expect(target.locator('p').nth(1)).toHaveText('Second Yparagraph');
});

test('Shift-click text selection survives mouse release inside one cell', async ({ page }) => {
  await load(page); const target = cell(page, 1, 0); await caret(target, 3); await shiftClick(page, target, 12);
  await expect.poll(() => page.evaluate(() => window.getSelection().toString())).toBe('ha bravo ');
  await expect(page.locator('#editor .cell-selected')).toHaveCount(0);
});

for (const reverse of [false, true]) test(`Shift-click across cells retains the ${reverse ? 'backward' : 'forward'} text range after release`, async ({ page }) => {
  await load(page); const first = cell(page, 1, 0), last = cell(page, 2, 1);
  await caret(reverse ? last : first, 6); await shiftClick(page, reverse ? first : last, 6);
  const selected = () => page.evaluate(() => window.getSelection().toString().replace(/\s+/g, ' ').trim());
  await expect.poll(selected).toBe('bravo charlie Delta echo foxtrot Golf hotel india Juliet');
  await expect(page.locator('#editor .cell-selected')).toHaveCount(0);
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
});

test('an empty table cell still accepts a click and typed text', async ({ page }) => {
  await load(page, '| A | B |\n| --- | --- |\n| Filled | |\n'); const target = cell(page, 1, 1);
  await target.click(); await page.keyboard.type('New content'); await expect(target).toHaveText('New content');
});
