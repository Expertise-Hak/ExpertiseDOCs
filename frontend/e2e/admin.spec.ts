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

test('admin records vacation and substitute, audits the change, exports and validates quorum', async ({ page }) => {
  const people = ['Сидоров Сергей', 'Иванова Анна'].map((full_name, i) => ({
    id: 21 + i, user_id: 31 + i, email: 'expert' + i + '@example.test', full_name,
    subdivision: 'Институт', work_position: 'Профессор', fields: [{ id: 1, name: 'Физика' }],
    status: 'available', user_status: 'active', load: i ? 0 : 1, substitute: null,
  }));
  let settings = { route: 'Б', minimum: 3, quorum: 2 };
  let auditQuery = '';
  let exportQuery = '';
  await page.route('**/*', async route => {
    const req = route.request();
    const { pathname, searchParams } = new URL(req.url());
    let json: unknown;
    if (pathname === '/login') json = { access_token: 'fixture', refresh_token: 'fixture', token_type: 'bearer' };
    else if (pathname === '/me') json = { id: 8, role: 'admin', full_name: 'Тест Администратор', email: 'admin@example.test' };
    else if (pathname === '/admin/chairs' || pathname === '/admin/users') json = [];
    else if (pathname === '/admin/fields') json = [{ id: 1, name: 'Физика', route: 'Б', is_active: true }];
    else if (pathname === '/admin/experts') json = people;
    else if (pathname === '/admin/experts/21' && req.method() === 'PATCH') {
      const changes = req.postDataJSON();
      expect(changes).toMatchObject({ status: 'vacation', substitute: 22, absence_from: '2027-01-10', absence_to: '2027-01-20' });
      expect(changes).not.toHaveProperty('fields');
      json = Object.assign(people[0], changes);
    } else if (pathname === '/admin/audit') {
      auditQuery = searchParams.get('action') || '';
      json = [{ id: 5, actor_id: 8, actor_name: 'Тест Администратор', created_at: '2026-01-01T10:00:00Z',
        ip_address: '127.0.0.1', object_type: 'expert', object_id: '21', action: 'expert_updated', details: { status: people[0].status } }];
    } else if (pathname === '/admin/audit/export') {
      exportQuery = searchParams.get('action') || '';
      return route.fulfill({ contentType: 'text/csv', body: 'id,action\n5,expert_updated' });
    } else if (pathname === '/admin/commission-settings') json = [settings];
    else if (pathname === '/admin/commission-settings/%D0%91') {
      settings = { ...settings, ...req.postDataJSON() };
      json = settings;
    } else return route.continue();
    await route.fulfill({ json });
  });
  await page.goto('/');
  await page.locator('#email').fill('admin@example.test');
  await page.locator('#password').fill('fixture');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Реестр экспертов').click();
  await button('Изменить профиль — Сидоров Сергей').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Статус эксперта').selectOption('vacation');
  await dialog.getByLabel('Замещающий эксперт').selectOption('22');
  await dialog.getByLabel('Начало отсутствия').fill('2027-01-10');
  await dialog.getByLabel('Конец отсутствия').fill('2027-01-20');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByText('Замещает — Иванова Анна')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 750 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 1360, height: 900 });
  await button('Журнал аудита').click();
  await page.getByLabel('Действие', { exact: true }).fill('expert_updated');
  await button('Применить фильтры').click();
  await expect.poll(() => auditQuery).toBe('expert_updated');
  await page.getByText('Подробности', { exact: true }).click();
  await expect(page.getByText(/"vacation"/)).toBeVisible();
  const download = page.waitForEvent('download');
  await button('Скачать CSV').click();
  expect((await download).suggestedFilename()).toBe('audit-log.csv');
  expect(exportQuery).toBe('expert_updated');
  await button('Справочники и маршруты').click();
  await button('Изменить маршрут Б').click();
  await dialog.getByLabel('Кворум').fill('4');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Кворум не может превышать');
  await dialog.getByLabel('Минимальный состав').fill('5');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByText('Настройки маршрута Б сохранены')).toBeVisible();
  expect(settings).toEqual({ route: 'Б', minimum: 5, quorum: 4 });
});
