import { expect, test } from '@playwright/test';

const scenarios = [
  ['validation', 'testValidation'],
  ['author', 'testAuthor'],
  ['secretary', 'testSecretary'],
  ['expert', 'testExpert'],
  ['expert', 'testRepeat'],
  ['chair', 'testChair'],
  ['admin', 'testAdmin'],
  ['chair-ui', 'testChairUI', false],
  ['chair-ui', 'testChairUI', true],
  ['layout', 'testLayout'],
] as const;

for (const [module, run, arg] of scenarios) {
  const name = run === 'testRepeat' ? 'repeat review' : module;
  test(arg === undefined ? name : `${name} (admin=${arg})`, async ({ page }, info) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible();
    const result = await page.evaluate(async ({ module, run, arg }) => {
      const suite = await import(`/tests/${module}.browser.js`);
      return suite[run](arg);
    }, { module, run, arg });
    await info.attach('scenario-result', { body: JSON.stringify(result), contentType: 'application/json' });
  });
}
