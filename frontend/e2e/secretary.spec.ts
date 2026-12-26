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

for (const flow of ['А', 'Б', 'direct', 'repeat']) {
  const route = flow === 'direct' || flow === 'repeat' ? 'А' : flow;
  test(flow === 'repeat' ? 'repeat review keeps the group after a conflict' : `secretary selects a group and chair for route ${flow}`, async ({ page }) => {
    let attempts = 0;
    const minimum = route === 'А' ? 3 : 2;
    let assigned: { expert_ids: number[]; chair_id: number; event_id: number } | undefined;
    let accepted = false;
    let routed = false;
    const candidates = [
      { id: 101, name: 'Анна Председатель', chair: true, substitute: false },
      { id: 102, name: 'Борис Эксперт', chair: false, substitute: false },
      { id: 103, name: 'Вера Эксперт', chair: true, substitute: true },
    ].map((candidate, load) => ({ ...candidate, load }));
    const form = { id: 601, title: 'Материал для экспертной группы', status: 'accepted', status_label: 'Принята',
      field_id: 1, field_name: route === 'А' ? 'Математическая робототехника' : 'Биология',
      type: 'article', language: 'ru', author_name: 'Автор', coauthors: [], files: [], event_id: 12, submission_id: 11 };
    const incoming = { ...form, status: 'submitted', status_label: 'На проверке',
      group_preview: ['direct','repeat'].includes(flow) ? { route, minimum, quorum: 2, candidates } : undefined,
      repeat_group: flow === 'repeat' ? { chair_id: 101, submission_version: 1, issue: null,
        members: candidates.map(c => ({ ...c, chair: c.id === 101 })) } : null,
      version: flow === 'repeat' ? 2 : 1, certificate: { id: 8, version: 1, pdf_file_id: 1, docx_file_id: 2, scan_file_id: 3,
        signed_at: '2026-12-01T10:00:00Z', signed_by_name: 'Автор', all_authors_are_students: false } };
    await page.route('**/*', async handler => {
      const path = new URL(handler.request().url()).pathname;
      const method = handler.request().method();
      let data: any;
      if (path === '/login') data = { access_token: 'secretary-fixture', refresh_token: 'fixture', token_type: 'bearer' };
      else if (path === '/me') data = { id: 21, full_name: 'Секретарь', email: 'secretary@example.test', role: 'IECC_secretary' };
      else if (path === '/secretary/forms') data = [incoming];
      else if (path === '/secretary/forms/601/returns') data = [];
      else if (path === '/secretary/forms/601/start' && method === 'POST') {
        const payload = handler.request().postDataJSON();
        expect(payload).toMatchObject({ event_id: 12, field_id: 1, chair_id: 101, expert_ids: [101,102,103],
          inspection: { certificate_id: 8, submission_id: 11, marks: { word: true, scan: true, title: true,
            format: true, people: true, affiliation: true } } });
        data = { ...form, route, status: 'under_review', status_label: 'На экспертизе',
          assigned_group: candidates.map(c => ({ ...c, chair: c.id === 101, completed: false })) };
      } else if (path === '/secretary/forms/601/accept' && method === 'POST') {
        expect(handler.request().postDataJSON()).toMatchObject({ certificate_id: 8, submission_id: 11,
          marks: { word: true, scan: true, title: true, format: true, people: true, affiliation: true } });
        if (flow === 'repeat') {
          expect(handler.request().postDataJSON()).not.toHaveProperty('expert_ids');
          if (++attempts === 1) return handler.fulfill({ status: 409, json: { detail: 'Проверьте доступность комиссии' } });
          data = { ...form, route, status: 'under_review', status_label: 'На экспертизе',
            assigned_group: candidates.map(c => ({ ...c, chair: c.id === 101, completed: false })) };
        } else {
          accepted = true;
          data = { ...form, active_fields: [{ id: 1, name: form.field_name }] };
        }
      } else if (path === '/secretary/forms/601/route' && method === 'POST') {
        expect(handler.request().postDataJSON()).toEqual({ field_id: 1, event_id: 12 });
        routed = true;
        data = { ...form, event_id: 13, route, active_fields: [{ id: 1, name: form.field_name }], selection: { minimum, quorum: 2, candidates } };
      } else if (path === '/secretary/forms/601/assign' && method === 'POST') {
        assigned = handler.request().postDataJSON(); data = { form_id: 601, assigned_expert_ids: assigned.expert_ids };
      } else if (path === '/secretary/forms/601') data = !accepted ? incoming : { ...form,
        status: assigned ? 'under_review' : 'accepted', status_label: assigned ? 'На экспертизе' : 'Принята',
        assigned_group: assigned ? candidates.map(c => ({ ...c, chair: c.id === assigned?.chair_id, completed: false })) : [],
        route: routed ? route : null, active_fields: [{ id: 1, name: form.field_name }], event_id: routed ? 13 : 12 };
      else return handler.continue();
      await handler.fulfill({ json: data });
    });
    page.on('dialog', dialog => dialog.accept());
    await page.goto('/');
    await page.locator('#email').fill('secretary@example.test');
    await page.locator('#password').fill('fixture');
    await page.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    if (flow === 'direct') {
      await page.getByRole('button', { name: /^На экспертизе/ }).click();
      await expect(page.getByText('По выбранным условиям заявок нет.', { exact: false })).toBeVisible();
      await page.getByRole('button', { name: /^Назначить группу/ }).click();
      await expect(page.locator('.request-row')).toHaveCount(1);
      const active = page.locator('.dashboard-nav [aria-current=page]:visible');
      await expect(active).toContainText('Назначить группу');
      await expect(active).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await page.getByLabel('До раскрытия').selectOption('regular');
      await expect(page.locator('.request-row')).toHaveCount(0);
      await page.getByLabel('До раскрытия').selectOption('missing');
      await page.getByRole('combobox', { name: 'Направление', exact: true }).selectOption({ label: form.field_name });
      await expect(page.locator('.request-row')).toHaveCount(1);
      await page.screenshot({ path: 'test-results/group-queue.png', fullPage: true });
    }
    await page.getByRole('button', { name: /Материал для экспертной группы/ }).click();
    if (flow === 'repeat') {
      await expect(page.getByText('Повторная экспертиза той же комиссией')).toBeVisible();
      await expect(page.getByLabel('Председатель группы', { exact: true })).toHaveCount(0);
      const accept = page.getByRole('button', { name: 'Принять и передать той же комиссии' });
      await expect(accept).toBeDisabled();
      for (const check of (await page.locator('#intake-check input[type=checkbox]').all()).slice(0,6)) await check.check();
      await accept.click();
      await expect(page.getByText('Проверьте доступность комиссии')).toBeVisible();
      await expect(accept).toBeEnabled();
      await accept.click();
      await expect(page.locator('.group-member')).toHaveCount(3);
      expect(attempts).toBe(2);
      return;
    }
    if (flow === 'direct') {
      const start = page.getByRole('button', { name: 'Принять и назначить группу' });
      for (const c of candidates) await page.getByRole('checkbox', { name: new RegExp(c.name) }).check();
      await page.getByLabel('Председатель группы', { exact: true }).selectOption('101');
      await expect(start).toBeDisabled();
      await page.getByRole('button', { name: 'Вернуть автору', exact: true }).click();
      await expect(page.getByLabel(/Причина возврата/)).toBeVisible();
      await expect(start).toBeHidden();
      await page.getByRole('button', { name: 'Экспертная группа', exact: true }).click();
      await expect(page.getByLabel('Председатель группы', { exact: true })).toHaveValue('101');
      for (const width of [1440, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        const name = page.locator('.candidate-name strong').first();
        expect((await name.boundingBox())!.width).toBeGreaterThan(100);
        await page.screenshot({ path: `test-results/direct-${width}.png`, fullPage: true });
      }
      await page.getByRole('button', { name: 'Проверить документы' }).click();
      await expect(page.locator('#intake-check')).toBeFocused();
      for (const check of await page.locator('#intake-check input[type=checkbox]').all()) await check.check();
      await page.getByText('К назначению группы').click();
      await expect(start).toBeEnabled();
      await start.click();
      await expect(page.locator('.group-member')).toHaveCount(3);
      expect(accepted || routed).toBe(false);
      return;
    }
    const accept = page.getByRole('button', { name: 'Принять заявку', exact: true });
    await expect(accept).toBeDisabled();
    for (const check of await page.locator('.intake-layout input[type=checkbox]').all()) await check.check();
    await accept.click();
    await expect(page.getByText('Подтвердите направление, чтобы увидеть')).toBeVisible();
    await page.getByRole('button', { name: 'Подтвердить направление', exact: true }).click();
    const assign = page.getByRole('button', { name: 'Назначить экспертную группу', exact: true });
    await expect(assign).toBeDisabled();
    for (const c of candidates) await page.getByRole('checkbox', { name: new RegExp(c.name) }).check();
    const chair = page.getByLabel('Председатель группы', { exact: true });
    await expect(assign).toBeDisabled();
    await chair.selectOption('101');
    await expect(assign).toBeEnabled();
    await page.getByRole('button', { name: 'Убрать из группы: Анна Председатель', exact: true }).click();
    await expect(chair).toHaveValue('0');
    await expect(assign).toBeDisabled();
    await page.getByRole('checkbox', { name: /Анна Председатель/ }).check();
    await chair.selectOption('101');
    await page.getByRole('button', { name: 'Изменить направление' }).click();
    await expect(assign).toBeHidden();
    await page.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(chair).toHaveValue('101');
    await page.getByLabel('Поиск эксперта', { exact: true }).fill('никого');
    await expect(page.getByText('Эксперты не найдены.')).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Выбранный состав' }).getByText('Борис Эксперт')).toBeVisible();
    await page.getByLabel('Поиск эксперта', { exact: true }).fill('');
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: `test-results/assignment-${route === 'А' ? 'a' : 'b'}-${width}.png`, fullPage: true });
    }
    await assign.click();
    await expect(page.getByText('Комиссия назначена', { exact: true })).toBeVisible();
    await expect(page.locator('.group-member')).toHaveCount(3);
    await expect(page.locator('.group-member').filter({ hasText: 'Анна' })).toContainText('Председатель');
    expect(assigned).toEqual({ expert_ids: [102, 103, 101], chair_id: 101, event_id: 13 });
  });
}

