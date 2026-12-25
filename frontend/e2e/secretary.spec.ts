import { expect, test } from '@playwright/test';

test('secretary queue explains next steps and supports filtered review', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const suite = await import('/tests/secretary-workspace.browser.js');
    return suite.testSecretaryWorkspace();
  });
  expect(result.completed).toBe(true);
  await page.screenshot({ path: 'test-results/secretary-workspace.png', fullPage: true });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 },
    { width: 390, height: 844 }, { width: 320, height: 700 }]) {
    await page.setViewportSize(viewport);
    const size = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    expect(size.document, `secretary detail overflow at ${viewport.width}px`).toBeLessThanOrEqual(size.viewport);
  }
});
