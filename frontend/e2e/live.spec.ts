import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('registration, denied login, author login and persistent draft through Nginx', async ({ request, page }) => {
  const email = `author-${randomUUID()}@example.com`;
  const password = randomUUID();
  const registration = await request.post('/register', { data: { email, password, full_name: 'Тестовый автор' } });
  expect(registration.status()).toBe(201);
  expect(await registration.json()).toMatchObject({ email, role: 'author' });

  const document = await page.goto('/');
  expect(document?.headers()['content-security-policy']).toContain("script-src 'self'");
  expect(document?.headers()['content-security-policy']).toContain("frame-src 'self' blob:");
  await page.locator('#email').fill(email);
  await page.locator('#password').fill('incorrect-password');
  const denied = page.waitForResponse(response => new URL(response.url()).pathname === '/login');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  expect((await denied).status()).toBe(401);
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled();

  await page.locator('#password').fill(password);
  const signedIn = page.waitForResponse(response => new URL(response.url()).pathname === '/login');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  const login = await signedIn;
  expect(login.status()).toBe(200);
  const { access_token } = await login.json();
  await expect(page.getByRole('heading', { name: 'Мои заявки' })).toBeVisible();

  const title = `Черновик ${randomUUID()}`;
  const draft = await request.post('/forms', {
    headers: { Authorization: `Bearer ${access_token}` },
    data: { title },
  });
  expect(draft.status()).toBe(201);
  const { id } = await draft.json();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await page.getByRole('button', { name: 'На доработку 0' }).click();
  await expect(page.getByText('В этой категории пока нет заявок')).toBeVisible();
  await page.getByRole('button', { name: 'Черновики 1' }).click();
  await expect(page.getByRole('combobox', { name: 'Статус' })).toHaveValue('draft');
  await page.getByRole('searchbox', { name: 'Поиск по заявкам' }).fill(`№ ${id}`);
  await page.getByRole('button', { name: `Продолжить черновик №${id}` }).click();
  await expect(page.getByPlaceholder('Название материала')).toHaveValue(title);
  await page.getByLabel('Я обучающийся').check();
  await page.locator('.wizard-page input[type=email]').fill(email);
  await page.getByLabel('ФИО научного руководителя').fill('Учебный Руководитель');
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  await expect(page.getByText('Изменения в заявке №' + id + ' сохранены')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: `Продолжить черновик №${id}` }).click();
  await expect(page.getByLabel('Я обучающийся')).toBeChecked();
  await expect(page.locator('.wizard-page input[type=email]')).toHaveValue(email);
  await expect(page.getByLabel('ФИО научного руководителя')).toHaveValue('Учебный Руководитель');
  await page.getByRole('button', { name: 'Назад к заявкам' }).click();
  await page.getByRole('button', { name: new RegExp(title) }).click();
  await expect(page.getByRole('heading', { name: new RegExp(title) })).toBeVisible();
  await expect(page.getByText('Создан черновик', { exact: false })).toBeVisible();

  await expect(page.getByText('Почта для связи: ' + email)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Отозвать заявку' })).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.route('**/logout', route => route.fulfill({ status: 503 }));
  const logoutButton = page.getByRole('button', { name: 'Выйти', exact: true });
  await logoutButton.click();
  await expect(page.getByRole('alert')).toContainText('Не удалось завершить сессию');
  await expect(logoutButton).toBeEnabled();
  expect((await request.get('/me', { headers: { Authorization: `Bearer ${access_token}` } })).status()).toBe(200);
  await page.unroute('**/logout');

  const loggedOut = page.waitForResponse(response => new URL(response.url()).pathname === '/logout');
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  expect((await loggedOut).status()).toBe(204);
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible();
  expect((await request.get('/me', { headers: { Authorization: `Bearer ${access_token}` } })).status()).toBe(401);
});


test('concurrent renewal rotates once and a concurrent logout revokes the session', async ({ request }) => {
  const email = `author-${randomUUID()}@example.com`;
  const password = randomUUID();
  expect((await request.post('/register', {
    data: { email, password, full_name: 'Тестовый автор' },
  })).status()).toBe(201);
  const login = await request.post('/login', { data: { email, password } });
  expect(login.status()).toBe(200);
  const { access_token, refresh_token } = await login.json();
  const results = await Promise.all([
    request.post('/refresh', { data: { refresh_token } }),
    request.post('/refresh', { data: { refresh_token } }),
  ]);
  expect(results.map(response => response.status()).sort()).toEqual([200, 401]);
  const renewed = await (results[0].ok() ? results[0] : results[1]).json();
  const priorHeaders = { Authorization: `Bearer ${access_token}` };
  const [logout, lastRenewal] = await Promise.all([
    request.post('/logout', { headers: priorHeaders }),
    request.post('/refresh', { data: { refresh_token: renewed.refresh_token } }),
  ]);
  expect(logout.status()).toBe(204);
  expect([200, 401]).toContain(lastRenewal.status());
  const lastSession = lastRenewal.ok() ? await lastRenewal.json() : renewed;
  expect((await request.get('/me', {
    headers: { Authorization: `Bearer ${lastSession.access_token}` },
  })).status()).toBe(401);
});


test('mobile start page keeps registration input while viewing instructions', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  const password = page.locator('#password');
  await password.fill('local-test');
  await page.getByRole('button', { name: 'Показать пароль' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Скрыть пароль' }).click();
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('link', { name: 'Зарегистрироваться' }).click();
  await page.locator('#full_name').fill('Тестовый автор');
  await page.getByRole('button', { name: 'Что подготовить' }).click();
  await expect(page.locator('#documents')).toBeInViewport();
  await page.getByText('Если материал на иностранном языке').click();
  await expect(page.getByText(/Дополнительно приложите реферат/)).toBeVisible();
  await page.getByRole('button', { name: /К форме входа/ }).click();
  await expect(page.locator('#full_name')).toHaveValue('Тестовый автор');
  await expect(page.locator('#full_name')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});
