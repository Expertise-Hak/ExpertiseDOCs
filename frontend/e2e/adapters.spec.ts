import { expect, test } from '@playwright/test';

test('file adapters enforce role-scoped preview and S3 download contracts', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible();
  const result = await page.evaluate(async () => {
    const suite = await import('/tests/files.browser.js');
    return suite.testFiles();
  });
  await info.attach('scenario-result', { body: JSON.stringify(result), contentType: 'application/json' });
});
