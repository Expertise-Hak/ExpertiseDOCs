export async function testAdminWorkspace() {
  const original = window.fetch;
  const confirm = window.confirm;
  let calls = [];
  let people = [
    { id: 7, full_name: 'Тест Администратор', email: 'admin@example.test', role: 'admin', status: 'active', last_login: null },
    { id: 8, full_name: 'Тестовый Эксперт', email: 'expert@example.test', role: 'expert', status: 'active', last_login: '2026-12-25T12:00:00Z' },
  ];
  window.confirm = () => true;
  window.fetch = async (path, init = {}) => {
    path = String(path);
    const method = init.method || 'GET';
    calls.push(`${method} ${path}`);
    if (path === '/login') return Response.json({ access_token: 'admin-fixture', refresh_token: 'fixture', token_type: 'bearer' });
    if (init.headers?.get('Authorization') !== 'Bearer admin-fixture') throw Error('missing admin token for ' + path);
    if (path === '/me') return Response.json({ id: 7, full_name: 'Тест Администратор', email: 'admin@example.test', role: 'admin' });
    if (path === '/admin/users' && method === 'GET') return Response.json(people);
    if (path === '/admin/chairs') return Response.json([{ id: 8, full_name: 'Тестовый Эксперт', subdivision: 'Тестовая комиссия', enabled: false, revision: 0 }]);
    if (path === '/admin/fields') return Response.json([{ id: 1, name: 'Математическая робототехника', is_active: true }]);
    if (path === '/admin/users/8/role' && method === 'PATCH') {
      const body = JSON.parse(init.body);
      people = people.map(p => p.id === 8 ? { ...p, role: body.role_name } : p);
      return Response.json({ id: 8, full_name: people[1].full_name, email: people[1].email, role: body.role_name });
    }
    if (path === '/admin/users/8/status' && method === 'PATCH') {
      const body = JSON.parse(init.body);
      people = people.map(p => p.id === 8 ? { ...p, status: body.status } : p);
      return Response.json({ id: 8, full_name: people[1].full_name, email: people[1].email, role: people[1].role });
    }
    throw Error('unexpected admin request ' + method + ' ' + path);
  };
  const one = selector => document.querySelector(selector);
  const text = () => document.body.innerText;
  function fill(element, value) {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set;
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }
  async function until(check, label) {
    for (let i = 0; i < 100; i++) {
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw Error('timeout ' + label);
  }
  try {
    await until(() => one('#email') && one('#password'), 'login');
    fill(one('#email'), 'admin@example.test');
    fill(one('#password'), 'fixture');
    one('form').requestSubmit();
    await until(() => text().includes('Тестовый Эксперт') && text().includes('Реестр пользователей'), 'users');
    if (!text().includes('admin@example.test') || !text().includes('Не входил')) throw Error('roster details');
    [...document.querySelectorAll('.account-card')].find(card => card.innerText.includes('expert@example.test')).querySelector('summary').click();
    const roleSelect = [...document.querySelectorAll('.account-card select')].find(s => s.closest('.account-card').innerText.includes('expert@example.test'));
    if (!roleSelect) throw Error('role selector missing');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(roleSelect, 'IECC_secretary');
    roleSelect.dispatchEvent(new Event('change', { bubbles: true }));
    let expertCard = [...document.querySelectorAll('.account-card')].find(card => card.innerText.includes('expert@example.test'));
    [...expertCard.querySelectorAll('button')].find(b => b.textContent.includes('Сохранить роль')).click();
    await until(() => people[1].role === 'IECC_secretary' &&
      calls.filter(call => call === 'GET /admin/users').length > 1 &&
      [...document.querySelectorAll('.account-card')].some(card => card.innerText.includes('expert@example.test') && card.innerText.includes('Секретарь КВЭК')),
      'role change');
    expertCard = [...document.querySelectorAll('.account-card')].find(card => card.innerText.includes('expert@example.test'));
    expertCard.querySelector('summary').click();
    const check = [...document.querySelectorAll('.account-card input[type=checkbox]')].find(i => i.closest('.account-card').innerText.includes('expert@example.test'));
    check.click();
    [...expertCard.querySelectorAll('button')].find(b => b.textContent.includes('Заблокировать доступ')).click();
    await until(() => people[1].status === 'blocked' && text().includes('Заблокирован'), 'status change');
    const nav = label => [...document.querySelectorAll('.dashboard-nav .nav-button')].find(b => b.textContent.trim() === label);
    nav('Направления').click();
    await until(() => text().includes('Справочник направлений') && text().includes('Математическая робототехника'), 'fields');
    nav('Председатели').click();
    await until(() => text().includes('Доступные эксперты') && text().includes('Тестовый Эксперт'), 'chairs');
    nav('Пользователи').click();
    await until(() => text().includes('Реестр пользователей'), 'return to users');
    if (!calls.includes('PATCH /admin/users/8/role') || !calls.includes('PATCH /admin/users/8/status')) throw Error('missing access requests');
    return { assertions: 14, calls };
  } finally {
    window.fetch = original;
    window.confirm = confirm;
  }
}
