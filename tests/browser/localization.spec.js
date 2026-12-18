import { test, expect } from '@playwright/test';

test.use({ locale: 'uk-UA' });

for (const [locale, expected, saveLabel] of [['uk-UA', 'uk', 'Зберегти'], ['ru-RU', 'uk', 'Зберегти'], ['en-US', 'en', 'Save'], ['de-DE', 'en', 'Save']]) {
  test(`${locale} selects ${expected} throughout editor UI and preserves document content`, async ({ page }) => {
    await page.addInitScript(language => { window.__markdownEditorLanguage = language; }, locale);
    await page.goto('/');
    await page.waitForFunction(() => window.markdownEditor);
    await expect(page.locator('html')).toHaveAttribute('lang', expected);
    await expect(page.locator('.toolbar [data-file="save"]')).toHaveAttribute('aria-label', saveLabel);
    await expect(page.locator('#link-dialog h2')).toHaveText(expected === 'uk' ? 'Посилання або зображення' : 'Link or image');
    await expect(page.locator('#source-editor')).toHaveAttribute('aria-label', expected === 'uk' ? 'Markdown джерело документа' : 'Document Markdown source');
    const source = '# Привіт / Hello\n\nUser text stays unchanged.\n';
    await page.evaluate(source => window.markdownEditor.load(source), source);
    expect(await page.evaluate(() => window.markdownEditor.export())).toBe(source);
    const result = await page.evaluate(() => window.markdownEditor.receive({ type: 'html' }));
    expect(result.html).toContain(`lang="${expected}"`);
    expect(result.html).toContain('Привіт / Hello');
    if (expected === 'en') {
      const ui = await page.evaluate(() => {
        const clone = document.body.cloneNode(true);
        clone.querySelectorAll('#editor,#print-document,script').forEach(node => node.remove());
        return clone.textContent + [...clone.querySelectorAll('[title],[aria-label]')].map(node => node.title + node.getAttribute('aria-label')).join(' ');
      });
      expect(ui).not.toMatch(/[\u0400-\u04ff]/);
    }
  });
}
