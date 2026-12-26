import { expect, test } from '@playwright/test';

test('real admin workspace loads users, directions and persists access changes', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const suite = await import('/tests/admin-real.browser.js');
    return suite.testAdminWorkspace();
  });
  expect(result.assertions).toBeGreaterThanOrEqual(12);
  const edit = page.getByRole('button', { name: /Изменить доступ — Тестовый Эксперт/ });
  await edit.click();
  await expect(page.getByRole('dialog')).toContainText('expert@example.test');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(edit).toBeFocused();
  await page.screenshot({ path: 'test-results/admin-workspace.png', fullPage: true });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 },
    { width: 390, height: 844 }, { width: 320, height: 700 }]) {
    await page.setViewportSize(viewport);
    const width = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    expect(width.document, `page overflow at ${viewport.width}px`).toBeLessThanOrEqual(width.viewport);
  }
});

test('directions support cancel, error, disable and restore without losing old records', async ({ page }) => {
  let active = true;
  let fail = true;
  let mutations = 0;
  await page.route('**/*', async handler => {
    const path = new URL(handler.request().url()).pathname;
    let data: any;
    if (path === '/login') data = { access_token: 'admin-fixture', refresh_token: 'fixture', token_type: 'bearer' };
    else if (path === '/me') data = { id: 7, full_name: 'Администратор', email: 'admin@example.test', role: 'admin' };
    else if (path === '/admin/users' || path === '/admin/chairs') data = [];
    else if (path === '/admin/fields') data = [{ id: 1, name: 'Биология', is_active: active }];
    else if (path === '/admin/fields/1/experts') data = [
      { id: 8, name: 'Эксперт по биологии', subdivision: 'Институт', enabled: false, available: true, chair: true }];
    else if (path === '/admin/fields/1/experts/8' && handler.request().method() === 'PUT')
      data = { id: 8, enabled: handler.request().postDataJSON().enabled };
    else if (path === '/admin/fields/1') {
      mutations++;
      if (fail) { await handler.fulfill({ status: 409, json: { detail: 'Изменение не сохранено' } }); return; }
      active = handler.request().postDataJSON().is_active;
      data = { id: 1, name: 'Биология', is_active: active };
    } else return handler.continue();
    await handler.fulfill({ json: data });
  });
  await page.goto('/');
  await page.locator('#email').fill('admin@example.test');
  await page.locator('#password').fill('fixture');
  await page.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
  await page.getByRole('button', { name: 'Направления', exact: true }).click();
  const disable = page.getByRole('button', { name: 'Отключить направление: Биология', exact: true });
  page.once('dialog', d => d.dismiss());
  await disable.click();
  expect(mutations).toBe(0);
  page.on('dialog', d => d.accept());
  await disable.click();
  await expect(page.getByRole('alert')).toContainText('Изменение не сохранено');
  await expect(disable).toBeEnabled();
  fail = false;
  await disable.click();
  await expect(disable).toHaveCount(0);
  await expect(page.getByText('Направление «Биология» отключено', { exact: true })).toBeVisible();
  await page.getByLabel('Показать отключённые').check();
  const restore = page.getByRole('button', { name: 'Восстановить направление: Биология', exact: true });
  await expect(restore).toBeVisible();
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `test-results/directions-${width}.png`, fullPage: true });
  }
  await restore.click();
  await expect(disable).toBeVisible();
  expect(active).toBe(true);
  await page.getByRole('button', { name: 'Эксперты', exact: true }).click();
  const specialist = page.getByRole('checkbox', { name: /Эксперт по биологии/ });
  await specialist.click();
  await expect(specialist).toBeChecked();
  await expect(specialist).toBeEnabled();
  await expect(page.getByText(/С правом председательства · 1/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
