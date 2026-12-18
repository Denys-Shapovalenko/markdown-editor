import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__markdownEditorLanguage = 'en'; window.__dropped = [];
    window.chrome = { webview: { postMessage() {}, postMessageWithAdditionalObjects: (message, objects) => window.__dropped.push({ message, names: objects.map(file => file.name) }), addEventListener() {} } };
  });
  await page.goto('/'); await page.waitForFunction(() => window.markdownEditor);
});

async function dispatchFileEvent(page, type, files) {
  return page.evaluate(([type, files]) => {
    const data = new DataTransfer();
    for (const name of files) data.items.add(new File(['# x'], name, { type: 'text/markdown' }));
    const event = new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true });
    document.querySelector('#editor').dispatchEvent(event);
    return event.defaultPrevented;
  }, [type, files]);
}

test('dropping files hands them to the host and keeps the page from navigating', async ({ page }) => {
  expect(await dispatchFileEvent(page, 'dragover', ['a.md'])).toBe(true);
  expect(await dispatchFileEvent(page, 'drop', ['a.md', 'b.md'])).toBe(true);
  expect(await page.evaluate(() => window.__dropped)).toEqual([{ message: { type: 'dropFiles' }, names: ['a.md', 'b.md'] }]);
});

test('dragging text inside the page is not treated as a file drop', async ({ page }) => {
  await page.evaluate(() => {
    const data = new DataTransfer(); data.setData('text/plain', 'hello');
    document.querySelector('#editor').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  expect(await page.evaluate(() => window.__dropped)).toEqual([]);
});
