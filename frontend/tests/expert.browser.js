// Run testExpert() on a fresh isolated Vite origin. testAuthor refuses non-empty databases.
import { testSecretary } from './secretary.browser.js';
import { testValidation } from './validation.browser.js';
import { demoSignIn, logout } from '../src/api/auth';
import { formsApi } from '../src/api/forms';
import { secretaryApi as office } from '../src/api/secretary';
import { checks, opinions, disputed } from '../src/api/secretaryRules';
import { expertApi as api } from '../src/api/expert';
import { expertReal } from '../src/api/expert.real';
import { clauses, opinionText, reviewErrors } from '../src/api/expertRules';
import { wordText } from '../src/api/wordPreview';
import { store } from '../src/api/mockStore';

// Minimal synthetic compound file with a single uncompressed Word 97 text piece.
function legacyWord() {
  const bytes = new Uint8Array(19 * 512);
  const view = new DataView(bytes.buffer);
  const u32 = (offset, value) => view.setUint32(offset, value, true);
  const u16 = (offset, value) => view.setUint16(offset, value, true);
  const write = (offset, text) => Array.from(text).forEach((ch,i) => u16(offset + i * 2, ch.charCodeAt(0)));
  bytes.set([208,207,17,224,161,177,26,225]);
  u16(30,9);
  u32(44,1);
  u32(48,1);
  u32(68,0xfffffffe);
  u32(76,0);
  for (let i=0;i<18;i++) u32(512+i*4,[1,9,17].includes(i)?0xfffffffe:i+1);
  for (const [index,name,id] of [[1,'WordDocument',2],[2,'0Table',10]]) {
    const pos = 1024 + index * 128;
    write(pos,name);
    u32(pos+116,id);
    u32(pos+120,4096);
  }
  u16(1536,0xa5ec);
  u32(1536 + 0x1a2,0);
  write(1536 + 1024,'Проверка');
  const clx = 11 * 512;
  bytes[clx] = 2;
  u32(clx+1,16);
  u32(clx+9,8);
  u32(clx+15,1024);
  return new Blob([bytes]);
}

export async function testRepeat() {
  return testExpert(true);
}

