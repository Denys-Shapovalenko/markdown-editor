import { test, expect } from '@playwright/test';

const source = '# Diagram\r\n\r\n```mermaid\r\nflowchart LR\r\n  A[Start] --> B[Finish]\r\n```\r\n\r\nParagraph\r\n';
const load = (page, text = source, profile = 'gfm') => page.evaluate(([text, profile]) => window.markdownEditor.load(text, 'Diagram.md', { profile: { id: profile } }), [text, profile]);
const output = page => page.evaluate(() => window.markdownEditor.export());
const receive = (page, type, payload) => page.evaluate(([type, payload]) => window.markdownEditor.receive({ type, payload }), [type, payload]);
const image = page => page.locator('#editor [data-mermaid-preview] img');
test.beforeEach(async ({ page }) => { await page.goto('/'); await page.waitForFunction(() => window.markdownEditor); });

test('Mermaid renders offline as a read-only image while preserving exact source and clean state', async ({ page }) => {
  const external = []; page.on('request', request => { if (!request.url().startsWith('http://127.0.0.1:4173/') && !request.url().startsWith('data:')) external.push(request.url()); });
  await load(page); await expect(image(page)).toHaveCount(1, { timeout: 20000 });
  await expect(image(page)).toHaveAttribute('src', /^data:image\/svg\+xml/); expect(await image(page).evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  await expect(page.locator('#editor .opaque')).toHaveAttribute('contenteditable', 'false'); expect(await output(page)).toBe(source); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false); expect(external).toEqual([]);
  const svg = await image(page).evaluate(img => decodeURIComponent(img.src.split(',').slice(1).join(','))); expect(svg).toContain('Start'); expect(svg).toContain('Finish');
});

test('standalone HTML and print embed rendered diagrams without scripts and retain fallback for invalid code', async ({ page }) => {
  const text = source + '\n```mermaid\nthis is not a diagram\n```\n'; await load(page, text);
  const result = await receive(page, 'html'); expect(result.error).toBeUndefined(); expect(result.html).toContain('data:image/svg+xml'); expect(result.html).toContain('this is not a diagram'); expect(result.html).not.toContain('<script');
  await receive(page, 'preparePrint'); await expect(page.locator('#print-document .mermaid-diagram img')).toHaveCount(1); expect(await output(page)).toBe(text);
});

for (const [name, code] of [
  ['sequence', 'sequenceDiagram\nAlice->>Bob: Hello\nBob-->>Alice: Ready'],
  ['class', 'classDiagram\nAnimal <|-- Duck\nAnimal : +run()'],
  ['state', 'stateDiagram-v2\n[*] --> Ready\nReady --> Done'],
  ['entity relationship', 'erDiagram\nCUSTOMER ||--o{ ORDER : places'],
  ['mindmap', 'mindmap\n  root((Plan))\n    First\n    Second']
]) test(`${name} diagrams use the bundled renderer`, async ({ page }) => {
  const text = '```mermaid\n' + code + '\n```\n'; await load(page, text, 'obsidian'); await expect(image(page)).toHaveCount(1, { timeout: 20000 }); expect(await output(page)).toBe(text);
});

test('rendering survives edits, undo, save acknowledgment, recovery and document switches without leaking preview markup', async ({ page }) => {
  await load(page); await expect(image(page)).toHaveCount(1, { timeout: 20000 });
  await page.locator('#editor > p').click(); await page.keyboard.press('End'); await page.keyboard.type(' Edited'); const edited = await output(page);
  await page.evaluate(() => window.markdownEditor.features.undo()); expect(await output(page)).toBe(source); await expect(image(page)).toHaveCount(1);
  await page.evaluate(() => window.markdownEditor.features.undo(true)); expect(await output(page)).toBe(edited);
  await receive(page, 'saved', { name: 'Diagram.md', documentKey: 'C:\\Diagram.md' });
  const recovery = await receive(page, 'recovery'); expect(recovery.markdown).toBe(edited); expect(recovery.markdown).not.toContain('data:image'); expect(recovery.markdown).not.toContain('data-mermaid-preview');
  await receive(page, 'activateDocument', { id: 'second' }); await load(page, 'Second\n'); await receive(page, 'activateDocument', { id: 'initial' });
  await expect(image(page)).toHaveCount(1); expect(await output(page)).toBe(edited); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
  await receive(page, 'restoreDraft', { markdown: edited + '\r\nRecovered edit\r\n', savedMarkdown: edited, profile: { id: 'gfm', extensions: [] } });
  await expect(image(page)).toHaveCount(1); expect(await output(page)).toContain('Recovered edit'); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(true);
});

test('invalid and oversized diagrams show a source fallback while protected blocks cannot be deleted', async ({ page }) => {
  const raw = '```mermaid\nnot a diagram\n```\n\n```mermaid\n' + 'x'.repeat(50001) + '\n```\n'; await load(page, raw);
  await expect(page.locator('[data-mermaid-preview] pre')).toHaveCount(2, { timeout: 20000 }); expect(await output(page)).toBe(raw); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
  const error = await page.evaluate(() => { document.querySelector('#editor .opaque').remove(); try { window.markdownEditor.export(); } catch (error) { return error.message; } }); expect(error).toContain('Saving has stopped');
});

test('diagram directives cannot enable host scripts, links, HTML labels, or network resources', async ({ page }) => {
  const requests = []; page.on('request', request => { if (request.url().includes('example.test')) requests.push(request.url()); });
  const raw = "```mermaid\n%%{init: {\"securityLevel\":\"loose\", \"htmlLabels\":true}}%%\nflowchart LR\nA[\"<img src='https://example.test/image.png' onerror='parent.pwned=1'>\"] --> B[Safe]\nclick B \"https://example.test\"\n```\n";
  await load(page, raw); await expect(image(page)).toHaveCount(1, { timeout: 20000 });
  const svg = await image(page).evaluate(img => decodeURIComponent(img.src.split(',').slice(1).join(',')));
  expect(svg).not.toContain('<foreignObject'); expect(svg).not.toContain('<img '); expect(svg).not.toContain('<script'); expect(svg).not.toContain('<a ');
  expect(await page.evaluate(() => window.pwned)).toBeUndefined(); expect(requests).toEqual([]); await expect(page.locator('#editor svg, #editor iframe')).toHaveCount(0);
  await expect(page.locator('#mermaid-renderer')).toHaveAttribute('sandbox', 'allow-scripts'); expect(await output(page)).toBe(raw);
});

test('light/dark previews change without dirtying the source and exports stay legible on white paper', async ({ page }) => {
  await load(page); await expect(image(page)).toHaveCount(1, { timeout: 20000 }); const light = await image(page).getAttribute('src');
  await page.locator('[data-menu=view] summary').click(); await page.locator('[data-view=theme]').click();
  await expect.poll(() => image(page).getAttribute('src')).not.toBe(light); await expect(image(page)).toHaveCount(1);
  expect(await output(page)).toBe(source); expect(await page.evaluate(() => window.markdownEditor.dirty)).toBe(false);
  const html = (await receive(page, 'html')).html; expect(html).toContain(light.replace(/&/g, '&amp;'));
  await page.screenshot({ path: 'artifacts/screenshots/2.8.5-mermaid-dark.png' });
});
