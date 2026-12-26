// Real adapters on a fresh isolated Vite origin. Every request, including object downloads, is intercepted.
import { getToken, setToken } from '../src/api/client';
import { formsApiReal as author, attachDocument, detachFile } from '../src/api/forms.real';
import { secretaryReal } from '../src/api/secretary.real';
import { expertReal } from '../src/api/expert.real';
import { PendingAttachment, downloadDocument, s3Files } from '../src/api/files.real';
import { checkFile } from '../src/api/authorRules';
import { generateConclusionDOCX } from '../src/api/certificate';

export async function testFiles() {
  if (getToken() || !document.querySelector('.login-card')) throw Error('Start on a fresh signed-out origin');
  const original = window.fetch;
  let checks = 0;
  function check(condition, name) {
    if (!condition) throw Error(name);
    checks++;
  }
  async function rejected(work, pattern) {
    try { await work(); }
    catch (e) { check(pattern.test(e.message), 'Wrong error for ' + pattern + ': ' + e.message); return e; }
    throw Error('Unexpected success: ' + pattern);
  }
  const wait = () => new Promise(resolve => setTimeout(resolve, 35));
  const one = selector => document.querySelector(selector);
  async function until(fn, label) {
    for (let i=0; i<160; i++) {
      await wait();
      const found = fn();
      if (found) return found;
    }
    throw Error('Timeout ' + label);
  }
  const expect = text => until(() => document.body.innerText.includes(text), text);
  async function click(text) {
    const button = await until(() => [...document.querySelectorAll('button:enabled')].find(el => el.textContent.includes(text)), text);
    button.click();
    await wait();
  }
  async function fill(selector, value) {
    const input = await until(() => one(selector + ':enabled'), selector);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles:true }));
    await wait();
  }
  function choose(file, index=0) {
    const el = document.querySelectorAll('input[type=file]')[index];
    const transfer = new DataTransfer();
    transfer.items.add(file);
    el.files = transfer.files;
    el.dispatchEvent(new Event('change', {bubbles:true}));
  }
  const title = 'Синтетический материал';
  const word = new File([await generateConclusionDOCX({form_id:0,version:1,content:'Пример',field:'Тест',
    title,confirmed_by:'Тест',confirmed_at:new Date().toISOString()})], 'Материал для проверки.docx');
  const pdf = new File(['%PDF-1.4\n%%EOF'], 'Скан подписей.pdf', {type:'application/pdf'});
  const data = new Map(), files = new Map();
  let card, certificate, uploads = 0, patches = 0, scans = 0, downloads = 0;
  let lostResponse = false, failRead = false, role = 'author';
  let submissions = 0, taskPosts = 0;
  const tasks = new Map();
  const json = (v,status = 200) => Response.json(v, {status});
  let respond = async (path, init) => {
    if (path === '/login') return json({access_token:'fixture',refresh_token:'fixture-refresh',token_type:'bearer'});
    check(init.headers.get('Authorization') === 'Bearer ' + getToken(), 'Bearer');
    if (path === '/me') return json({id:1, full_name:'Тест', role, email:'test@example.org'});
    if (path === '/fields') return json([{id:1,name:'Тест',code:'test'}]);
    if (path.startsWith('/forms?')) return json(card ? [card] : []);
    if (path === '/forms' && init.method === 'POST') {
      const draft = JSON.parse(init.body);
      card = {...draft, id:8, author_id:1, author_name:'Тест', status:'draft', field_name:draft.field, field_id:1,
        files:[], revision:1, created_at:new Date().toISOString(), updated_at:new Date().toISOString()};
      return json(card,201);
    }
    if (path === '/forms/8') {
      if (init.method === 'PATCH') {
        const {file_ids} = JSON.parse(init.body);
        patches++;
        check(file_ids.every(id => files.has(id)) && new Set(file_ids).size === file_ids.length, 'linked IDs');
        card.files = file_ids.map(id => files.get(id));
        if (lostResponse) { lostResponse = false; throw Error('connection lost'); }
      }
      return json(card);
    }
    if (path === '/forms/8/material-uploads') {
      if (init.method === 'GET') return json(null);
      check(init.method === 'POST' && init.body instanceof FormData &&
        !init.headers.has('Content-Type') && init.body.get('revision') === '1', 'background multipart');
      const id = init.body.get('request_id');
      const task = { id, form_id:8, state:'queued', file:null };
      tasks.set(id, { task, blob:init.body.get('file'), reject:++taskPosts === 1, poll:0 });
      return json(task,202);
    }
    if (path.startsWith('/forms/8/material-uploads/')) {
      const queued = tasks.get(path.split('/').at(-1));
      if (++queued.poll === 1) return json({...queued.task, state:'processing',stage:'conversion'});
      if (queued.reject) return json({...queued.task, state:'failed', stage:'conversion',
        error:{stage:'conversion',code:'conversion_failed',message:'Mock converter failure'}});
      const blob = queued.blob;
      const item = {id:++uploads, name:blob.name, type:'material', size:blob.size, checksum:'fixture'};
      check(card.files.length === 0, 'attachment stays unpublished while pending');
      card.files = [item];
      data.set(item.id,blob);
      files.set(item.id,item);
      return json({...queued.task, state:'succeeded', stage:'attachment', file:item});
    }
    if (path.startsWith('/files?type=')) {
      check(init.method === 'POST' && !init.headers.has('Content-Type') && init.body instanceof FormData, 'multipart');
      const file = init.body.get('file');
      const id = ++uploads;
      const item = {id, name:file.name, type:path.split('=')[1], size:file.size, checksum:'fixture'};
      await wait();
      data.set(id,file);
      files.set(id,item);
      return json(item,201);
    }
    if (path === '/forms/8/certificate') {
      if (failRead) { failRead = false; return json({},502); }
      if (init.method === 'POST') {
        certificate = {...JSON.parse(init.body), id:6, form_id:8, version:1, generation_ms:5, pdf_file_id:100,
          docx_file_id:101, scan_file_id:null, audit:[]};
        data.set(100,pdf);
        return json(certificate,201);
      }
      return json(certificate ? [certificate] : []);
    }
    if (path === '/forms/8/certificate/6/sign') {
      certificate.signed_at = new Date().toISOString();
      certificate.signed_by_name = 'Тест';
      return json(certificate);
    }
    if (path === '/forms/8/certificate/6/scan') {
      const file = init.body.get('file');
      check(certificate.signed_at && file.name === pdf.name && ++scans === 1,'single signed scan');
      certificate.scan_file_id = 102;
      certificate.audit = [{event:'scan_uploaded', details:JSON.stringify({file_id:102,file_name:file.name})}];
      failRead = true;
      return json(certificate);
    }
    if (path === '/forms/8/submit') {
      check(certificate.scan_file_id && card.files.some(f=>f.type === 'material') &&
        JSON.parse(init.body).confirm_completeness, 'submission package');
      submissions++;
      await wait();
      if (submissions === 1) return json({},503);
      card.status = 'submitted';
      return json(card);
    }
    if (path === '/secretary/forms/8' && role === 'IECC_secretary') return json(card);
    if (path === '/secretary/forms/8/returns' && role === 'IECC_secretary') return json([]);
    if (path === '/expert/assignments/17' && role === 'expert') return json({assignment_id:17, form:card});
    if (path.startsWith('/files/')) {
      check(path === (role === 'expert' ? '/files/1?preview=true' : '/files/1'), 'role-scoped file URL');
      downloads++;
      const file = data.get(Number(path.split('/')[2].split('?')[0]));
      if (!file) return json({},404);
      return new Response(file,{headers:{'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(file.name)}});
    }
    throw Error('Unexpected route');
  };
  window.fetch = async (...args) => respond(...args);
  try {
    await fill('#email','test@example.org');
    await fill('#password','fixture-input');
    one('form').requestSubmit();
    await click('Новая заявка');
    await fill('.wizard-page select','article');
    await fill('input[placeholder="Название материала"]',title);
    await fill('select[name=field]','Тест');
    await fill('input[inputmode=decimal]','1.5');
    await fill('input[placeholder^="Журнал"]','Журнал');
    await fill('[data-date]','15.04.2032');
    await fill('input[type=email]','test@sirius.ru');
    await click('Далее');
    await expect('Комплект документов');
    check(![...document.querySelectorAll('nav button')].some(b=>b.textContent.includes('Авторская справка')), 'no duplicate navigation');
    await click('Далее');
    await expect('Загрузите материал для экспертизы');
    check(one('.review-confirm input').disabled && one('.wizard-footer .new-request-button').disabled &&
      one('.request-review').textContent.includes('Загрузите скан') && !submissions, 'incomplete review blocked');
    await click('Изменить документы');
    await expect('Комплект документов');
    choose(new File(['invalid'],'bad.docx'));
    await expect('Попробуйте изменить расширение файла');
    check(!taskPosts, 'invalid file rejected locally');
    choose(word);
    await expect('Загрузка и подготовка PDF');
    await until(()=>one('progress'),'indeterminate upload progress');
    check(card.files.length === 0, 'no pending attachment');
    await expect('Попробуйте изменить расширение файла');
    check(!uploads && !patches && !card.files.length, 'failed job is atomic');
    choose(word);
    choose(word);
    await until(()=>card.files[0]?.id === 1 && !one('progress'), 'background upload attached');
    await expect(word.name);
    check(taskPosts === 2 && uploads === 1 && patches === 0, 'one completed task, no client attachment PATCH');
    await click('Просмотреть');
    await until(()=>one('.word-preview'),'author Word preview');
    await click('Закрыть просмотр');
    await click('Сформировать справку');
    await until(()=>one('.certificate-card input[type=checkbox]'),'signature');
    const signature = one('.signature-check');
    const sign = signature.nextElementSibling;
    check(sign.disabled && sign.getBoundingClientRect().top > signature.getBoundingClientRect().bottom &&
      sign.getBoundingClientRect().left === signature.getBoundingClientRect().left, 'signature action on separate line');
    one('.certificate-card input[type=checkbox]').click();
    await click('Зафиксировать подписание');
    await until(()=>one('.certificate-card input[type=file]:enabled'),'scan');
    choose(pdf,2);
    await expect('Обновить заявку');
    await click('Обновить заявку');
    await expect(pdf.name);
    check(scans === 1, 'scan read retry only');
    await click('Далее');
    await expect('Проверка и отправка');
    check(document.querySelectorAll('.wizard-step').length === 3 && one('.wizard-step:last-child[aria-current=step]') &&
      one('.wizard-footer .new-request-button').disabled, 'final step requires confirmation');
    one('.review-confirm input').click();
    await click('Изменить документы');
    await expect(pdf.name);
    await click('Далее');
    await until(()=>one('.review-confirm input:enabled'),'confirm');
    check(!one('.review-confirm input').checked,'edit resets confirmation');
    one('.review-confirm input').click();
    await wait();
    const submit = one('.wizard-footer .new-request-button');
    submit.click();
    submit.click();
    await expect('Ошибка сервера');
    check(submissions === 1 && one('.review-confirm input').checked &&
      one('.request-review').textContent.includes(word.name) && card.status === 'draft','retry after failed submission');
    await click('Отправить заявку');
    await until(()=>card.status === 'submitted' && !one('.wizard-page'),'submitted');
    check(submissions === 2,'single successful retry');
    await expect(word.name);
    check((await author.getForm(8)).files[0].name === word.name, 'reopen');
    role = 'IECC_secretary';
    setToken('fixture-secretary');
    check((await secretaryReal.get(8)).files[0].id === 1 && (await secretaryReal.download(8,1)).name === word.name, 'secretary');
    role = 'expert';
    setToken('fixture-expert');
    check((await expertReal.get(17)).documents[0].size === word.size && (await expertReal.preview(17,1)).size === word.size, 'expert');
    const before = downloads;
    await rejected(()=>expertReal.preview(17,444),/доступа/);
    check(downloads === before, 'unassigned file not requested');
    role = 'author';
    setToken('fixture-author');
    card.status = 'draft';
    lostResponse = true;
    const failure = await rejected(()=>attachDocument(8,pdf,'research'), /Привязка/);
    check(failure instanceof PendingAttachment, 'partial upload');
    const attempts = patches;
    const recovered = await failure.retry();
    check(recovered.files.length === 2 && attempts === patches && uploads === 2, 'lost response reconciled');
    const replaced = await attachDocument(8,pdf,'research',2);
    check(replaced.files.map(f=>f.id).join() === '1,3', 'replace only targeted file');
    check((await detachFile(8,3)).files.length === 1 && files.has(3),'detach only');
    await rejected(()=>checkFile(new File([], 'файл.pdf'),'certificate_scan'),/непустой/);
    await rejected(()=>checkFile(new File([new Uint8Array(30*1024*1024+1)],'large.pdf'),'abstract'),/30 МБ/);
    await rejected(()=>checkFile(new File(['%PDF-1.4'],'wrong.png'),'research'),/содержимое/);
    await checkFile(new File(['%PDF-1.4'],'material.pdf'),'material');
    await rejected(()=>checkFile(new File(['wrong'],'wrong.pdf'),'material'),/PDF/);
    for (const [status,pattern] of [[400,/имя/],[403,/доступа/],[404,/не найдены/],[413,/Размер/],[415,/формат/],
      [422,/содержимое/],[500,/сервера/],[502,/хранилища/],[503,/недоступен/]]) {
      respond = () => json({},status);
      await rejected(()=>downloadDocument(1),pattern);
    }
    respond = () => { throw Error('offline'); };
    await rejected(()=>downloadDocument(1),/связи/);
    for (const body of ['','<html>error</html>','{"detail":"error"}']) {
      respond = () => new Response(body,{headers:{'Content-Type':'application/octet-stream'}});
      await rejected(()=>downloadDocument(1),/не вернул/);
    }
    const uuid = '11111111-2222-4333-8444-555555555555';
    const meta = {id:uuid,filename:pdf.name,content_type:pdf.type,size_bytes:pdf.size};
    const url = 'https://storage.invalid/test?a=%20&b=2';
    let links = 0, reads = 0;
    respond = (path,init) => {
      if (path === url + reads) {
        check(!init.headers && init.credentials === 'omit' && init.referrerPolicy === 'no-referrer','private signed fetch');
        return reads++ ? new Response(pdf) : json({},403);
      }
      check(init.headers.has('Authorization'),'application authentication');
      if (path === '/files/s3') {
        check(init.method === 'POST' && init.body.get('file').size === pdf.size,'S3 multipart');
        return json(meta,201);
      }
      check(path === '/files/s3/'+uuid,'owner object path');
      if (init.method === 'GET') return json({url:url + links++});
      if (init.method === 'DELETE') return json({id:uuid});
      check(init.method === 'PUT' && init.body.get('file').name === pdf.name,'S3 replacement');
      return json(meta);
    };
    check((await s3Files.upload(pdf)).id === uuid,'S3 metadata');
    check((await s3Files.replace(uuid,pdf)).id === uuid,'S3 stable id');
    check((await s3Files.download(uuid)).size === pdf.size && links === 2 && reads === 2,'link renewal');
    check((await s3Files.remove(uuid)).id === uuid,'S3 deletion fixture');
    await rejected(()=>s3Files.download('1'),/идентификатор/);
    respond = path => path.startsWith('/files/s3/') ? json({url}) : json({},403);
    await rejected(()=>s3Files.download(uuid),/Ссылка истекла/);
    respond = () => json({url:'http://storage.invalid/test'});
    await rejected(()=>s3Files.download(uuid),/защищённую ссылку/);
    respond = () => json({},503);
    await rejected(()=>s3Files.upload(pdf),/недоступен/);
    respond = () => { throw Error('offline'); };
    await rejected(()=>s3Files.upload(pdf),/связи/);
    respond = () => json({},401);
    await rejected(()=>downloadDocument(1),/Сессия истекла/);
    check(!getToken(),'session expired');
    return {checks,uploads,scans};
  } finally {
    window.fetch = original;
    setToken(null);
  }
}