export async function testExpert(repeat = false) {
  const prior = await testSecretary();
  let total = 0;
  function check(condition, name) {
    if (!condition) throw Error(name);
    total++;
  }
  async function deny(task, pattern) {
    try { await task(); } catch (e) {
      check(typeof pattern === 'number' ? e.status === pattern : pattern.test(e.message), e.message);
      return;
    }
    throw Error('Expected refusal ' + pattern);
  }
  const login = name => demoSignIn(name + '@example.com');
  const secretary = () => login('secretary');
  const expert = n => login('expert' + n);
  const review = {codes:['А','Б'],decision:'А',reason:'Учебный пример',missing:''};
  const sign = {kind:'sign',input:review};
  const draft = {kind:'draft',input:review};
  const register = {kind:'register',number:'ДЕМО-2',date:'2024-02-29',text:'Проверенный документ'};
  const final = {kind:'final',version:1,agree:true,reason:''};
  const external = {kind:'external',reason:'Несогласие',recipient:'user@example.org',notified:true};
  const valid = value => !Object.values(reviewErrors(value)).some(Boolean);
  for (const code of Object.keys(clauses)) {
    const input = {...review,codes:[code],decision:code === 'Б' ? 'А' : code,missing:'Нет данных'};
    check(valid(input) && opinionText(input).includes(clauses[code]), code);
    if (!['А','Б'].includes(code)) check(!valid({...input,decision:'А'}),'no unconditional approval');
  }
  check(!valid({...review,codes:['Б','Г'],decision:'Г'}),'conflicting clauses');
  check(!valid({...review,codes:['Ж'],decision:'Ж'}),'missing details');
  check(!opinionText({...review,codes:['В']}).includes('Возможна открытая публикация'), 'no contradictory preview');
  await secretary();
  const id = (await office.list()).find(f=>f.title === 'Демо' && f.status === 'under_review').id;
  let f = await office.get(id);
  const act = async cmd => { f = await office.execute(id,f.revision,cmd); };
  const doc = f.files.find(x=>x.type==='material');
  const scan = f.certificates.at(-1).scan;
  await deny(()=>api.list(),403);
  await expert(13);
  check(!(await api.list()).length,'empty');
  await deny(()=>api.get(id),403);
  await deny(()=>api.preview(id,doc.id),403);
  await deny(()=>api.execute(id,f.revision,sign),403);
  await expert(11);
  check((await api.list()).some(x=>x.id===id && x.form.publication_date),'assigned');
  let card = await api.get(id);
  const run = async cmd => { card = await api.execute(id,card.form.revision,cmd); };
  check(card.form.version === 2 && !card.form.office && !card.form.versions, 'only submitted version');
  check(card.documents.some(x=>x.id===scan.id), 'scan');
  check((await wordText(await api.preview(id,doc.id),doc.name)).trim().length>0,'Word text');
  check(await wordText(legacyWord(),'legacy.doc') === 'Проверка', 'binary DOC text');
  const pdf = await api.preview(id,scan.id);
  check(await pdf.slice(0,5).text()==='%PDF-', 'PDF');
  await deny(()=>wordText(pdf,'broken.docx'),/Word/);
  await deny(()=>api.preview(id,-1),403);
  await deny(()=>api.preview(4,doc.id),403);
  for (const patch of [{codes:[]},{codes:['З']},{decision:''},{reason:'  '},{decision:'Ж',codes:['Ж']}]) {
    await deny(()=>run({...sign,input:{...review,...patch}}),/пункт|решение|сведения|формулировки/i);
  }
  await deny(()=>run(final),/версии|версия/);
  await run({...draft,input:{...review,reason:'Первая редакция'}});
  await expert(14);
  check(!(await api.get(id)).draft,'draft private');
  await expert(11);
  card = await api.get(id);
  check(card.draft.reason === 'Первая редакция', 'draft restored');
  await run(draft);
  check(card.draft.reason===review.reason,'draft edited');
  const race = await Promise.allSettled([run(sign),run(sign)]);
  check(race.filter(row=>row.status==='fulfilled').length===1 && !card.draft,'one signature');
  await deny(()=>run(sign),/подписано/);
  await deny(()=>run(draft),/подписано/);
  await secretary();
  f = await office.get(id);
  check(opinions(f).rows[0].review.reason === review.reason && !f.reviewDrafts,'signed opinion visible');
  await expert(11);
  await deny(()=>api.get(4),403);
  await deny(()=>api.preview(4,doc.id),403);
  await expert(14);
  card = await api.get(id);
  await run(sign);
  check(card.form.status==='under_review','quorum alone not sufficient');
  await secretary();
  f = await office.get(id);
  await deny(()=>act(register),/статусе/);
  for (const n of [17,15]) {
    await expert(n);
    card = await api.get(id);
    await run(sign);
  }
  check(card.form.status==='collected','all agree');
  await secretary();
  f = await office.get(id);
  check(opinions(f).ready && opinions(f).rows.length === 4,'secretary can register');
  if (repeat) {
    const team = f.office.teams.at(-1);
    for (const version of [3, 4]) {
      await deny(()=>act({kind:'return',reason:'   ',note:''}), /причину/);
      await act({kind:'return',reason:'Уточните материал',note:''});
      await expert(11);
      await deny(()=>api.get(id),403);
      await login('author');
      const current = await formsApi.getForm(id);
      check(current.status==='rejected' && !current.office && !current.previous_opinions, 'private review');
      const sent = await formsApi.submitForm(id,current.revision,true);
      check(sent.id===id && sent.version===version, 'same application');
      await secretary();
      f = await office.get(id);
      check(f.repeat_group?.chair_id===team.chair && !f.repeat_group.issue,'chair preserved');
      await act({kind:'accept',inspection:{marks:Object.fromEntries(checks(f).map(([k])=>[k,true])),
        originals:false,note:'Исправления проверены'}});
      check(f.status==='under_review' && !opinions(f).rows.length,'old reviews excluded');
      check(f.previous_opinions.length===(version-2)*4,'previous cycle history');
      for (const member of team.members) {
        await expert(member);
        card = await api.get(id);
        check(!card.signed && !card.draft && card.form.previous_opinions.length,'fresh task');
        await run(sign);
      }
      await secretary();
      f = await office.get(id);
      check(f.status==='collected' && opinions(f).ready,'new results received');
    }
    return {total};
  }
  await act(register);
  check(f.office.registration.signatures.length===0,'individual signatures separate');
  await login('author');
  const mine = await formsApi.getForm(id);
  check(!mine.office && !mine.conclusion && mine.status==='awaiting_approvement','author status and privacy');
  await expert(11);
  card = await api.get(id);
  check(card.final.text.includes(review.reason) && card.final.version===1,'registered text');
  await deny(()=>run({...final,version:2}),/версия/);
  await run(final);
  await deny(()=>run(final),/зафиксировано/);
  await expert(14);
  card = await api.get(id);
  await deny(()=>run({...final,agree:false}),/причину/);
  await run({...final,agree:false,reason:'Уточнить текст'});
  await expert(15);
  card = await api.get(id);
  await deny(()=>run(final),/зафиксировано/);
  await secretary();
  f = await office.get(id);
  check(disputed(f) && f.office.editions[0].marks.length===2 && !opinions(f).ready,'dissent');
  await act(external);
  await expert(11);
  card = await api.get(id);
  await deny(()=>run(sign),/подписано/);
  await deny(()=>run(final),/версия/);
  await login('author');
  const current = await formsApi.getForm(id);
  check(current.status==='external' && current.history.at(-1).comment===external.reason,'notification');
  await formsApi.updateMemo(id,current.revision,{stage:'po',reference:'СЗ-34'});
  await secretary();
  f = await office.get(id);
  for (const stage of ['feu','cispt','approved']) await act({kind:'memo',memo:{stage,reference:'СЗ-34'}});
  await act({kind:'send'});
  await act({kind:'result',file:new File([pdf],'result.pdf'),text:'Внешнее мнение'});
  for (const n of [11,14,15,17]) {
    await expert(n);
    card = await api.get(id);
    check(card.round===2 && !card.signed && !card.final && card.externalResult && card.documents.some(d=>d.name==='result.pdf'), 'new round');
    await run(sign);
  }
  await secretary();
  f = await office.get(id);
  await act({...register,number:'ДЕМО-3'});
  check(f.office.editions.length===2 && !f.office.registration.signatures.length,'no signature carryover');
  await expert(11);
  card = await api.get(id);
  await deny(()=>run(final),/версия/);
  await run({...final,version:2});
  check(card.final.mark.version===2,'current version');
  check(await store(false,s=>s.audit.some(a=>a.form===id && a.actor===11 && a.at && a.action.includes('ЭЗ №ДЕМО-3 v2'))),'audit');
  await expert(12);
  await deny(()=>api.execute(id,card.form.revision,final),403);
  const other = await api.get(4);
  await api.execute(4,other.form.revision,sign);
  await secretary();
  const replace = async members => office.execute(4,(await office.get(4)).revision,
    {kind:'team',chair:15,members,limits:{minimum:3,quorum:2}});
  await replace([11,14,15]);
  await expert(12);
  await deny(()=>api.get(4),403);
  await deny(()=>api.preview(4,scan.id),403);
  await deny(()=>api.execute(4,other.form.revision,sign),403);
  await secretary();
  const replaced = await replace([12,14,15]);
  check(!opinions(replaced).rows.length && replaced.office.opinions.length===2,'reassigned');
  await expert(12);
  await api.execute(4,replaced.revision,{kind:'sign',input:{...review,codes:['Ж'],decision:'Ж',missing:'Нужен раздел'}});
  await secretary();
  const missing = opinions(await office.get(4));
  check(missing.missing && !missing.external && !missing.ready && missing.rows[0].text.includes('Нужен раздел'),'Ж');
  const conflict = (await office.list()).find(x=>x.title.includes('разногласие'));
  for (const [member,code] of [[11,'Г'],[12,'Е'],[14,'Д']]) {
    await expert(member);
    const task = await api.get(conflict.id);
    await api.execute(task.id,task.form.revision,{kind:'sign',input:{...review,codes:[code],decision:code}});
    await secretary();
    const summary = opinions(await office.get(task.id));
    check(!summary.ready && summary.external === (member!==11),'no consensus');
  }
  const original = window.fetch;
  try {
    window.fetch = async url => url==='/expert/assignments' ? Response.json([{assignment_id:700}]) :
      url==='/expert/assignments/700' ? Response.json({assignment_id:700,form:card.form}) : Response.json({detail:'Отказ'},{status:403});
    check((await expertReal.list())[0].id===700,'assignment id differs from form id');
    await deny(()=>expertReal.get(55),403);
    await deny(()=>expertReal.execute(id,1,sign),/Сервер/);
  } finally { window.fetch = original; }
  await logout();
  return {...prior,validation:testValidation(),expert:total};
}
