// Real adapters with synthetic HTTP responses only, on a fresh isolated Vite origin.
import { getToken, USE_MOCK } from '../src/api/client';

export async function testRolesReal() {
  if (USE_MOCK || getToken()) throw Error('Start signed out in Real mode');
  const original = window.fetch;
  const ask = window.confirm;
  const one = selector => document.querySelector(selector);
  const contains = text => document.body.innerText.includes(text);
  const button = text => [...document.querySelectorAll('button')].find(e => e.textContent.trim() === text);
  async function until(fn, label) {
    for (let i=0; i<100; i++) {
      await new Promise(resolve => setTimeout(resolve, 35));
      if (fn()) return;
    }
    throw Error('Timeout: ' + label);
  }
  function fill(selector, value) {
    const el = one(selector);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
    el.dispatchEvent(new Event('input',{bubbles:true}));
  }
  let showEdition = false;
  const edition = { form_id: 9, viewer: 1, number: 'ЭЗ-009', version: 2, registered_on: '2026-01-01',
    document: { title: 'Пробный материал', content: 'Текст', result: 'Публикация запрещена', chair: 1,
      quorum: 2, members: [1,2,3].map(user_id => ({ user_id, author: 'Эксперт ' + user_id,
        version: 1, decision: 'В', at: '2026-01-01', wording: { В: 'Запрет' }, reason: 'Обоснование' })) },
    marks: [2,3].map(actor_id => ({actor_id,actor_name:'Эксперт '+actor_id,action:'agree',recorded_at:'2026-01-01'})) };
  let role, submitted = false, returned = false, writes = 0, denied = 0;
  let availability = {availability:'ready',accepts_urgent:false,reserve_only:false,
    directions:['Физика'],can_be_assigned:true};
  const png = await new Promise(resolve => document.createElement('canvas').toBlob(resolve, 'image/png'));
  const documentName = 'Приложение с кириллицей.png';
  const attachment = {id:24, name:documentName, size:png.size, type:'research', checksum:'fixture'};
  const form = { id: 8, event_id: 17, type: 'theses', status: 'submitted', title: 'Пробный материал', coauthors: [], files: [attachment],
    language: 'ru', print_sheets: '2', author_name: 'Тестовый Автор', field_name: 'Физика' };
  const opinions = [1, 2].map(id => ({assignment_id:id, version:1, recorded_at:'2026-01-01',
    opinion:{author:`Эксперт ${id}`,decision:'А',reason:'Замечание',wording:{А:'Критерий'}},
    documents:[{id:`review-${id}`,filename:`Замечания ${id}.pdf`}]}));
  window.confirm = () => true;
  const saved = [];
  function interceptDownload(e) {
    if (e.target instanceof HTMLAnchorElement && e.target.download) {
      e.preventDefault();
      saved.push(e.target.download);
    }
  }
  document.addEventListener('click', interceptDownload);
  async function checkDocument() {
    const prior = saved.length;
    await until(()=>contains(documentName),'document name');
    const open = role === 'expert' ? [...document.querySelectorAll('button')].find(b=>b.textContent.includes(documentName))
      : button('Просмотреть');
    open.click();
    await until(()=>one('img.expert-scan')?.naturalWidth > 0,'image preview');
    button('Скачать').click();
    await until(()=>saved.length === prior+1 && saved[prior] === documentName,'download');
    button('Закрыть просмотр').click();
  }
  window.fetch = async (path, init) => {
    if (path === '/login') return Response.json({access_token:'access-'+role,refresh_token:'fixture',token_type:'bearer'});
    if (init.headers.get('Authorization') !== 'Bearer access-'+role) throw Error('Unexpected authorization');
    if (path === '/logout' && init.method === 'POST') return new Response(null, { status: 204 });
    if (path === '/me') return Response.json({id:1,full_name:'Тест',email:'qa@example.org',role});
    if ((path === '/files/24' && role === 'IECC_secretary') ||
        (path === '/files/24?preview=true' && role === 'expert')) return new Response(png);
    if (role === 'admin' && ['/admin/users','/admin/fields'].includes(path)) return Response.json([]);
    if (role === 'admin' && path === '/admin/chairs')
      return Response.json([{id:8,full_name:'Тестовый эксперт',subdivision:'Отдел',revision:0,enabled:false}]);
    if (role === 'IECC_secretary') {
      if (path === '/secretary/forms') return Response.json([form, {...form,id:9,status:'awaiting_approvement'}]);
      if (path.endsWith('/returns')) return Response.json([]);
      if (path.endsWith('/8')) return Response.json(form);
      if (path.endsWith('/9')) return Response.json({...form,id:9,status:'awaiting_approvement',opinions});
      if (path === '/secretary/forms/9/review-documents/review-2')
        return new Response('%PDF-test', {headers:{'Content-Type':'application/pdf'}});
      if (path.endsWith('/return') && JSON.parse(init.body).reason === 'Исправьте материал') {
        if (JSON.parse(init.body).event_id !== 17 || JSON.parse(init.body).share_documents !== false)
          throw Error('Return must target the displayed revision without disclosing internal documents');
        returned = true;
        return Response.json({...form,status:'rejected'});
      }
      if (path.endsWith('/conclusion')) return Response.json({id:1,form_id:9,version:2,status:'draft'});
    }
    if (role === 'expert') {
      if (path === '/expert/me/availability') {
        if (init.method === 'PUT') availability = {...availability,...JSON.parse(init.body)};
        return Response.json(availability);
      }
      if (path === '/expert/conclusions') return Response.json(showEdition ? [edition] : []);
      if (path === '/expert/conclusions/9') {
        const {action,version} = JSON.parse(init.body);
        if (version !== 2 || action !== (edition.marks.length === 2 ? 'agree' : 'approve')) throw Error('mark order');
        edition.marks.push({actor_id:1,actor_name:'Эксперт 1',action,recorded_at:'2026-01-01'});
        if (action === 'approve') showEdition = false;
        return Response.json(edition);
      }
      if (path === '/expert/assignments') return Response.json(submitted ? [] : [
        {assignment_id:4, form_id:8, title:form.title, author_name:form.author_name, is_chair:true},
        {assignment_id:5, form_id:10, title:'Второй материал', author_name:'Другой автор'}
      ]);
      if (path.endsWith('/4')) return Response.json({assignment_id:4,
        review_draft:writes ? {option_ids:[88],reason:'Сохранённый текст',updated_at:'2026-01-01T10:00:00Z'} : null, form:{...form,status:'under_review'}});
      if (path.endsWith('/review-options')) return Response.json([{id:88,code:'А',label:'Серверный критерий'}]);
      if (path.endsWith('/review') && JSON.parse(init.body).option_ids[0] === 88) {
        const body = JSON.parse(init.body);
        if (body.reason !== 'Сохранённый текст' || body.confirmed !== body.submit || body.document_confirmed !== body.submit || body.wording.А !== 'Серверный критерий' || (body.submit && body.decision !== 'А') ||
          body.expected_updated_at !== (writes ? '2026-01-01T10:00:00Z' : null)) throw Error('draft revision');
        writes++;
        submitted = JSON.parse(init.body).submit;
        return Response.json({id:1,assignment_id:4,updated_at:'2026-01-01T10:00:00Z',status:submitted?'submitted':'draft'});
      }
    }
    denied++;
    return Response.json({detail:'Отказ'}, {status:403});
  };
  async function login(as) {
    await until(()=>one('.login-card'),'login');
    role = as;
    fill('#email','qa@example.org');
    fill('#password','test-input');
    one('form').requestSubmit();
  }
  try {
    await login('IECC_secretary');
    await until(()=>one('.request-row'),'registry');
    fill('input[type=search]','нет такого названия');
    await until(()=>!one('.request-row'),'filter');
    fill('input[type=search]','8');
    await until(()=>one('.request-row'),'search');
    one('.request-row').click();
    await until(()=>one('textarea'),'return');
    await checkDocument();
    if (button('Принять заявку')) throw Error('acceptance without inspection');
    fill('textarea','Исправьте материал');
    await until(()=>!button('Вернуть на доработку').disabled,'reason');
    button('Вернуть на доработку').click();
    await until(()=>returned && contains('возвращена автору'),'returned');
    fill('input[type=search]','9');
    await until(()=>one('.request-row'),'draft card');
    one('.request-row').click();
    await until(()=>button('Создать черновик'),'draft action');
    const expertOpinion = [...document.querySelectorAll('details')]
      .find(detail => detail.querySelector('summary')?.textContent.includes('Эксперт 2'));
    expertOpinion.querySelector('summary').click();
    await until(()=>[...expertOpinion.querySelectorAll('button')].some(item=>item.textContent==='Скачать PDF'),'signed PDF');
    [...expertOpinion.querySelectorAll('button')].find(item=>item.textContent==='Скачать PDF').click();
    await until(()=>saved.includes('Замечания 2.pdf'),'independent signed PDF download');
    fill('textarea','Текст');
    await until(()=>!button('Создать черновик').disabled,'content');
    button('Создать черновик').click();
    await until(()=>contains('Сохранён черновик версии 2'),'draft confirmation');
    one('.logout-button').click();
    await login('expert');
    await until(()=>one('.request-row'),'assignment');
    if (!contains('Председатель КВЭК') || !contains('Второй материал')) throw Error('assignment summary');
    await until(()=>button('Сохранить доступность'),'availability settings');
    [...document.querySelectorAll('label')].find(label => label.textContent.includes('Готов принять срочные заявки')).click();
    button('Сохранить доступность').click();
    await until(()=>contains('Доступность сохранена.') && availability.accepts_urgent,'saved availability');
    fill('input[type=search]', 'тестовый автор');
    await until(()=>!contains('Второй материал') && one('.request-row'),'assignment search');
    one('.request-row').click();
    await until(()=>contains('Серверный критерий'),'options');
    await checkDocument();
    if (!button('Отправить мнение').disabled || one('#chair-title')) throw Error('unexpected expert action');
    one('.sec-check input').click();
    fill('textarea','Сохранённый текст');
    await until(()=>!button('Сохранить черновик').disabled,'draft enabled');
    window.confirm = () => false;
    button('← К назначениям').click();
    await until(()=>one('textarea')?.value === 'Сохранённый текст','cancel discard');
    window.confirm = () => true;
    button('Сохранить черновик').click();
    await until(()=>contains('Черновик сохранён'),'draft saved');
    button('← К назначениям').click();
    await until(()=>one('.request-row'),'assignment list');
    one('.request-row').click();
    await until(()=>one('.sec-check input')?.checked && one('textarea')?.value === 'Сохранённый текст','restored opinion');
    if (!button('Отправить мнение').disabled) throw Error('missing decision');
    const decision = one('.request-card select');
    decision.value = 'А';
    decision.dispatchEvent(new Event('change', {bubbles:true}));
    if (!button('Отправить мнение').disabled) throw Error('missing document confirmation');
    [...document.querySelectorAll('label.sec-check')].find(label =>
      label.textContent.includes('Я проверил разметку')).querySelector('input').click();
    await until(()=>!button('Отправить мнение').disabled && contains('Решение — Возможна открытая публикация'),'preview');
    button('Отправить мнение').click();
    await until(()=>contains('Мнение отправлено') && contains('Нет действующих назначений'),'completed');
    if (writes !== 2) throw Error('duplicate writes');
    showEdition = true;
    button('Обновить').click();
    await until(()=>button('Подтвердить ЭЗ') && contains('Публикация запрещена'),'edition loaded');
    if (!contains('Кворум достигнут') || !contains('для кворума нужно 2')) throw Error('quorum');
    if (button('Утвердить ЭЗ как председатель')) throw Error('premature approval');
    button('Подтвердить ЭЗ').click();
    await until(()=>button('Утвердить ЭЗ как председатель'),'chair approval');
    button('Утвердить ЭЗ как председатель').click();
    await until(()=>!showEdition && contains('Нет действующих назначений'),'confirmed edition');
    one('.logout-button').click();
    await login('admin');
    await until(()=>button('Председатели'),'admin navigation');
    button('Председатели').click();
    await until(()=>contains('Тестовый эксперт') && button('Выдать полномочия') &&
      !button('Выдать полномочия').disabled,'admin chair controls');
    if (!one('table[aria-label="Полномочия председателя"]') || one('table[aria-label="Параметры маршрутов"]') || denied) throw Error('Unexpected fallback or endpoint');
    one('.logout-button').click();
    await until(()=>one('.login-card'),'logout');
    return 'Secretary and expert preview/download, return and draft, expert save and submit, admin chair controls';
  } finally {
    document.removeEventListener('click', interceptDownload);
    window.fetch = original;
    window.confirm = ask;
  }
}
