// Disposable, signed-out Real-mode Vite origin. All HTTP responses are fixtures.
import { apiRequest, getToken, saveSession, setToken, USE_MOCK } from '../src/api/client';
import { formsApiReal as author, attachTheses, detachFile } from '../src/api/forms.real';
import { secretaryReal, createConclusionDraft } from '../src/api/secretary.real';
import { expertReal, reviewOptions, saveReview } from '../src/api/expert.real';
import { adminReal } from '../src/api/admin.real';
import { draftOf } from '../src/api/authorRules';

export async function testContracts() {
  if (USE_MOCK || getToken()) throw Error('Use an empty Real-mode origin');
  const original = window.fetch;
  let count = 0;
  function check(ok, label) {
    if (!ok) throw Error(label);
    count++;
  }
  async function rejects(work, expected) {
    try { await work(); } catch (e) { check(expected.test(e.message), 'expected rejection ' + expected); return; }
    throw Error('Expected failure');
  }
  const response = (data, status = 200) => new Response(JSON.stringify(data), { status });
  const tokens = tag => ({ access_token: tag, refresh_token: tag + '-refresh', token_type: 'bearer' });
  const form = { id: 8, type: 'theses', status: 'draft', title: 'Материал', coauthors: [], files: [],
    language: 'ru', print_sheets: 2, field_name: 'Физика' };
  let refreshes = 0, mutations = 0;
  let handle;
  window.fetch = async (path, options) => handle(path, options);
  try {
    saveSession(tokens('old'));
    handle = async (url, init) => {
      if (url === '/refresh') {
        refreshes++;
        check(!init.headers.has('Authorization') && JSON.parse(init.body).refresh_token === 'old-refresh', 'refresh request');
        return response(tokens('next'));
      }
      if (init.headers.get('Authorization') === 'Bearer old') return response({}, 401);
      return response({ ok: init.headers.get('Authorization') === 'Bearer next' });
    };
    const parallel = await Promise.all([apiRequest('/me'), apiRequest('/fields')]);
    check(parallel.every(x => x.ok) && refreshes === 1, 'single refresh');
    handle = () => response({}, 401);
    await rejects(() => apiRequest('/me'), /Сессия истекла/);
    check(!getToken(), 'clear invalid refresh');
    handle = () => response({detail:{message:'Комплект',missing:['справка']}},422);
    await rejects(() => apiRequest('/forms'), /справка/);
    handle = () => new Response('bad gateway', { status: 500 });
    await rejects(() => apiRequest('/forms'), /Ошибка сервера/);
    handle = url => response(url === '/forms?skip=0&limit=100'
      ? Array.from({length:100},(_,i) => ({...form,id:i+1}))
      : [{...form,id:101}]);
    const page = await author.listMyForms();
    check(page.length === 101 && page[100].type === 'thesis' && page[0].print_sheets === '2', 'pagination and wire types');
    handle = (url,init) => {
      const body = JSON.parse(init.body);
      check(body.type === 'theses' && body.field === 'Физика' && body.contact === null && body.student === false, 'wire draft');
      return response(form,201);
    };
    await author.createForm(draftOf(form));
    const file = new File(['%PDF-test'], 'test.pdf');
    let approved = false;
    const stored = type => ({id:9, type, name:file.name, size:file.size, checksum:'fixture'});
    handle = (url, init) => {
      if (url === '/forms/8/certificate') return response([]);
      if (url === '/forms/8' && !init.method) return response(approved ?
        {...form, status:'approved', available_actions:['upload_theses']} : {...form, files:[{id:7,type:'material'}]});
      if (url.startsWith('/files?')) {
        check(init.body instanceof FormData && !init.headers.has('Content-Type') && init.body.has('file'), 'multipart');
        check(url === '/files?type=' + (approved ? 'theses' : 'abstract'), 'document type');
        return response(stored(approved ? 'theses' : 'abstract'),201);
      }
      if (init.method === 'PATCH') {
        check(JSON.stringify(JSON.parse(init.body).file_ids) === (mutations++ ? '[]' : '[7,9]'), 'preserve other files');
        return response({...form, files:mutations === 1 ? [{id:7,type:'material'},stored('abstract')] : []});
      }
      check(url === '/forms/8/files/9' && init.method === 'POST', 'approved theses');
      return response({...form,status:'approved',files:[stored('theses')]});
    };
    await author.uploadFile(8,file,'abstract');
    await detachFile(8,7);
    approved = true;
    await attachTheses(8,file);
    handle = () => response({...form,status:'submitted'});
    check((await author.submitForm(8,undefined,true)).type === 'thesis','submission type');
    const submitted = {...form,status:'submitted'};
    handle = (url, init) => {
      if (url === '/secretary/forms') return response([form, submitted]);
      if (url.endsWith('/returns')) return response([]);
      if (url.endsWith('/return')) {
        const body = JSON.parse(init.body);
        check(body.reason === 'Исправьте файл' && body.event_id === 12 && !body.share_documents, 'reason');
        return response({...form,status:'rejected'});
      }
      if (url.endsWith('/conclusion')) {
        check(JSON.parse(init.body).event_id === 23, 'draft tied to displayed review');
        return response({id:2,form_id:8,status:'draft',version:3});
      }
      return response(submitted);
    };
    check((await secretaryReal.list()).length === 1,'hide drafts');
    check((await secretaryReal.execute(8,undefined,{kind:'return',reason:'Исправьте файл',note:'',eventId:12})).status==='rejected','return');
    check(await createConclusionDraft(8,'Текст',23) === 3,'draft only');
    handle = (url,init) => {
      if (url === '/expert/assignments') return response([{assignment_id:5,review_status:'draft'}]);
      if (url.endsWith('/5')) return response({assignment_id:5,form:{...form,status:'under_review'}});
      if (url.endsWith('/review-options')) return response([{id:88,code:'А',label:'Тест'}]);
      const data = JSON.parse(init.body);
      check(url === '/expert/assignments/5/review' && init.method === 'PUT' && data.option_ids[0]===88, 'review DTO');
      return response({id:1,assignment_id:5,updated_at:'2026-12-01T10:00:00Z',status:data.submit?'submitted':'draft'});
    };
    check((await expertReal.list())[0].form.type === 'thesis','assignment');
    const options = await reviewOptions(new AbortController().signal);
    await saveReview(5,[options[0].id],'',false);
    await rejects(()=>saveReview(5,[],'',true),/хотя бы один/);
    await saveReview(5,[options[0].id],'',true);
    await rejects(()=>expertReal.approve(5,undefined,1),/Нет серверного контракта/);
    await rejects(()=>adminReal.get(),/список пользователей/);
    return {contracts:count};
  } finally { window.fetch = original; setToken(null); }
}