test('secretary exports an approved edition and records delivery and archival', async ({ page }) => {
  const recorded_at = '2026-03-04T10:00:00Z';
  const history: { action: string; created_at: string }[] = [];
  const form = { id: 8, author_name: 'Тестовый автор', title: 'Пробный материал', status: 'approved',
    files: [], coauthors: [], history, submission_id: 10 };
  const edition = { number: 'ЭЗ-008', version: 3, registered_on: '2026-03-04',
    document: { title: form.title, content: 'Текст', result: 'Публикация запрещена', chair: 7, quorum: 1,
      members: [{ user_id: 7, author: 'Эксперт', version: 1, wording: { В: 'Запрет' } }] },
    marks: ['agree', 'approve'].map(action => ({ action, actor_id: 7, actor_name: 'Эксперт', recorded_at })) };
  await page.route('**/*', async route => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown;
    if (path === '/login') json = { access_token: 'fixture', refresh_token: 'fixture', token_type: 'bearer' };
    else if (path === '/me') json = { id: 10, full_name: 'Секретарь', email: 's@example.test', role: 'IECC_secretary' };
    else if (path === '/secretary/forms') json = [form];
    else if (path === '/secretary/forms/8') json = { ...form, edition };
    else if (path === '/secretary/forms/8/returns') json = [];
    else if (path === '/secretary/registry') json = [{ form_id: 8, title: form.title, author: form.author_name,
      chair: 'Эксперт', signatures: ['Эксперт'], approved_at: recorded_at, ...edition, result: edition.document.result }];
    else if (path === '/secretary/forms/8/registry') {
      const { action, version } = route.request().postDataJSON();
      expect(version).toBe(3);
      history.push({ action: 'conclusion_' + action, created_at: recorded_at });
      if (action === 'archive') form.status = 'archived';
      json = { action, status: form.status };
    } else return route.continue();
    await route.fulfill({ json });
  });
  page.on('dialog', dialog => dialog.accept());
  await page.goto('/');
  await page.locator('#email').fill('s@example.test');
  await page.locator('#password').fill('fixture');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.getByRole('button', { name: /Реестр ЭЗ и архив/ }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Экспорт CSV · 1/ }).click();
  expect((await download).suggestedFilename()).toBe('conclusions.csv');
  await page.getByRole('button', { name: /ЭЗ №ЭЗ-008/ }).click();
  await page.getByRole('button', { name: 'Подтвердить личную выдачу' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Оригинал выдан лично' })).toBeVisible();
  await page.getByRole('button', { name: 'Передать в архив' }).click();
  await expect(page.getByRole('button', { name: 'Передать в архив' })).toHaveCount(0);
  expect(history.map(item => item.action)).toEqual(['conclusion_manual', 'conclusion_archive']);
});
