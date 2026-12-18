import { test, expect } from '@playwright/test';
import { openTableTools } from './ui-helpers.js';
import MarkdownIt from 'markdown-it';
const markdown = new MarkdownIt();
const out = page => page.evaluate(() => window.markdownEditor.export());
const load = (page, source) => page.evaluate(source => window.markdownEditor.load(source), source);
async function caret(page, selector, start = 0, end = start) {
  await page.locator(selector).first().evaluate((node, { start, end }) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); const text = walker.nextNode() ?? node;
    const range = document.createRange(); range.setStart(text, start); range.setEnd(text, end);
    document.querySelector('#editor').focus(); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); document.dispatchEvent(new Event('selectionchange'));
  }, { start, end });
}
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { window.__markdownEditorLanguage = 'uk'; }); await page.goto('/'); await page.waitForFunction(() => window.markdownEditor); });
async function clickMenu(page, selector) {
  const item = page.locator(`#menu-bar ${selector}`).first();
  const group = item.locator('xpath=ancestor::details[1]');
  await group.locator('summary').click();
  await item.click();
}

test('view preferences change presentation only and persist across reloads', async ({ page }) => {
  const source = '# Заголовок\n\nТекст документа.\n';
  await load(page, source);
  const initialPageWidth = await page.locator('main').evaluate(node => node.getBoundingClientRect().width);
  await clickMenu(page, '[data-view="theme"]');
  await clickMenu(page, '[data-view="fontUp"]');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#editor')).toHaveCSS('font-size', '18px');
  const enlargedPage = await page.evaluate(() => ({
    width: document.querySelector('main').getBoundingClientRect().width,
    height: document.querySelector('#editor').getBoundingClientRect().height,
    toolbarHeight: document.querySelector('.toolbar').getBoundingClientRect().height
  }));
  expect(enlargedPage.width).toBe(initialPageWidth);
  expect(enlargedPage.height).toBe(550);
  expect(enlargedPage.toolbarHeight).toBe(40);
  for (let i = 0; i < 3; i++) await clickMenu(page, '[data-view="fontUp"]');
  const maxTextPage = await page.evaluate(() => ({
    width: document.querySelector('main').getBoundingClientRect().width,
    height: document.querySelector('#editor').getBoundingClientRect().height,
    toolbarHeight: document.querySelector('.toolbar').getBoundingClientRect().height
  }));
  expect(maxTextPage).toEqual({ width: initialPageWidth, height: 550, toolbarHeight: 40 });
  for (let i = 0; i < 3; i++) await clickMenu(page, '[data-view="fontDown"]');
  expect(await out(page)).toBe(source);
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);

  await page.reload(); await page.waitForFunction(() => window.markdownEditor);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#editor')).toHaveCSS('font-size', '18px');
  await clickMenu(page, '[data-view="theme"]');
  await clickMenu(page, '[data-view="fontReset"]');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('#editor')).toHaveCSS('font-size', '16px');
});

