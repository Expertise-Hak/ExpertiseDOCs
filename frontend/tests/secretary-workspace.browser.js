export async function testSecretaryWorkspace() {
  const original = window.fetch;
  const people = [
    { id: 501, title: 'Материал к проверке комплекта', status: 'submitted', status_label: 'На проверке',
      author_name: 'Тестовый Автор', first_disclosure_date: '2027-04-01', publication_place: 'Сириус', field_name: 'Биология',
      type: 'article', language: 'ru', coauthors: [], files: [], revision: 11 },
    { id: 502, title: 'Повторный аналитический материал', status: 'awaiting_approvement', status_label: 'Мнения собраны',
      author_name: 'Второй Автор', first_disclosure_date: '2027-05-01', publication_place: 'Сириус', field_name: 'Физика',
      type: 'article', language: 'ru', coauthors: [], files: [], revision: 12, original_id: 499, changes: 'Новый эксперимент',
      edition: { form_id: 502, version: 1, number: 'ЭЗ-502', registered_on: '2026-12-25',
        document: { title: 'Заключение', content: 'Проверочный текст', result: 'Публикация возможна', chair: 0, quorum: 2, members: [] }, marks: [] } },
  ];
  let calls = [];
  window.fetch = async (path, init = {}) => {
    path = String(path); calls.push(path);
    if (path === '/login') return Response.json({ access_token: 'secretary-fixture', refresh_token: 'fixture', token_type: 'bearer' });
    if (init.headers?.get('Authorization') !== 'Bearer secretary-fixture') throw Error('missing secretary token: ' + path);
    if (path === '/me') return Response.json({ id: 21, full_name: 'Тест Секретарь', email: 'secretary@example.test', role: 'IECC_secretary' });
    if (path === '/secretary/forms') return Response.json(people);
    if (path === '/secretary/forms/501') return Response.json({ ...people[0], submission_id: 11, inspections: [] });
    if (path === '/secretary/forms/501/returns') return Response.json([]);
    if (path === '/secretary/forms/502') return Response.json(people[1]);
    if (path === '/secretary/forms/502/returns') return Response.json([]);
    if (path.startsWith('/files/')) return new Response(new Blob(['synthetic']));
    throw Error('unexpected secretary API: ' + (init.method || 'GET') + ' ' + path);
  };
  const text = () => document.body.innerText;
  const buttons = () => [...document.querySelectorAll('button')];
  const one = selector => document.querySelector(selector);
  function fill(element, value) {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }
  async function until(check, label) {
    for (let i = 0; i < 100; i++) {
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw Error('timeout ' + label);
  }
  try {
    await until(() => one('#email') && one('#password'), 'login screen');
    fill(one('#email'), 'secretary@example.test');
    fill(one('#password'), 'fixture');
    one('form').requestSubmit();
    await until(() => text().includes('Очередь экспертизы') && text().includes('Материал к проверке комплекта'), 'queue');
    const search = one('input[aria-label="Поиск заявок"]');
    fill(search, 'не найдено');
    await until(() => text().includes('По выбранным условиям заявок нет'), 'empty filtered queue');
    fill(search, '501');
    await until(() => one('.request-row') && text().includes('Материал к проверке комплекта'), 'search result');
    one('.request-row').click();
    await until(() => text().includes('Следующий шаг') && text().includes('Проверьте комплект'), 'intake detail');
    const detail = document.querySelector('.secretary-next-step');
    if (!detail || !text().includes('Материал к проверке комплекта')) throw Error('detail summary');
    buttons().find(b => b.textContent.includes('К реестру'))?.click();
    await until(() => text().includes('Очередь экспертизы'), 'back to queue');
    fill(one('input[aria-label="Поиск заявок"]'), '502');
    await until(() => one('.request-row') && text().includes('Повторный аналитический материал'), 'edition result');
    one('.request-row').click();
    await until(() => text().includes('Мнения собраны') && text().includes('ЭЗ №ЭЗ-502'), 'edition detail');
    if (!text().includes('Повторная экспертиза по заявке №499') || calls.filter(x => x === '/secretary/forms').length < 2)
      throw Error('repeat expertise details missing');
    return { completed: true, calls: calls.length };
  } finally { window.fetch = original; }
}
