import type { Form } from '../types';
import { mockUser } from './auth';
import { chairReview, chairs } from './chairRules';
import { ApiError } from './client';
import { store } from './mockStore';
import { last } from './secretaryRules';

export async function approve(id: number, revision: number | undefined, version: number) {
  const actor = mockUser('expert');
  function validate(forms: Form[]) {
    const f = forms.find(item => item.id === id);
    if (!f || mockUser('expert').id !== actor.id || !chairs(f, actor.id))
      throw new ApiError(403, 'FORBIDDEN', 'Утверждение доступно только назначенному председателю');
    if (!revision || revision !== f.revision || !version || version !== f.conclusion?.version)
      throw new ApiError(409, 'STALE', 'Версия или редакция изменилась. Обновите карточку');
    const review = chairReview(f);
    if (review.problems.length || !review.result) throw Error(review.problems.join(' ') || 'Нет решения');
    const edition = last(f.office!.editions)!;
    return { f, edition, result: review.result };
  }

  // Rendering is asynchronous. No transaction stays open across generation.
  const source = await store(false, (state, files) => {
    const data = validate(state.forms);
    return { ...data, originals: [files.get(data.edition.pdf), files.get(data.edition.docx)] };
  });
  if (source.originals.some(r => !(r.result instanceof Blob) || !r.result.size))
    throw Error('Нет зарегистрированных файлов ЭЗ. Утверждение остановлено.');
  const { f, edition, result } = source;
  const registration = '№' + edition.number + ' от ' + edition.date;
  const signatures = f.office!.registration!.signatures;
  const by = actor.full_name ?? actor.email;
  const at = new Date().toISOString();
  const data = {
    form_id: id, title: f.title ?? '', field: f.field_name ?? '', version,
    content: [registration, 'Решение комиссии — ' + result, edition.text,
      'Подписи членов комиссии (демо) — ' + signatures.join(', ')].join('\n\n'),
    confirmed_by: by, confirmed_at: at,
  };
  const { generateConclusionPDFAsync, generateConclusionDOCX } = await import('./certificate');
  const [pdf, docx] = await Promise.all([generateConclusionPDFAsync(data), generateConclusionDOCX(data)]);

  return store(true, (state, files) => {
    const current = validate(state.forms);
    const item = current.f;
    if (current.edition.text !== edition.text || current.result !== result)
      throw Error('Содержание ЭЗ изменилось. Обновите карточку');
    const attach = (blob: Blob) => {
      const key = state.nextFile++;
      files.add(blob, key);
      return key;
    };
    item.conclusion = { ...item.conclusion!, status: 'confirmed', confirmed_at: at, confirmed_by: by,
      approvedCopy: { pdf: attach(pdf), docx: attach(docx), registration, signatures, result } };
    item.status = 'approved';
    item.revision = revision! + 1;
    item.updated_at = at;
    const decision = edition.opinions[0].decision;
    const action = 'ЭЗ ' + registration + ' v' + version + ' утверждено • ' + by + ' • решение ' + decision;
    (item.history ??= []).push({ actor_id: actor.id, created_at: at, action });
    state.audit.push({ actor: actor.id, form: id, at, action, approval: {
      version, number: edition.number, submission: item.version!, round: item.office!.round ?? 1, result: decision,
    } });
    return action;
  });
}
