// Isolated Vite origin, VITE_USE_MOCK=false. No API requests leave this test.
import { getToken, USE_MOCK } from '../src/api/client';

export async function testRegistration() {
  const one = selector => document.querySelector(selector);
  if (USE_MOCK || getToken() || !one('a[href="#/register"]')) throw Error('Start on a fresh real-mode login page');
  const original = window.fetch;
  const wait = () => new Promise(resolve => setTimeout(resolve, 35));
  let count = 0;
  function check(ok, label) {
    if (!ok) throw Error(label);
    count++;
  }
  async function fill(id, value) {
    const input = one('#' + id);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait();
  }
  let reply, calls = 0, correct = true;
  const address = 'registration@example.org';
  const name = 'Анна-Мария де Ла Крус';
  const password = ' 123456 ';
  const json = (status, body) => new Response(JSON.stringify(body), { status });
  const profile = { id: 1, full_name: name, email: address, role: 'author' };
  let loginFails = true, profileFails = false, logins = 0, profiles = 0;
  window.fetch = async (path, options) => {
    if (path === '/login') {
      logins++;
      const input = JSON.parse(options.body);
      correct &&= input.email === address && input.password === password && !options.headers.has('Authorization');
      return loginFails ? json(401, {}) : json(200, {
        access_token: 'fixture-access', refresh_token: 'fixture-refresh', token_type: 'bearer',
      });
    }
    if (path === '/logout') {
      correct &&= options.method === 'POST' && options.headers.get('Authorization') === 'Bearer fixture-access';
      return new Response(null, { status: 204 });
    }
    if (path === '/me') {
      profiles++;
      correct &&= options.headers.get('Authorization') === 'Bearer fixture-access';
      return profileFails ? json(503, {}) : json(200, profile);
    }
    if (path.startsWith('/forms?')) return json(200, []);
    calls++;
    const body = JSON.parse(options.body);
    correct &&= path === '/register' && options.method === 'POST' &&
      options.headers.get('Content-Type') === 'application/json' &&
      Object.keys(body).length === 3 && body.full_name === name && body.email === address && body.password === password;
    return reply();
  };
  const submit = async () => { one('form').requestSubmit(); await wait(); };
  try {
    one('a[href="#/register"]').click();
    await wait();
    check(one('#full_name') && !one('.field-error'), 'initial registration');
    one('a[href="#/login"]').click();
    await wait();
    check(!one('#full_name'), 'return to login');
    one('a[href="#/register"]').click();
    await wait();
    await submit();
    check(document.querySelectorAll('.field-error').length === 3 && document.activeElement === one('#full_name'), 'empty');
    await fill('full_name', ' Я ');
    await fill('email', 'bad@@example.org');
    await fill('password', '1234567');
    await submit();
    check(document.querySelectorAll('.field-error').length === 3 && !calls, 'invalid fields');
    await fill('full_name', 'Я'.repeat(256));
    await fill('password', 'а'.repeat(129));
    check(document.querySelectorAll('.field-error').length === 3, 'upper limits');
    await fill('full_name', 'Я'.repeat(255));
    await fill('password', 'а'.repeat(128));
    await fill('email', ' ' + address + ' ');
    check(!one('.field-error'), 'valid upper limits');
    await fill('full_name', '  ' + name + ' ');
    await fill('password', password);
    const toggle = one('button[aria-controls="password"]');
    check(one('#password').type === 'password', 'hidden by default');
    toggle.click(); await wait();
    check(one('#password').type === 'text', 'show');
    toggle.click(); await wait();
    check(one('#password').type === 'password', 'hide');
    reply = () => json(409, { detail: 'duplicate' });
    await submit();
    check(one('#email').ariaInvalid === 'true' && one('#password').value === password, 'duplicate, keep input');
    await fill('email', 'other@example.org');
    check(!one('.field-error'), 'clear duplicate');
    await fill('email', address);
    reply = () => json(422, { detail: [{ loc: ['body', 'password'], input: 'sensitive-test-input' }] });
    await submit();
    check(one('#password').ariaInvalid === 'true' && !document.body.innerText.includes('sensitive-test-input'), '422');
    await fill('password', password + '1');
    await fill('password', password);
    for (const response of [() => Promise.reject(new TypeError()), () => json(500, {}), () => json(201, {}), () => json(200, {})]) {
      reply = response;
      await submit();
      check(one('.error') && one('#full_name') && !one('[role=status]'), 'no false success');
    }
    let finish;
    reply = () => new Promise(resolve => { finish = resolve; });
    await submit();
    await submit();
    check(calls === 7 && correct && one('button[type=submit]').disabled, 'single POST and exact DTO');
    check(logins === 0, 'no login on registration error');
    finish(json(201, profile));
    await wait();
    check(!one('#full_name') && one('[role=status]') && one('#email').value === address &&
      !one('#password').value && !getToken() && logins === 1 && calls === 7 &&
      one('[role=status]').textContent.includes('Аккаунт создан'), 'manual login after automatic login failure');
    loginFails = false;
    for (profileFails of [true, false]) {
      one('a[href="#/register"]').click();
      await wait();
      await fill('full_name', name);
      await fill('email', address);
      await fill('password', password);
      reply = () => json(201, profile);
      await submit();
      if (profileFails) check(!getToken() && one('#email').value === address && !one('#password').value, 'failed profile cleanup');
    }
    check(correct && calls === 9 && logins === 3 && profiles === 2, 'one login per successful registration');
    check(one('.requests-page') && one('.role-author') && getToken() && !location.hash, 'author dashboard');
    one('.logout-button').click();
    await wait();
    check(!getToken() && one('.login-card'), 'logout');
    await fill('email', address);
    await fill('password', password);
    await submit();
    check(one('.role-author') && calls === 9 && logins === 4, 'ordinary login');
    one('.logout-button').click();
    await wait();
    check(correct && !getToken() && one('.login-card'), 'server logout contract');
    return { registration: count };
  } finally {
    window.fetch = original;
  }
}
