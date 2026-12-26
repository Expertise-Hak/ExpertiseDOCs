// Run from the isolated test browser. Never touch an existing demo database.
import { login, logout, fetchMe } from '../src/api/auth';
import { formsApi as api } from '../src/api/forms';
import { setToken, USE_MOCK } from '../src/api/client';
import { formsApiReal } from '../src/api/forms.real';
import { store } from '../src/api/mockStore';
import { approved, draftOf, currentCertificate, workingDays, detailsError, initials } from '../src/api/authorRules';
import { generateConclusionDOCX, generateConclusionPDFAsync } from '../src/api/certificate';

export async function testAuthor() {
  if (!USE_MOCK || (await indexedDB.databases()).length) throw Error('Use an empty mock test origin');
  const results = [];
  function check(condition, name) {
    if (!condition) throw Error(name);
    results.push(name);
  }
  async function reject(operation, message) {
    try { await operation(); }
    catch (error) {
      if (message.test(error.message)) { results.push(message.source); return; }
      throw error;
    }
    throw Error('Expected rejection ' + message);
  }
  await reject(() => login('author@example.com', 'wrong'), /Неверные/);
  await reject(() => login('blocked@example.com', 'password'), /заблокирована/);
  await login('author@example.com', 'password');
  check((await fetchMe()).id === 1, 'AUT-01 login');
  check(await store(false, s => s.audit.some(e => e.action === 'Вход')), 'sign-in audit');
  for (const n of [14,15,16]) {
    check(workingDays('2026-03-' + (n === 16 ? 23 : n + 5), new Date(2026, 2, 1)) === n, 'weekdays ' + n);
  }
  const date = n => {
    const d = new Date();
    while (n > 0) {
      d.setDate(d.getDate()+1);
      if (d.getDay() % 6) n--;
    }
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  };
  const draft = { ...draftOf(), type:'article', title:'Демо', field:(await api.listFields())[0].name,
    contact:'demo@sirius.ru', publication_place:'Учебный журнал', editor:'Сидоров Иван',
    print_sheets:'1.25', first_disclosure_date:date(14), publication_date:date(16) };
  check(!!detailsError({...draft, contact:'demo@example.com'}), 'employee domain');
  check(!!detailsError({...draft, student:true}), 'student supervisor');
  check(initials('Соколова Анна') === 'Соколова А.', 'no patronymic');
  let f = await api.createForm(draft);
  check((await api.getForm(f.id)).title === draft.title, 'AUT-02 draft');
  const send = () => api.submitForm(f.id, f.revision, true);
  await reject(send, /материал/);
  await reject(() => api.uploadFile(f.id, new File(['invalid'], 'file.docx'), 'material', f.revision), /Word/);
  await reject(() => api.uploadFile(f.id, new File([], 'file.pdf'), 'certificate_scan', f.revision), /непустой/);
  await reject(() => api.updateForm(f.id, draft, 0), /уже изменена/);
  const generate = async () => {
    f = await api.generateCertificate(f.id, f.revision, draftOf(f));
    const c = currentCertificate(f);
    const pdf = await api.downloadFile(f.id, c.pdf);
    const doc = await api.downloadFile(f.id, c.docx);
    check((await pdf.slice(0,5).text()) === '%PDF-' && (await doc.slice(0,2).text()) === 'PK', 'AUT-03 PDF DOCX');
    return { word:new File([doc], 'sample.docx'), scan:new File([pdf], 'demo.pdf'), ms:c.generation_ms };
  };
  const sign = async scan => {
    f = await api.signCertificate(f.id, f.revision, true);
    await reject(() => api.signCertificate(f.id, f.revision, true), /подписи/);
    f = await api.uploadFile(f.id, scan, 'certificate_scan', f.revision);
  };
  await reject(() => api.createForm({ ...draft, field: 'Неизвестно' }), /направление/);
  await reject(() => api.uploadFile(f.id, new File(['%PDF-'], 'demo.pdf'), 'abstract', f.revision), /иностранного/);
  const docs = await generate();
  f = await api.uploadFile(f.id, docs.word, 'material', f.revision);
  await reject(send, /справку/);
  await reject(() => api.uploadFile(f.id, docs.scan, 'certificate_scan', f.revision), /подписанная/);
  await sign(docs.scan);
  await reject(send, /15 рабочих/);
  f = await api.updateForm(f.id, { ...draft,first_disclosure_date:date(15) }, f.revision);
  check(!currentCertificate(f), 'old certificate invalidated');
  await generate();
  await sign(docs.scan);
  await reject(() => api.submitForm(f.id, f.revision, false), /комплектность/);
  const race = await Promise.allSettled([send(), send()]);
  check(race.filter(r => r.status === 'fulfilled').length === 1, 'single submission');
  const sent = await api.getForm(f.id);
  check(sent.status === 'submitted' && sent.versions.length === 1, '15 days accepted');
  await reject(() => api.updateForm(sent.id, draft, sent.revision), /статусе/);
  f = await api.getForm(2);
  f = await api.updateForm(f.id, { ...draftOf(f), contact:'demo@sirius.ru',
    publication_date:date(16), student:true, supervisor:'Руководитель Анна' }, f.revision);
  check(f.status === 'rejected' && f.returns.length === 2, 'AUT-05 returns kept');
  f = await api.uploadFile(f.id, docs.word, 'material', f.revision);
  await reject(send, /реферат/);
  f = await api.uploadFile(f.id, docs.scan, 'abstract', f.revision);
  await generate();
  await sign(docs.scan);
  f = await send();
  check(f.id === 2 && f.version === 3 && f.returns.length === 2 && f.status === 'submitted', 'AUT-05 resubmitted');
  const source = await api.getForm(5);
  check(!approved(f) && approved(source) && approved(await api.getForm(7)), 'AUT-07 gate');
  const data = {...source.conclusion, title:source.title, form_id:5, field:source.field_name};
  check((await generateConclusionPDFAsync(data)).size > 500 && (await generateConclusionDOCX(data)).size > 500, 'conclusion files');
  await reject(() => api.createForm({...draft, original_id:f.id, changes:'x'}), /утверждённое/);
  await reject(() => api.createForm({...draft, original_id:5}), /изменения/);
  const linked = await api.createForm({...draft, original_id:5, changes:'Новые данные'});
  check(linked.original_id === 5 && !linked.files.length && !linked.conclusion && !linked.version &&
    JSON.stringify(source) === JSON.stringify(await api.getForm(5)), 'AUT-10 original unchanged');
  let external = await api.getForm(6);
  const memo = async stage => {
    external = await api.updateMemo(6, external.revision, { stage, reference:'СЗ-1', comment:'Демо' });
  };
  await reject(() => memo('approved'), /этап/);
  for (const stage of ['po','returned','po','feu','cispt','approved']) await memo(stage);
  check(external.status === 'external' && external.memo.stage === 'approved', 'AUT-09 manual stages');
  await reject(() => memo('po'), /этап/);
  // Contract adapter test. Intercept every request locally, including failures.
  const realFetch = window.fetch;
  try {
    let payload;
    window.fetch = async (path, init) => {
      if (path === '/forms' && init.method === 'POST') {
        payload = JSON.parse(init.body);
        return Response.json({ ...payload, id: 33, status:'draft', files:[] }, {status:201});
      }
      if (path === '/forms/33') return Response.json({ ...payload, id: 33, status:'draft', files:[] });
      if (path === '/forms/33/certificate' && init.method === 'POST') {
        payload = { ...payload, ...JSON.parse(init.body) };
        return Response.json({});
      }
      if (path === '/forms/33/certificate') return Response.json([{
        ...payload, id: 4, version: 2, audit: [], pdf_file_id: 17, docx_file_id: 18,
      }]);
      return Response.json({detail:'Контрольный отказ'}, {status:403});
    };
    const input = {...draft, type:'thesis'};
    const remote = await formsApiReal.createForm(input);
    check(payload.type === 'theses' && remote.type === 'thesis', 'type adapter');
    const result = await formsApiReal.generateCertificate(33, undefined, input);
    check(currentCertificate(result).pdf === 17, 'certificate DTO');
    await reject(() => formsApiReal.getForm(1), /Контрольный отказ/);
    await reject(() => formsApiReal.updateMemo(6, 1, {}), /демонстрационном/);
  } finally { window.fetch = realFetch; }
  await logout();
  await login('student@example.com', 'password');
  check(!(await api.listMyForms()).length, 'AUT-04 empty list');
  await reject(() => api.getForm(5), /доступа/);
  await reject(() => api.downloadFile(sent.id, sent.files[0].id), /доступа/);
  await reject(() => api.getReturns(2), /доступа/);
  setToken('demo:2:0');
  await reject(fetchMe, /истекла/);
  return {checks: results.length, certificateMs:docs.ms, submitted:sent.id};
}
