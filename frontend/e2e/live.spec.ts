import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('registration, denied login, author login and persistent draft through Nginx', async ({ request, page }) => {
  const email = `author-${randomUUID()}@example.com`;
  const password = randomUUID();
  const registration = await request.post('/register', { data: { email, password, full_name: 'Тестовый автор' } });
  expect(registration.status()).toBe(201);
  expect(await registration.json()).toMatchObject({ email, role: 'author' });

  await page.goto('/');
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
  await page.reload();
  await page.getByRole('button', { name: new RegExp(title) }).click();
  await expect(page.getByRole('heading', { name: new RegExp(title) })).toBeVisible();
});
