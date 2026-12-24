import { dateFromInput, dateError, emailError } from '../src/api/validation';
import { draftError, earliestDisclosure, workingDays } from '../src/api/authorRules';

export function testValidation() {
  let total = 0;
  function check(ok, label) {
    if (!ok) throw Error(label);
    total++;
  }
  for (const date of ['1900-02-29','2025-02-29','2024-04-31','2024-13-01','0000-01-01','31.12.2024','2024-2-2','']) {
    check(dateError(date), date);
  }
  for (const date of ['2000-02-29','2024-02-29','2032-12-31']) check(!dateError(date), date);
  check(dateFromInput('29.02.2032')==='2032-02-29' && dateFromInput('29022032')==='2032-02-29','manual date');
  check(dateError(dateFromInput('31.02.2027'))==='Такой даты не существует','invalid day');
  check(dateError(dateFromInput('29.02.1900'))==='Такой даты не существует','non-leap century');
  check(dateError(dateFromInput('29.02.20'),false)==='Укажите дату полностью','unfinished optional date');
  check(dateError(dateFromInput('29/02/2028')).includes('ДД.ММ.ГГГГ'),'format');
  check(!dateError('',false), 'optional');
  for (const day of [1,2,3,4,5,6,7]) {
    const now = new Date(2026,11,day);
    check(workingDays(earliestDisclosure(now),now) === 15, 'working days');
  }
  for (const email of ['','bad','a@b','a@.com','a..b@c.ru','a@-b.ru','a@b..ru','a@b.ru@x.ru','a b@c.ru']) {
    check(emailError(email), email);
  }
  check(!emailError('a.b+1@Example.org'), 'email');
  check(!emailError('a@SIRIUS.RU',true), 'employee');
  check(emailError('a@example.org',true), 'domain');
  const draft = { publication_date:'2032-02-29',first_disclosure_date:'2032-02-29',contact:'' };
  check(!draftError(draft), 'draft');
  check(draftError({...draft,first_disclosure_date:'2032-03-01'}), 'order');
  check(draftError({...draft,publication_date:'2032-02-30'}), 'calendar');
  return total;
}