test('page layout switches between centered paper and full-width canvas and persists', async ({ page }) => {
  await load(page, '# Wide document\n\nText.\n');
  const pageWidth = await page.locator('main').evaluate(node => node.getBoundingClientRect().width);
  await clickMenu(page, '[data-view-layout="full"]');
  await expect(page.locator('body')).toHaveClass(/full-width/);
  await expect(page.locator('[data-view-layout="full"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.locator('main').evaluate(node => node.getBoundingClientRect().width)).toBeGreaterThan(pageWidth);
  await page.reload(); await page.waitForFunction(() => window.markdownEditor);
  await expect(page.locator('body')).toHaveClass(/full-width/);
  await clickMenu(page, '[data-view-layout="page"]');
  await expect(page.locator('body')).not.toHaveClass(/full-width/);
  await expect(page.locator('[data-view-layout="page"]')).toHaveAttribute('aria-pressed', 'true');
});

test('Ctrl+mouse wheel changes editor text only and prevents browser zoom', async ({ page }) => {
  await load(page, 'Text stays on the same page.\n');
  const before = await page.evaluate(() => ({
    pageWidth: document.querySelector('main').getBoundingClientRect().width,
    toolbarHeight: document.querySelector('.toolbar').getBoundingClientRect().height,
    toolbarFont: getComputedStyle(document.querySelector('.toolbar button')).fontSize,
    pixelRatio: devicePixelRatio
  }));
  const editor = page.locator('#editor');
  const box = await editor.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 80);
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.keyboard.up('Control');
  await expect(editor).toHaveCSS('font-size', '18px');
  expect(await page.evaluate(() => ({
    pageWidth: document.querySelector('main').getBoundingClientRect().width,
    toolbarHeight: document.querySelector('.toolbar').getBoundingClientRect().height,
    toolbarFont: getComputedStyle(document.querySelector('.toolbar button')).fontSize,
    pixelRatio: devicePixelRatio
  }))).toEqual(before);
});

test('focus and typewriter modes follow the active paragraph without changing Markdown', async ({ page }) => {
  const source = Array.from({ length: 45 }, (_, i) => `Абзац ${i + 1}`).join('\n\n') + '\n';
  await load(page, source);
  await clickMenu(page, '[data-view="focus"]');
  await expect(page.locator('body')).toHaveClass(/focus-mode/);
  await caret(page, '#editor p:nth-of-type(30)', 0);
  await expect(page.locator('#editor p:nth-of-type(30)')).toHaveClass(/active-block/);
  await clickMenu(page, '[data-view="typewriter"]');
  await expect(page.locator('body')).toHaveClass(/typewriter-mode/);
  expect(await out(page)).toBe(source);
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
});

test('typewriter keeps the caret visible and centered inside a long paragraph', async ({ page }) => {
  const source = `${'A long paragraph keeps going without a break. '.repeat(500)}\n`;
  await load(page, source);
  if (!await page.locator('body').evaluate(node => node.classList.contains('typewriter-mode')))
    await clickMenu(page, '[data-view="typewriter"]');
  const editor = page.locator('#editor');
  await editor.focus();
  await page.locator('#editor p').evaluate(node => {
    const text = node.firstChild;
    const selection = window.getSelection();
    selection.collapse(text, Math.floor(text.length * .9));
    document.dispatchEvent(new Event('selectionchange'));
  });
  await expect.poll(() => page.evaluate(() => {
    const range = window.getSelection().getRangeAt(0);
    const caret = range.getBoundingClientRect();
    const toolbarBottom = document.querySelector('.toolbar').getBoundingClientRect().bottom;
    const footerTop = document.querySelector('footer').getBoundingClientRect().top;
    const target = (toolbarBottom + footerTop) / 2;
    return Math.abs(caret.top + caret.height / 2 - target);
  })).toBeLessThan(3);
  expect(await out(page)).toBe(source);
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
});

test('typing groups undo and redo, restores caret, and respects saved baseline', async ({ page }) => {
  await load(page, 'Start\n'); await caret(page, '#editor p', 5); await page.keyboard.type(' abc');
  await page.keyboard.press('Control+z'); expect(await out(page)).toBe('Start\n');
  await page.keyboard.press('Control+y'); expect(await out(page)).toContain('Start abc');
  await page.evaluate(() => window.markdownEditor.receive({ type: 'saved', payload: { name: 'Saved.md' } }));
  await page.keyboard.press('Control+z'); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(true);
  await page.keyboard.press('Control+y'); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
  await page.keyboard.type('!'); expect(markdown.render(await out(page))).toContain('abc!');
});
test('history restores table deletion and original raw protected records', async ({ page }) => {
  const source = '| A | B |\r\n| --- | --- |\r\n| X | Y |\r\n\r\n<div>Unknown</div>\r\n';
  await load(page, source); await page.locator('#editor td').first().click(); await openTableTools(page); await page.locator('#table-tools [data-table="rowDelete"]').click();
  await page.keyboard.press('Control+z'); expect(await out(page)).toBe(source);
  await page.keyboard.press('Control+y'); expect(await out(page)).not.toContain('| X | Y |'); expect(await out(page)).toContain('<div>Unknown</div>');
});
test('partial copy/cut clipboard payload is valid Markdown and cut is reversible', async ({ page }) => {
  await load(page, 'Hello **world** tail\n'); await caret(page, '#editor strong', 1, 4);
  const payload = await page.evaluate(() => window.markdownEditor.features.clipboard.selectionData());
  expect(payload.text).toBe('orl'); expect(markdown.render(payload.markdown)).toContain('orl');
  await page.evaluate(() => window.markdownEditor.features.clipboard.cut()); expect(await out(page)).not.toContain('world');
  await page.keyboard.press('Control+z'); expect(await out(page)).toBe('Hello **world** tail\n');
});
test('plain Unicode paste is literal and Markdown paste creates structures in one undo step', async ({ page }) => {
  await load(page, ''); await page.locator('#editor').click();
  await page.evaluate(() => window.markdownEditor.features.clipboard.paste({ text: '# Привіт 👋 **текст**' }, 'plain'));
  await expect(page.locator('#editor h1')).toHaveCount(0); expect(await out(page)).toContain('\\#');
  await page.keyboard.press('Control+z');
  await page.evaluate(() => window.markdownEditor.features.clipboard.paste({ text: '# Заголовок\n\n- [ ] Завдання\n\n<div>Keep raw</div>\n' }, 'markdown'));
  await expect(page.locator('#editor h1')).toHaveText('Заголовок'); await expect(page.locator('#editor input[type=checkbox]')).toHaveCount(1);
  expect(await out(page)).toContain('<div>Keep raw</div>'); await page.keyboard.press('Control+z'); expect(await out(page)).toBe('');
});
test('protected blocks cannot be cut while clipboard copy preserves their raw source', async ({ page }) => {
  await load(page, 'Before\n\n<div>Raw</div>\n\nAfter\n');
  await page.locator('#editor').evaluate(editor => { const range = document.createRange(); range.selectNodeContents(editor); editor.focus(); window.getSelection().removeAllRanges(); window.getSelection().addRange(range); });
  const copied = await page.evaluate(() => window.markdownEditor.features.clipboard.selectionData()); expect(copied.markdown).toContain('<div>Raw</div>');
  await page.evaluate(() => window.markdownEditor.features.clipboard.cut()); await expect(page.locator('.opaque')).toHaveCount(1);
});
test('find matches formatted visible text, replaces all with case option and skips raw HTML', async ({ page }) => {
  await load(page, 'One **cat**, CAT and cat.\n\n<div>cat</div>\n');
  await page.keyboard.press('Control+h'); await page.locator('#find-text').fill('cat'); await expect(page.locator('#find-status')).toHaveText('3 збігів');
  await page.locator('#find-case').check(); await expect(page.locator('#find-status')).toHaveText('2 збігів');
  await page.locator('#replace-text').fill('dog'); await page.locator('[data-find="all"]').click();
  expect(await out(page)).toContain('**dog**'); expect(await out(page)).toContain('CAT'); expect(await out(page)).toContain('<div>cat</div>');
  await page.locator('[data-find="close"]').click(); await page.keyboard.press('Control+z'); expect(await out(page)).toContain('**cat**');
});
test('link dialog edits URL and title without navigating', async ({ page }) => {
  await load(page, 'Hello world\n'); await caret(page, '#editor p', 6, 11); await clickMenu(page, '[data-v2="link"]');
  await page.locator('#link-url').fill('https://example.com/a'); await page.locator('#link-title').fill('Title'); await page.locator('#link-dialog button[type=submit]').click();
  await expect(page.locator('#editor a')).toHaveText('world'); expect(await out(page)).toContain('https://example.com/a');
  await page.locator('#editor a').dblclick(); await page.locator('#link-url').fill('https://example.com/b'); await page.locator('#link-dialog button[type=submit]').click();
  const saved = await out(page); expect(saved).toContain('/b'); expect(saved).not.toContain('/a'); await load(page, saved); await expect(page.locator('#editor a')).toHaveAttribute('title', 'Title');
});
test('remote images are blocked until explicit loading and alt/title round trip', async ({ page }) => {
  let requests = 0; await page.route('https://example.com/image.png', route => { requests++; return route.abort(); });
  const source = '![Alt](https://example.com/image.png "Title")\n'; await load(page, source);
  await expect(page.locator('#editor img')).toHaveAttribute('alt', 'Alt'); expect(requests).toBe(0); expect(await out(page)).toBe(source);
  await clickMenu(page, '#load-remote-images'); await expect.poll(() => requests).toBe(1); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
});
test('nested mixed lists indent/outdent and single nested toggle round trip', async ({ page }) => {
  await load(page, '- Parent\n  1. Child\n  2. Sibling\n- Last\n'); await caret(page, '#editor ol li', 0);
  await page.keyboard.press('Tab'); await expect(page.locator('#notice')).toContainText('попередній пункт');
  await caret(page, '#editor ol li:nth-child(2)', 0); await page.keyboard.press('Tab');
  const nested = await out(page); expect(markdown.render(nested)).toContain('<ol>'); await load(page, nested);
  await caret(page, '#editor ol ol li', 0); await page.keyboard.press('Shift+Tab'); await expect(page.locator('#editor ol ol')).toHaveCount(0);
  await caret(page, '#editor ol li', 0); await page.locator('.toolbar [data-command="insertOrderedList"]').click();
  const result = await out(page); await load(page, result); await expect(page.locator('#editor .opaque')).toHaveCount(0);
});
test('task Enter continues checklist and toggling checkbox is undoable', async ({ page }) => {
  await load(page, '- [ ] First\n'); await caret(page, '#editor li', 5); await page.keyboard.press('Enter'); await page.keyboard.type('Second');
  await expect(page.locator('#editor input[type=checkbox]')).toHaveCount(2);
  await page.locator('#editor input').first().check(); expect(await out(page)).toContain('- [x] First');
  await page.keyboard.press('Control+z'); expect(await out(page)).toContain('- [ ] First');
  const result = await out(page); await load(page, result); await expect(page.locator('#editor input')).toHaveCount(2);
});
test('code blocks remain literal, accept Enter/Tab and choose safe Markdown fences', async ({ page }) => {
  await load(page, '```js\n**literal** `x`\n```\n'); await caret(page, '#editor pre code', 15); await page.keyboard.press('Enter'); await page.keyboard.press('Tab'); await page.keyboard.type('```');
  const result = await out(page); expect(result).toContain('````js'); expect(markdown.render(result)).toContain('**literal**');
  await load(page, result); await expect(page.locator('#editor pre')).toContainText('```'); await expect(page.locator('#editor pre strong')).toHaveCount(0);
});
test('inline code and quote/rule commands export as Markdown', async ({ page }) => {
  await load(page, 'Hello\n'); await caret(page, '#editor p', 0, 5); await clickMenu(page, '[data-v2="inlineCode"]');
  await page.locator('#code-text').fill('a ` b'); await page.locator('#code-dialog button[type=submit]').click(); expect(await out(page)).toContain('``a ` b``');
  await clickMenu(page, '[data-v2="quote"]'); expect(await out(page)).toContain('> ');
  await clickMenu(page, '[data-v2="rule"]'); await expect(page.locator('#editor hr')).toHaveCount(1);
});
test('table selection alone preserves exact raw Markdown; columns move and align together', async ({ page }) => {
  const source = '|A|B|C|\n|---|---|---|\n|1|2|3|\n'; await load(page, source); await page.locator('#editor td').nth(1).click();
  await clickMenu(page, '[data-table-v2="selectColumn"]'); expect(await out(page)).toBe(source); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
  await clickMenu(page, '[data-table-v2="columnLeft"]'); await expect(page.locator('#editor th')).toHaveText(['B', 'A', 'C']);
  await clickMenu(page, '[data-table-v2="alignCenter"]'); expect(await out(page)).toContain(':---:');
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); expect(await out(page)).toBe(source);
});
test('bulk row deletion promotes header and can be undone', async ({ page }) => {
  const source = '| A | B |\n| --- | --- |\n| X | Y |\n| M | N |\n'; await load(page, source);
  await page.locator('#editor th').first().click(); await page.locator('#editor tr').nth(1).locator('td').last().click({ modifiers: ['Shift'] });
  await openTableTools(page); await page.locator('#table-tools [data-table="rowDelete"]').click(); await expect(page.locator('#editor th')).toHaveText(['M', 'N']);
  await page.keyboard.press('Control+z'); expect(await out(page)).toBe(source);
});
test('Excel HTML paste shows losses, rejects scripts, and preserves rectangular cell coordinates', async ({ page }) => {
  await load(page, ''); await page.locator('#editor').click();
  await page.evaluate(() => window.markdownEditor.features.clipboard.paste({ html: '<table style="color:red"><tr><td rowspan="2">A</td><td>B</td></tr><tr><td>C</td></tr></table><script>window.bad=true</script>' }));
  await expect(page.locator('#paste-dialog')).toBeVisible(); await expect(page.locator('#paste-report')).toContainText('Об’єднані');
  await page.locator('#paste-dialog [data-confirm]').click(); await expect(page.locator('#editor th')).toHaveText(['A', 'B']); await expect(page.locator('#editor td')).toHaveText(['', 'C']);
  expect(await page.evaluate(() => window.bad)).toBeUndefined(); expect(await out(page)).not.toContain('<script>');
  await page.keyboard.press('Control+z'); await expect(page.locator('#editor table')).toHaveCount(0);
});
test('TSV from spreadsheets becomes a rectangular GFM table', async ({ page }) => {
  await load(page, ''); await page.locator('#editor').click();
  await page.evaluate(() => window.markdownEditor.features.clipboard.paste({ text: 'Name\tValue\nПривіт\t42\n' }));
  await expect(page.locator('#editor th')).toHaveText(['Name', 'Value']); await expect(page.locator('#editor td')).toHaveText(['Привіт', '42']); expect(markdown.render(await out(page))).toContain('<table>');
});
test('source mode leaves untouched source exactly and changes survive save acknowledgement', async ({ page }) => {
  const source = '# Title\r\n\r\n-   a\r\n\r\n<div>Raw</div>\r\n'; await load(page, source); await caret(page, '#editor h1', 2);
  await clickMenu(page, '[data-v2="source"]'); await clickMenu(page, '[data-v2="source"]'); expect(await out(page)).toBe(source);
  await clickMenu(page, '[data-v2="source"]'); await page.locator('#source-editor').fill(source.replace('Title', 'Edited'));
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(true);
  await page.evaluate(() => window.markdownEditor.receive({ type: 'saved', payload: { name: 'Saved.md' } }));
  expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false); await clickMenu(page, '[data-v2="source"]'); await expect(page.locator('#editor h1')).toHaveText('Edited');
});
test('editing one protected block source preserves others and undo restores raw bytes', async ({ page }) => {
  const source = 'Text\n\n<div>One</div>\n\n<custom>Two</custom>\n'; await load(page, source);
  await page.locator('.opaque').first().evaluate(node => { const r = document.createRange(); r.selectNodeContents(node); window.getSelection().removeAllRanges(); window.getSelection().addRange(r); document.dispatchEvent(new Event('selectionchange')); });
  await clickMenu(page, '[data-v2="blockSource"]'); await page.locator('#block-source-text').fill('## New\n'); await page.locator('#block-source-dialog button[type=submit]').click();
  await expect(page.locator('#source-review-dialog')).toBeVisible();
  await page.locator('[data-review="cancel"]').click(); expect(await out(page)).toBe(source);
  await expect(page.locator('#block-source-dialog')).toBeVisible();
  await page.locator('#block-source-dialog button[type=submit]').click();
  await page.locator('[data-review="confirm"]').click();
  await expect(page.locator('#editor h2')).toHaveText('New');
  expect(await out(page)).toContain('## New'); expect(await out(page)).toContain('<custom>Two</custom>');
  await page.keyboard.press('Control+z'); expect(await out(page)).toBe(source);
});
test('outline follows headings and keyboard can navigate to a selected heading', async ({ page }) => {
  await load(page, '# A\n\nText\n\n## B\n');
  await clickMenu(page, '[data-v2="outline"]');
  const centers = await page.evaluate(() => {
    const document = window.document.querySelector('main').getBoundingClientRect();
    const pane = window.document.querySelector('#document-pane').getBoundingClientRect();
    return { document: document.left + document.width / 2, pane: pane.left + pane.width / 2 };
  });
  expect(Math.abs(centers.document - centers.pane)).toBeLessThan(1);
  await expect(page.locator('#outline button')).toHaveText(['A', 'B']); await page.locator('#outline button').last().focus(); await page.keyboard.press('Enter');
  expect(await page.evaluate(() => { const node = window.getSelection().anchorNode; return (node.nodeType === 3 ? node.parentElement : node).closest('h2')?.textContent; })).toBe('B');
});

