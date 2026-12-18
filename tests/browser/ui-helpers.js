import { expect } from '@playwright/test';

export async function openTableTools(page) {
  const panel = page.locator('#table-tools');
  if (!await panel.isVisible()) await page.locator('#table-tools-trigger').click();
  await expect(panel).toBeVisible();
}
