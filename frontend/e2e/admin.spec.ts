import { expect, test } from '@playwright/test';

test('real admin workspace loads users, directions and persists access changes', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const suite = await import('/tests/admin-real.browser.js');
    return suite.testAdminWorkspace();
  });
  expect(result.assertions).toBeGreaterThanOrEqual(12);
  await page.screenshot({ path: 'test-results/admin-workspace.png', fullPage: true });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 },
    { width: 390, height: 844 }, { width: 320, height: 700 }]) {
    await page.setViewportSize(viewport);
    const width = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    expect(width.document, `page overflow at ${viewport.width}px`).toBeLessThanOrEqual(width.viewport);
  }
});
