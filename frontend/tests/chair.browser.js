// Isolated Vite origin only. testExpert calls testAuthor's empty-database guard.
import { testExpert } from './expert.browser.js';
import { demoSignIn, logout } from '../src/api/auth';
import { expertApi } from '../src/api/expert';
import { expertReal } from '../src/api/expert.real';
import { secretaryApi } from '../src/api/secretary';
import { formsApi } from '../src/api/forms';
import { store } from '../src/api/mockStore';
import { wordText } from '../src/api/wordPreview';
import { registered } from '../src/api/secretaryRules';

export async function testChair() {
  const prior = await testExpert();
  let total = 0;
  function check(ok, name) {
    if (!ok) throw Error(name);
    total++;
  }
  async function deny(command, expected) {
    try { await command(); } catch (e) {
      check(typeof expected === 'number' ? e.status === expected : expected.test(e.message), e.message);
      return;
    }
    throw Error('Expected refusal ' + expected);
  }
  const login = name => demoSignIn(name + '@example.com');
  const expert = n => login('expert' + n);
  await expert(11);
  const target = (await expertApi.list()).find(a => a.final?.number === 'ДЕМО-3');
  const id = target.id;
  const first = await expertApi.get(id);
  check(first.commission.members.length===4 && first.commission.count===4, 'CHR-01 roster');
  check(first.commission.hasQuorum && first.commission.unanimous, 'opinions');
  check(first.commission.signatures===1 && first.commission.problems.length,'signatures separate');
  check(first.commission.external[0].result==='Внешнее мнение','external round');
  await deny(()=>expertApi.approve(id,first.form.revision,2),/подписи/);
  await deny(()=>expertReal.approve(id,1,1),/контракт/);
  for (const n of [14,15,17]) {
    await expert(n);
    const item = await expertApi.get(id);
    check(!item.commission && !item.isChair,'only assigned chair, including second eligible chair');
    await deny(()=>expertApi.approve(id,item.form.revision,2),403);
    await expertApi.execute(id,item.form.revision,{kind:'final',agree:true,version:2,reason:''});
  }
  await login('secretary');
  const original = await secretaryApi.get(id);
  const rev = original.revision;
  const approve = () => expertApi.approve(id,rev,2);
  await deny(approve,403);
  await login('author');
  await deny(approve,403);
  check(!(await formsApi.getForm(id)).conclusion,'not yet approved');
  await expert(11);
  await deny(()=>expertApi.approve(id,rev,1),409);
  await deny(()=>expertApi.approve(id,first.form.revision,2),409);
  const ready = await expertApi.get(id);
  check(ready.commission.signatures===4 && !ready.commission.problems.length,'all valid');
  const snapshot = () => store(false,s=>JSON.stringify([s.forms.find(f=>f.id===id),s.audit.length,s.nextFile]));
  const baseline = await store(false,s=>s.forms.find(f=>f.id===id));
  // Simulate inconsistent snapshots on this disposable origin. Check atomic refusal.
  async function invalid(edit, reason) {
    await store(true,s=>edit(s.forms.find(f=>f.id===id)));
    const before = await snapshot();
    try {
      await deny(approve, reason);
      check(await snapshot()===before,'unchanged after refusal');
    } finally { await store(true,s=>{ s.forms[s.forms.findIndex(f=>f.id===id)] = baseline; }); }
  }
  await invalid(f=>{f.status='collected'},/подписании/);
  await invalid(f=>{f.office.teams.at(-1).chair=15},403);
  await invalid(f=>{f.office.teams.at(-1).members.pop()},/состав|мнений|подписи/);
  await invalid(f=>{f.office.opinions=f.office.opinions.slice(-1)},/Кворум/);
  await invalid(f=>{f.office.opinions.pop()},/Не все/);
  await invalid(f=>{f.office.opinions.push(f.office.opinions.at(-1))},/дубли/);
  await invalid(f=>{f.office.opinions.at(-1).version--},/Не все/);
  await invalid(f=>{f.office.opinions.at(-1).round=99},/Не все/);
  await invalid(f=>{f.office.opinions.at(-1).signed='bad'},/Не все/);
  await invalid(f=>{f.office.opinions.at(-1).decision='В'},/целостность/);
  await invalid(f=>{const r=f.office.opinions.at(-1); delete r.review; r.decision='В'; r.text='Публикация запрещена'},/разногласие/);
  await invalid(f=>{const r=f.office.opinions.at(-1); delete r.review; r.decision='Ж'; r.text='Нужны сведения'},/недостаточно/);
  await invalid(f=>{f.office.external.at(-1).result=undefined},/Внешняя/);
  await invalid(f=>{f.office.external.at(-1).result.version++},/Внешняя/);
  await invalid(f=>{f.office.registration.number=''},/Регистрация/);
  await invalid(f=>{f.office.registration.date='2025-02-29'},/Регистрация/);
  await invalid(f=>{f.office.registration.version=1},/Регистрация/);
  await invalid(f=>{f.conclusion.content+=' Изменено'},/содержание/);
  await invalid(f=>{f.office.editions.at(-1).opinions[0].text='Подмена'},/мнений/);
  await invalid(f=>{f.office.editions.at(-1).marks[0].agree=false},/несогласие/);
  await invalid(f=>{f.office.editions.at(-1).marks[0].version=1},/подписи/);
  await invalid(f=>{const m=f.office.editions.at(-1).marks; m[1]=m[0]},/подписи/);
  await invalid(f=>{f.office.editions.at(-1).pdf=999999},/файлов/);
  const start = performance.now();
  const race = await Promise.allSettled([approve(),approve()]);
  const approvalMs = Math.round(performance.now()-start);
  check(race.filter(row=>row.status==='fulfilled').length===1,'CHR-02 single approval');
  const after = await snapshot();
  await deny(approve,409);
  await deny(()=>expertApi.approve(id,rev+1,2),/подписании/);
  check(after===await snapshot(),'repeat has no effect');
  await deny(()=>expertApi.get(id),403);
  const audit = await store(false,s=>s.audit.filter(e=>e.approval && e.form===id));
  check(audit.length===1 && audit[0].actor===11 && audit[0].approval.version===2 &&
    audit[0].approval.round===2 && audit[0].approval.result && audit[0].at,'approval audit');
  await login('author');
  const mine = await formsApi.getForm(id);
  const copy = mine.conclusion.approvedCopy;
  check(mine.status==='approved' && mine.conclusion.status==='confirmed' && !mine.office,'author sees result');
  check(mine.conclusion.confirmed_at===audit[0].at && mine.conclusion.confirmed_by.includes('Орлова'),'who and when');
  check(mine.history.at(-1).action===audit[0].action && copy.signatures.length===4,'author notification');
  const word = await formsApi.downloadFile(id,copy.docx);
  const text = await wordText(word,'approved.docx');
  check(text.includes('ДЕМО-3') && text.includes('Утверждено') && text.includes(copy.result) && !text.includes('ПРОЕКТ'),'approved DOCX');
  const pdf = await formsApi.downloadFile(id,copy.pdf);
  check(await pdf.slice(0,5).text()==='%PDF-', 'approved PDF');
  await deny(()=>formsApi.downloadFile(id,original.office.editions.at(-1).pdf),403);
  await login('student');
  await deny(()=>formsApi.getForm(id),403);
  await deny(()=>formsApi.downloadFile(id,copy.pdf),403);
  await login('secretary');
  let done = await secretaryApi.get(id);
  check(registered(done) && done.office.editions.length===2 && done.office.editions.at(-1).text===mine.conclusion.content,'registry and versions');
  check((await secretaryApi.download(id,copy.pdf)).size===pdf.size,'shared file');
  done = await secretaryApi.execute(id,done.revision,{kind:'issue',method:'manual'});
  done = await secretaryApi.execute(id,done.revision,{kind:'archive'});
  await login('author');
  const archive = await formsApi.getForm(id);
  check(archive.status==='archived' && archive.delivery && archive.conclusion.approvedCopy.docx===copy.docx,'archive and delivery');
  await logout();
  return {...prior,chair:total,approvalMs};
}
