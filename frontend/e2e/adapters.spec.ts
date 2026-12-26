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

test('expert confirms each current PDF version and specifies missing information for Ж', async ({ page }) => {
  let versions: Record<number, number> = { 41: 1 };
  let submitted: Record<string, unknown> | undefined;
  const form = { id: 8, title: 'Проверка двух материалов', status: 'under_review', coauthors: [],
    files: [41, 42].map(id => ({ id, type: 'material', name: 'Документ-' + id + '.pdf' })) };
  await page.route('**/*', async route => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown;
    if (path === '/login') json = { access_token: 'fixture', refresh_token: 'fixture', token_type: 'bearer' };
    else if (path === '/me') json = { id: 7, full_name: 'Эксперт', email: 'expert@example.test', role: 'expert' };
    else if (path === '/expert/assignments') json = submitted ? [] : [{ assignment_id: 3, form_id: 8, title: form.title }];
    else if (path === '/expert/conclusions') json = [];
    else if (path === '/expert/assignments/3') json = { assignment_id: 3, form, document_versions: versions };
    else if (path === '/expert/review-options') json = [{ id: 9, code: 'Ж', label: 'Недостаточно сведений' }];
    else if (path === '/expert/assignments/3/review') {
      submitted = route.request().postDataJSON();
      json = { id: 2, assignment_id: 3, status: 'submitted', updated_at: '2026-01-01T10:00:00Z' };
    } else return route.continue();
    await route.fulfill({ json });
  });
  await page.goto('/');
  await page.locator('#email').fill('expert@example.test');
  await page.locator('#password').fill('fixture');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.getByRole('button', { name: /Проверка двух материалов/ }).click();
  const confirm = page.getByLabel(/Я проверил разметку/);
  const submit = page.getByRole('button', { name: 'Отправить мнение' });
  await expect(confirm).toBeDisabled();
  await page.getByLabel(/Ж · Недостаточно/).check();
  await page.getByLabel('Обоснование').fill('Не приложена методика');
  await page.getByLabel('Итоговое решение').selectOption('Ж');
  versions = { 41: 1, 42: 2 };
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await confirm.check();
  await expect(submit).toBeDisabled();
  await page.getByLabel('Каких сведений не хватает?').fill('Описание методики');
  await expect(submit).toBeEnabled();
  versions = { 41: 2, 42: 2 };
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(confirm).not.toBeChecked();
  await expect(submit).toBeDisabled();
  await confirm.check();
  page.once('dialog', dialog => dialog.accept());
  await submit.click();
  await expect(page.getByText(/Мнение отправлено/)).toBeVisible();
  expect(submitted).toMatchObject({ decision: 'Ж', missing: 'Описание методики', document_versions: versions,
    document_confirmed: true, confirmed: true, submit: true });
});

test('expert can preview the external response in the current review round', async ({ page }) => {
  const form = { id: 8, title: 'Повторная экспертиза', status: 'under_review', coauthors: [], files: [], version: 2,
    external_review: [{ stage: 'result', note: 'Ответ получен', recipient: 'ЦИСПТ', reference: 'СЗ-9',
      created_at: '2026-12-26T09:00:00Z', file_id: 75, submission_version: 2 }] };
  let read = false;
  await page.route('**/*', async route => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown;
    if (path === '/login') json = { access_token: 'fixture', refresh_token: 'fixture', token_type: 'bearer' };
    else if (path === '/me') json = { id: 7, full_name: 'Эксперт', email: 'expert@example.test', role: 'expert' };
    else if (path === '/expert/assignments') json = [{ assignment_id: 3, form_id: 8, title: form.title,
      author_name: 'Автор', review_status: 'submitted', is_chair: false, submission_version: 2 }];
    else if (path === '/expert/conclusions') json = [];
    else if (path === '/expert/assignments/3') json = { assignment_id: 3, form, document_versions: {} };
    else if (path === '/forms/8/external-result') {
      read = true;
      await route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF' });
      return;
    } else return route.continue();
    await route.fulfill({ json });
  });
  await page.goto('/');
  await page.locator('#email').fill('expert@example.test');
  await page.locator('#password').fill('fixture');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.getByRole('button', { name: /Повторная экспертиза/ }).click();
  await expect(page.getByRole('heading', { name: 'Внешнее заключение · подача v2' })).toBeVisible();
  await expect(page.getByTitle('Внешний ответ v2.pdf')).toBeVisible();
  expect(read).toBe(true);
});
