// Run on a fresh Vite origin. Real mode exercises the HTTP adapter with intercepted responses.
import { getToken, USE_MOCK } from '../src/api/client';
import { formsApi } from '../src/api/forms';
import { MOCK_FIELDS } from '../src/api/mock';

export async function testWizardFields() {
  if (getToken() || !document.querySelector('.login-card') || (await indexedDB.databases()).length)
    throw Error('Start on an isolated login page');
  const one = selector => document.querySelector(selector);
  const pause = () => new Promise(resolve => setTimeout(resolve, 35));
  const visible = text => document.body.innerText.includes(text);
  async function until(fn, label) {
    for (let i = 0; i < 150; i++) {
      await pause();
      const value = fn();
      if (value) return value;
    }
    throw Error('Timeout: ' + label);
  }
  async function click(text) {
    const button = await until(() => [...document.querySelectorAll('button:enabled')]
      .find(b => b.textContent.includes(text)), text);
    button.click();
    await pause();
  }
  async function fill(selector, value) {
    const el = await until(() => one(selector + ':enabled'), selector);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    await pause();
    if (el.value !== value) throw Error('Value lost: ' + selector);
  }

  const originalFetch = window.fetch;
  const originalList = formsApi.listFields;
  const fields = [...MOCK_FIELDS];
  const select = 'select[name=field]';
  const titleInput = 'input[placeholder="Название материала"]';
  const title = 'Проверка справочника направлений';
  let release, mode = 'loading', draft;
  const pending = new Promise(resolve => { release = resolve; });
  const writes = [];
  const unexpected = [];
  async function directions() {
    if (mode === 'loading') await pending;
    if (mode === 'error') throw Error('Directory unavailable');
    const items = fields.slice(0, mode);
    if (!USE_MOCK) return items;
    MOCK_FIELDS.splice(0, MOCK_FIELDS.length, ...items);
    return originalList();
  }
  if (USE_MOCK) formsApi.listFields = directions;
  else window.fetch = async (path, init) => {
    if (path === '/login') return Response.json({ access_token: 'fixture', refresh_token: 'fixture', token_type: 'bearer' });
    if (path === '/me') return Response.json({ id: 1, full_name: 'Тестовый Автор', email: 'author@example.com', role: 'author' });
    if (path === '/fields') {
      try { return Response.json(await directions()); }
      catch { return Response.json({ detail: 'Unavailable' }, { status: 503 }); }
    }
    if (path === '/forms?skip=0&limit=100') return Response.json(draft ? [draft] : []);
    if (path === '/forms/55/certificate') return Response.json([]);
    if (path === '/forms/55' && (!init.method || init.method === 'GET')) return Response.json(draft);
    if ((path === '/forms' && init.method === 'POST') || (path === '/forms/55' && init.method === 'PATCH')) {
      const body = JSON.parse(init.body);
      writes.push(body);
      const now = new Date().toISOString();
      draft = { id: 55, author_id: 1, status: 'draft', files: [], created_at: now, updated_at: now, ...draft, ...body };
      draft.field_name = draft.field;
      draft.field_id = fields.find(f => f.name === draft.field)?.id ?? null;
      return Response.json(draft, { status: init.method === 'POST' ? 201 : 200 });
    }
    unexpected.push(path);
    throw Error('Unexpected request');
  };
  function placeholder() {
    const el = one(select);
    if (el.value !== '' || el.options.length !== 1 || el.options[0].text !== 'Выберите')
      throw Error('Expected only the empty placeholder');
  }
  try {
    if (USE_MOCK) {
      await click('выбрать аккаунт');
      await click('author@example.com');
    } else {
      await fill('#email', 'author@example.com');
      await fill('#password', 'fixture-password');
      one('form').requestSubmit();
    }
    for (const count of [2, 1, 0, 'error']) {
      mode = count;
      await click('Новая заявка');
      if (count === 'error') {
        await until(() => visible('Не удалось загрузить направления'), 'initial failure');
        placeholder();
      } else {
        await until(() => one(select)?.matches(':enabled') && one(select).options.length === count + 1,
          'initial directions: ' + count);
        if (!count) placeholder();
      }
      if (one(select).value || !one(titleInput + ':enabled')) throw Error('Wrong initial form state');
      await click('Назад к заявкам');
    }
    mode = 'loading';
    await click('Новая заявка');
    await until(() => visible('Загрузка направлений') && one(select)?.disabled, 'loading');
    await fill(titleInput, title);
    mode = 0;
    release();
    await until(() => visible('Доступных направлений пока нет'), 'empty');
    placeholder();
    if (one(titleInput).value !== title || one(select).disabled || visible('Не удалось загрузить направления'))
      throw Error('Empty list incorrectly treated as failure');
    await fill('.wizard-page select', 'article');
    await fill('input[inputmode=decimal]', '1.5');
    await fill('input[placeholder^="Журнал"]', 'Учебный журнал');
    await fill('[data-date]', '15.04.2032');
    await fill('input[type=email]', 'test@sirius.ru');
    await click('Далее');
    await until(() => one(select)?.getAttribute('aria-invalid') === 'true', 'required direction');
    if (writes.length || (await formsApi.listMyForms()).some(f => f.title === title))
      throw Error('Invalid progression created a form');
    await click('Сохранить черновик');
    await until(() => visible('Изменения в заявке №'), 'save empty');
    const saved = (await formsApi.listMyForms()).find(f => f.title === title);
    if (!saved || saved.field_id != null || saved.status !== 'draft' || (!USE_MOCK && writes[0].field !== null))
      throw Error('Draft should have no direction');
    mode = 'error';
    await click('Обновить направления');
    await until(() => visible('Не удалось загрузить направления'), 'directory failure');
    placeholder();
    await fill(titleInput, title + ' 2');
    mode = 1;
    await click('Повторить загрузку');
    await until(() => one(select)?.options.length === 2, 'one field');
    if (one(select).value || one(titleInput).value !== title + ' 2') throw Error('Retry changed the form');
    await click('Далее');
    if (!visible('Выберите направление')) throw Error('Single field silently selected');
    await fill(select, fields[0].name);
    await click('Далее');
    await until(() => visible('Комплект документов'), 'valid direction');
    await click('Назад к заявкам');
    mode = 0;
    await click(title + ' 2');
    await click('Продолжить черновик');
    await until(() => visible('В черновике сохранено направление'), 'edit with retired field');
    await until(() => visible('Доступных направлений пока нет'), 'retired field unavailable');
    placeholder();
    await click('Далее');
    await until(() => visible('Выберите действующее направление'), 'retired field cannot be submitted');
    await fill(titleInput, title + ' 3');
    await click('Сохранить черновик');
    await until(() => visible('Изменения в заявке №'), 'edit without directory');
    const edited = await formsApi.getForm(saved.id);
    if (edited.field_name !== fields[0].name || edited.title !== title + ' 3' ||
        (!USE_MOCK && (writes.length !== 3 || 'field' in writes[2])))
      throw Error('Saved direction overwritten');
    mode = 2;
    await click('Обновить направления');
    await until(() => one(select)?.options.length === 3 && one(select).value === fields[0].name, 'restore selection');
    await fill(select, fields[1].name);
    await click('Сохранить черновик');
    await until(() => visible('Изменения в заявке №'), 'save new direction');
    if ((await formsApi.getForm(saved.id)).field_name !== fields[1].name || unexpected.length)
      throw Error('Edit failed or unexpected requests: ' + unexpected.join(', '));
    return 'PASS initial opening, loading, empty, validation, draft, error, retry, single, edit, multiple';
  } finally {
    release();
    formsApi.listFields = originalList;
    if (USE_MOCK) MOCK_FIELDS.splice(0, MOCK_FIELDS.length, ...fields);
    window.fetch = originalFetch;
  }
}
