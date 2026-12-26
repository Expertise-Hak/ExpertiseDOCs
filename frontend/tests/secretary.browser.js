// Run from the Vite origin before login in an isolated browser profile.
import { testAuthor } from './author.browser.js';
import { login, logout } from '../src/api/auth';
import { formsApi as author } from '../src/api/forms';
import { secretaryApi as office } from '../src/api/secretary';
import { checks, experts, exclusion, hasAssignment, opinions, suggest, reasons } from '../src/api/secretaryRules';
import { draftOf } from '../src/api/authorRules';
import { store } from '../src/api/mockStore';
import { secretaryReal } from '../src/api/secretary.real';

export async function testSecretary() {
  const authorResult = await testAuthor();
  let total = 0;
  function check(value, label) {
    if (!value) throw Error(label);
    total++;
  }
  async function deny(task, message) {
    try { await task(); } catch (e) {
      if (!message.test(e.message)) throw e;
      total++;
      return;
    }
    throw Error('Expected rejection ' + message);
  }
  const secretary = () => login('secretary@example.com','password');
  const writer = () => login('author@example.com','password');
  await writer();
  await deny(() => office.list(), /прав/);
  const id = authorResult.submitted;
  const submitted = await author.getForm(id);
  await secretary();
  await deny(() => author.listMyForms(), /прав/);
  const list = await office.list();
  check(list.some(f => f.id === id) && !list.some(f => f.status === 'draft'), 'SEC-01');
  await deny(() => office.get(3), /доступа/);
  let f = await office.get(id);
  const act = async cmd => { f = await office.execute(f.id, f.revision, cmd); };
  check(f.title === submitted.title && f.files[0].id === submitted.files[0].id, 'same package');
  const material = await office.download(id, f.files[0].id);
  check(await material.slice(0,2).text() === 'PK', 'Word delivered');
  const scan = await office.download(id, f.certificates.at(-1).scan.id);
  check(await scan.slice(0,5).text() === '%PDF-', 'scan delivered');
  await deny(() => office.download(1, f.files[0].id), /доступа/);
  await deny(() => act({kind:'accept'}), /чек-лист/);
  const inspect = () => act({kind:'check', marks:Object.fromEntries(checks(f).map(([k])=>[k,true])),
    originals:false, note:'Внутреннее замечание'});
  await inspect();
  check((await office.get(id)).office.checks.length === 1,'SEC-03');
  await deny(() => act({kind:'accept',inspection:{marks:{},originals:true,note:''}}), /чек-лист/);
  await deny(() => act({kind:'return',reason:'',note:''}), /причину/);
  await act({kind:'return',reason:reasons[2],note:'Уточните редактора'});
  check(f.status === 'rejected','SEC-05');
  await writer();
  f = await author.getForm(id);
  check(!f.office && f.returns[0].reason.endsWith('Уточните редактора'),'public feedback only');
  f = await author.updateForm(id,{...draftOf(f),editor:'Котов П. И.'},f.revision);
  await secretary();
  const frozen = await office.get(id);
  check(frozen.status === 'rejected' && frozen.editor === submitted.editor, 'private corrections');
  await writer();
  f = await author.generateCertificate(id,f.revision,draftOf(f));
  f = await author.signCertificate(id,f.revision,true);
  f = await author.uploadFile(id,new File([scan],'scan.pdf'),'certificate_scan',f.revision);
  f = await author.submitForm(id,f.revision,true);
  check(f.version === 2 && f.status === 'submitted' && f.versions.length === 2,'resubmitted');
  await secretary();
  f = await office.get(id);
  await deny(() => act({kind:'accept'}), /чек-лист/);
  await act({kind:'check', marks:{word:true}, originals:true, note:'Частичная проверка'});
  await deny(() => act({kind:'accept'}), /чек-лист/);
  const partial = (await office.get(id)).office.checks.at(-1);
  check(partial.originals && partial.marks.word && !partial.marks.scan && partial.note==='Частичная проверка','partial restored');
  const inspection = {marks:Object.fromEntries(checks(f).map(([k])=>[k,true])),originals:false,note:'Проверено повторно'};
  await deny(() => act({kind:'accept',inspection:{...inspection,note:null}}), /сохранить проверку/);
  await deny(() => act({kind:'accept',inspection:{...inspection,marks:{...inspection.marks,word:false}}}), /чек-лист/);
  const unchanged = await office.get(id);
  check(unchanged.status==='submitted' && unchanged.revision===f.revision &&
    unchanged.office.checks.at(-1).note===partial.note,'failed combined check leaves previous revision intact');
  const race = await Promise.allSettled([act({kind:'accept',inspection}),act({kind:'accept',inspection})]);
  const accepted = (await office.get(id)).office.checks.at(-1);
  check(accepted.note===inspection.note && accepted.version===2 && !accepted.originals &&
    accepted.by===3 && accepted.at && Object.values(accepted.marks).every(Boolean),'current checks persisted without paper');
  check(f.history.at(-2).action.includes('Сохранена проверка') && f.history.at(-1).action.includes('Принята заявка'),'order of events');
  check(race.filter(x => x.status === 'fulfilled').length === 1 && f.status === 'accepted','SEC-04');
  check(f.office.accepted.number===id && f.office.accepted.submitted===f.submitted_at,'submission identity');
  await deny(() => act({kind:'accept'}), /статусе/);
  await act({kind:'route',fieldId:2});
  check(f.office.route === 'Б','SEC-06 other');
  await act({kind:'route',fieldId:1});
  check(f.office.route === 'А','SEC-06 robotics');
  const team = members => act({kind:'team',members,chair:11,limits:{minimum:3, quorum:2}});
  await deny(() => team([11,14]), /Недостаточно/);
  await deny(() => team([11,13,14]), /Отпуск/);
  await deny(() => team([11,14,14]), /Повторное/);
  await deny(() => team([11,12,14]), /Конфликт/);
  await deny(() => team([11,16,14]), /Конфликт/);
  check(exclusion({...f,coauthors:[{full_name:'Белова Анна Львовна'}]},experts.find(x=>x.id===15)), 'coauthor conflict');
  await deny(() => act({kind:'team',members:[11,14,15],chair:14,limits:{minimum:3, quorum:2}}), /председателя/);
  await deny(() => act({kind:'team',members:[11,14,15],chair:11,limits:{minimum:3, quorum:4}}), /Кворум/);
  const auto = suggest(f,3);
  check(auto.members.includes(14) && !auto.members.includes(12),'substitution');
  await team(auto.members);
  check(f.status === 'under_review','SEC-07');
  await deny(() => act({kind:'route',fieldId:2}), /статусе/);
  await team([11,14,17]);
  check(!hasAssignment(f,15) && hasAssignment(f,17) && f.office.teams.length === 2, 'SEC-08');
  await team([11,14,17,15]);
  check(hasAssignment(f,15),'added member');
  await writer();
  check((await author.getForm(id)).status === 'under_review','author sees assignment');
  await secretary();
  f = await office.get(4);
  await act({kind:'team',members:[12,14,15],chair:15,limits:{minimum:3,quorum:2}});
  check(!opinions(f).rows.length && f.office.opinions.length === 1,'recomputed quorum');
  const register = {kind:'register',number:'ДЕМО-1',date:'2026-12-22',text:'Решение по подписанным мнениям'};
  await deny(() => act(register), /статусе/);
  f = list.find(x => x.title?.includes('разногласие'));
  await deny(() => act(register), /статусе/);
  const start = {kind:'external',reason:'Пункт Д',recipient:'author@example.com',notified:true};
  await deny(() => act({...start,notified:false}), /уведомлении/);
  await deny(() => act({...start,recipient:'abc@bad..ru'}), /адресат/);
  await act(start);
  check(f.status === 'external' && f.memo.stage === 'waiting','SEC-13');
  const notice = await store(false, state => state.audit.at(-1));
  const original = f.office.external[notice.notification.externalIndex];
  check(notice.form===f.id && notice.at===original.notified && notice.notification.stage==='waiting' &&
    original.reason===start.reason && original.recipient===start.recipient, 'SEC-13 audit reference');
  check(!JSON.stringify(notice).includes(start.reason) && !JSON.stringify(notice).includes(start.recipient),
    'SEC-13 no notification content in audit');
  await deny(() => act({kind:'send'}), /Отправка/);
  await writer();
  const external = await author.getForm(f.id);
  check(external.memo.stage === 'waiting' && external.history.at(-1).comment === start.reason,'author notified');
  await author.updateMemo(f.id, external.revision, {stage:'po',reference:'СЗ-21'});
  await secretary();
  f = await office.get(f.id);
  const memo = stage => act({kind:'memo',memo:{stage,reference:'СЗ-21'}});
  await deny(() => memo('approved'),/этап/);
  for (const stage of ['feu','cispt','approved']) await memo(stage);
  await act({kind:'send'});
  check(f.office.external[0].reference === 'СЗ-21','SEC-14');
  await deny(() => act({kind:'send'}), /Отправка/);
  await act({kind:'clarify',note:'Требуется пояснение'});
  check(f.status === 'external','pending response');
  await deny(() => act({kind:'result',text:'Ответ'}),/документ/);
  await act({kind:'result',file:new File([scan],'answer.pdf'),text:'Учебный ответ'});
  check(f.status === 'under_review' && !opinions(f).ready && f.office.external[0].result.version === f.version,'SEC-15');
  f = list.find(x=>x.status==='collected');
  await deny(() => act({kind:'archive'}), /статусе/);
  const missing = structuredClone(f);
  missing.office.opinions[0].decision = 'Ж';
  check(!opinions(missing).external && !opinions(missing).ready,'Ж is not Д');
  const incomplete = structuredClone(f);
  incomplete.office.opinions.pop();
  check(!opinions(incomplete).ready && opinions(incomplete).rows.length === 2,'quorum alone is not consent');
  await deny(() => act({...register,number:'ЭЗ-2026/5'}), /уже зарегистрирован/);
  await deny(() => act({...register,date:'2026-02-29'}), /дату/);
  await act(register);
  const edition = f.office.editions[0];
  check(f.status === 'awaiting_approvement' && edition.opinions.length === 3,'SEC-10');
  check(await (await office.download(f.id,edition.pdf)).slice(0,5).text() === '%PDF-', 'registration pdf');
  check(await (await office.download(f.id,edition.docx)).slice(0,2).text() === 'PK', 'registration docx');
  await deny(() => act({kind:'issue',method:'scan'}), /недоступна/);
  await writer();
  check(!(await author.getForm(f.id)).conclusion,'no early access');
  await deny(() => author.downloadFile(f.id,edition.pdf),/доступа/);
  await secretary();
  f = await office.get(5);
  await act({kind:'issue',method:'failed'});
  check(!f.delivery,'failure is not delivery');
  await act({kind:'issue',method:'manual'});
  check(f.office.issued.version === f.conclusion.version,'SEC-16');
  await deny(() => act({kind:'issue',method:'scan'}),/недоступна/);
  await act({kind:'archive'});
  check(f.status === 'archived' && f.office.archive.until > f.office.archive.at,'SEC-11');
  const csv = await (await office.exportRegistry()).text();
  check(csv.includes('ЭЗ-2026/5') && !csv.includes('ДЕМО-1'),'registry export');
  await writer();
  check((await author.getForm(5)).delivery === f.delivery, 'delivery shared');
  check(await store(false,s=>s.audit.some(a=>a.actor === 3 && a.form === id)), 'secretary audit');
  const savedFetch = window.fetch;
  try {
    window.fetch = async path => path === '/secretary/forms'
      ? Response.json([{id:1,status:'draft',files:[],coauthors:[]},{id:2,status:'submitted',files:[],coauthors:[]}])
      : Response.json({detail:'Отказ'}, {status:403});
    check((await secretaryReal.list()).length === 1, 'real DTO draft exclusion');
    await deny(()=>secretaryReal.get(77), /Отказ/);
    await deny(()=>secretaryReal.execute(id,1,{kind:'accept',inspection}), /Обновите карточку/);
    const verified = {...inspection, certificateId: 31};
    await deny(()=>secretaryReal.execute(id,7,{kind:'accept',inspection:verified}), /Отказ/);
    window.fetch = async (path, init) => {
      const body = JSON.parse(init.body);
      check(path === '/secretary/forms/' + id + '/accept' && init.method === 'POST', 'real acceptance endpoint');
      check(body.submission_id === 7 && body.certificate_id === 31 && body.marks.word &&
        body.originals === false && body.note === inspection.note, 'real inspection payload');
      return Response.json({id,status:'accepted',files:[],coauthors:[],submission_id:7,
        certificate:{id:31,scan_file_id:55},inspections:[body]});
    };
    const accepted = await secretaryReal.execute(id,7,{kind:'accept',inspection:verified});
    check(accepted.status === 'accepted' && accepted.revision === 7 &&
      accepted.certificates[0].scan.id === 55 && accepted.office.checks[0].note === inspection.note, 'real acceptance card');
    window.fetch = async (path, init) => {
      const body = JSON.parse(init.body);
      check(path === '/secretary/forms/' + id + '/route' && init.method === 'POST' &&
        body.event_id === 42 && body.field_id === 3 && !('route' in body), 'server selects the route');
      return Response.json({id,status:'accepted',files:[],coauthors:[],field_id:3,event_id:43,route:'Б'});
    };
    const routed = await secretaryReal.execute(id,7,{kind:'route',fieldId:3,eventId:42});
    check(routed.office.route === 'Б' && routed.event_id === 43, 'persisted route');
    let assigned = false;
    window.fetch = async (path, init) => {
      if (path.endsWith('/assign')) {
        const body = JSON.parse(init.body);
        check(body.chair_id === 2 && body.expert_ids.join() === '1,2,3' && body.event_id === 43 &&
          !('limits' in body), 'server controls quorum');
        assigned = true;
        return Response.json({form_id:id,assigned_expert_ids:body.expert_ids});
      }
      if (path.endsWith('/returns')) return Response.json([]);
      return Response.json({id,status:'under_review',files:[],coauthors:[]});
    };
    const started = await secretaryReal.execute(id,7,{kind:'team',members:[1,2,3],chair:2,eventId:43});
    check(assigned && started.status === 'under_review', 'assignment reload');
  } finally { window.fetch = savedFetch; }
  await logout();
  return { author:authorResult.checks, secretary:total, generationMs:edition.generationMs };
}
