import { expect, test } from '@playwright/test';

test('request lifecycle contracts', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const suite = await import('/tests/contracts.browser.js');
    return suite.testContracts();
  });
  expect(result.contracts).toBeGreaterThan(0);
});

test('file adapters enforce role-scoped preview and S3 download contracts', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible();
  const result = await page.evaluate(async () => {
    const suite = await import('/tests/files.browser.js');
    return suite.testFiles();
  });
  await info.attach('scenario-result', { body: JSON.stringify(result), contentType: 'application/json' });
});

test('secretary, expert and administrator use their own workspace and document actions', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const suite = await import('/tests/roles-real.browser.js');
    return suite.testRolesReal();
  });
  expect(result).toContain('admin chair controls');
});