for (const width of [760, 1160, 1920]) {
  for (const layout of ['page', 'full']) {
    test(`outline and ${layout} document occupy separate columns at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 760 ? 600 : 900 });
      const source = Array.from({ length: 40 }, (_, index) => `## Section ${index + 1}: a heading that wraps in the outline\n\n${'Document text stays inside its own column. '.repeat(10)}`).join('\n\n') + '\n';
      await load(page, source);
      await clickMenu(page, `[data-view-layout="${layout}"]`);
      const originalWidth = await page.locator('main').evaluate(node => node.getBoundingClientRect().width);
      await clickMenu(page, '[data-v2="outline"]');
      async function geometry() {
        return page.evaluate(() => {
          const outline = document.querySelector('#outline');
          const sidebar = outline.getBoundingClientRect();
          const pane = document.querySelector('#document-pane').getBoundingClientRect();
          const main = document.querySelector('main').getBoundingClientRect();
          const content = document.querySelector('#source-editor:not([hidden])') ?? document.querySelector('#editor');
          const text = content.getBoundingClientRect();
          return { sidebarRight: sidebar.right, sidebarBottom: sidebar.bottom, paneLeft: pane.left, paneRight: pane.right, textLeft: text.left, textRight: text.right, centerDifference: Math.abs(main.left + main.width / 2 - pane.left - pane.width / 2), sidebarScrollable: outline.scrollHeight > outline.clientHeight, footerTop: document.querySelector('footer').getBoundingClientRect().top };
        });
      }
      await expect.poll(async () => { const g = await geometry(); return g.sidebarBottom <= g.footerTop; }).toBe(true);
      for (const scrolled of [false, true]) {
        if (scrolled) await page.evaluate(() => window.scrollTo(0, 650));
        const g = await geometry();
        expect(g.sidebarRight).toBeLessThanOrEqual(g.paneLeft);
        expect(g.textLeft).toBeGreaterThanOrEqual(g.paneLeft);
        expect(g.textRight).toBeLessThanOrEqual(g.paneRight);
        expect(g.sidebarScrollable).toBe(true);
        if (layout === 'page') expect(g.centerDifference).toBeLessThan(1);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.setViewportSize({ width: width === 1920 ? 1160 : 1920, height: 900 });
      const resized = await geometry();
      expect(resized.sidebarRight).toBeLessThanOrEqual(resized.textLeft);
      await page.setViewportSize({ width, height: width === 760 ? 600 : 900 });
      await clickMenu(page, '[data-v2="find"]');
      await expect.poll(async () => { const g = await geometry(); return g.sidebarBottom <= g.footerTop; }).toBe(true);
      await page.locator('[data-find="close"]').click();
      await page.screenshot({ path: `artifacts/ui-2.6.1-outline-${layout}-${width}.png` });
      await clickMenu(page, '[data-v2="source"]');
      const sourceGeometry = await geometry();
      expect(sourceGeometry.sidebarRight).toBeLessThan(sourceGeometry.textLeft);
      await expect(page.locator('#source-editor')).toHaveValue(source);
      await clickMenu(page, '[data-v2="source"]');
      await clickMenu(page, '[data-v2="outline"]');
      await expect(page.locator('#outline')).toBeHidden();
      expect(await page.locator('main').evaluate(node => node.getBoundingClientRect().width)).toBe(originalWidth);
      expect(await out(page)).toBe(source);
      expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
    });
  }
}
test('recovery payload includes pending source edits and original saved baseline', async ({ page }) => {
  await load(page, 'Original\n'); await clickMenu(page, '[data-v2="source"]'); await page.locator('#source-editor').fill('Unsaved\n');
  const result = await page.evaluate(() => window.markdownEditor.receive({ type: 'recovery' })); expect(result.markdown).toBe('Unsaved\n'); expect(result.savedMarkdown).toBe('Original\n');
  await load(page, 'Original\n'); await page.evaluate(() => window.markdownEditor.receive({ type: 'restoreDraft', payload: { markdown: 'Unsaved\n', savedMarkdown: 'Original\n' } }));
  expect(await out(page)).toBe('Unsaved\n'); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(true);
});
test('HTML export is standalone inert content and print copy includes literal unsupported markup', async ({ page }) => {
  await load(page, '# Title\n\nText **bold**\n\n<div>Raw</div>\n');
  const result = await page.evaluate(() => window.markdownEditor.receive({ type: 'html' }));
  expect(result.html).toContain('<!doctype html>'); expect(result.html).toContain('<style>'); expect(result.html).toContain('&lt;div&gt;Raw&lt;/div&gt;'); expect(result.html).not.toContain('<script');
  await page.evaluate(() => window.markdownEditor.receive({ type: 'preparePrint' })); await page.emulateMedia({ media: 'print' }); await expect(page.locator('#print-document')).toBeVisible(); await expect(page.locator('header')).toBeHidden(); await expect(page.locator('#print-document strong')).toHaveText('bold');
});
