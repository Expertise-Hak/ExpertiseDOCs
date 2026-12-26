import { chairReview, chairs } from './chairRules';
import { approve } from './chair.mock';
import type { Form } from '../types';
import type { Assignment, ExpertApi, ReviewDraft } from './expert.interface';
import { currentCertificate } from './authorRules';
import { mockUser } from './auth';
import { ApiError } from './client';
import { clauses, formDocuments, normalize, opinionText, reviewErrors } from './expertRules';
import { store } from './mockStore';
import { assignmentIndex, disputed, hasAssignment, last, opinions, previousOpinions } from './secretaryRules';

const actor = () => mockUser('expert').id;
const sampleDocument = { id: -1, name: 'Материал для проверки.pdf', label: 'Демо PDF', type: 'material' as const };
function assigned(f: Form, expert: number) {
  return ['under_review', 'collected', 'external', 'awaiting_approvement'].includes(f.status)
    && hasAssignment(f, expert);
}

function requireForm(forms: Form[], id: number, expert: number) {
  const f = forms.find(row => row.id === id);
  if (!f || !assigned(f, expert)) throw new ApiError(403, 'FORBIDDEN', 'Нет действующего назначения');
  return f;
}

function documents(f: Form) {
  const items = formDocuments(f);
  if (f.id === 4) items.unshift(sampleDocument);
  const c = currentCertificate(f);
  if (c?.scan) items.push({ ...c.scan, label: 'Скан справки' });
  if (c?.pdf) items.push({ id: c.pdf, name: 'Справка v' + c.version + '.pdf', label: 'Авторская справка' });
  const result = last(f.office?.external)?.result;
  if (result && result.version === f.version) items.push({ id: result.file, name: result.name, label: 'Внешний ответ' });
  const edition = last(f.office?.editions);
  if (edition && f.status === 'awaiting_approvement' && edition.version === f.conclusion?.version)
    items.push({ id: edition.pdf, name: 'ЭЗ v' + edition.version + '.pdf', label: 'Итоговое заключение' });
  return items;
}

function card(f: Form, expert: number, drafts: ReviewDraft[] = [], detail = true): Assignment {
  const { office, certificates, versions, history, returns, memo, conclusion, ...form } = f;
  const round = office?.round ?? 1;
  const summary = opinions(f);
  const signed = summary.rows.find(r => r.expert === expert);
  const draft = drafts.find(d => d.expert === expert && d.form === f.id && d.version === f.version &&
    d.round === round && d.assignment === assignmentIndex(f, expert));
  const result = last(office?.external)?.result;
  const edition = last(office?.editions);
  const final = edition && f.status === 'awaiting_approvement' && edition.version === conclusion?.version &&
    edition.version === office?.registration?.version && conclusion.status === 'submitted'
    ? { number: edition.number, date: edition.date, version: edition.version, text: edition.text,
      mark: edition.marks?.find(m => m.expert === expert), disputed: disputed(f) } : undefined;
  const notice = f.status === 'external' ? 'Ожидается внешняя экспертиза' :
    final ? final.disputed ? 'Зафиксировано несогласие' : final.mark ? 'ЭЗ подписано вами' : 'Проверьте итоговое ЭЗ' :
    summary.external ? 'Требуется обработка секретарём' : summary.missing ? 'Запрошено уточнение сведений' :
    signed ? 'Мнение подписано' : draft ? 'Есть черновик' : 'Ожидается ваше мнение';
  const isChair = chairs(f, expert);
  form.previous_opinions = previousOpinions(f, isChair ? undefined : expert);
  return { id: f.id, form, round, draftAssignment: assignmentIndex(f, expert), signed, draft,
    documents: detail ? documents(f) : [], final, notice, isChair,
    commission: isChair && detail ? chairReview(f, summary) : undefined,
    externalResult: result?.version === f.version ? result?.text : undefined };
}

export const expertMock: ExpertApi = {
  list() {
    return store(false, state => {
      const expert = actor();
      return state.forms.filter(f => assigned(f, expert)).sort((a,b) => b.updated_at.localeCompare(a.updated_at))
        .map(f => card(f, expert, state.reviewDrafts, false));
    });
  },
  get(id) {
    return store(false, state => {
      const expert = actor();
      return card(requireForm(state.forms, id, expert), expert, state.reviewDrafts);
    });
  },
  async preview(id, fileId) {
    const req = await store(false, (state, files) => {
      const f = requireForm(state.forms, id, actor());
      if (!documents(f).some(item => item.id === fileId))
        throw new ApiError(403, 'FORBIDDEN', 'Нет доступа к документу');
      return fileId === sampleDocument.id ? undefined : files.get(fileId);
    });
    if (fileId === sampleDocument.id) {
      const response = await fetch(import.meta.env.BASE_URL + 'fixtures/expert-review-sample.pdf');
      if (!response.ok) throw Error('Демонстрационный PDF недоступен');
      return response.blob();
    }
    if (!(req?.result instanceof Blob)) throw Error('Документ недоступен');
    return req.result;
  },
  approve,
  execute(id, revision, cmd) {
    const expert = actor();
    return store(true, state => {
      if (actor() !== expert) throw Error('Сессия изменена');
      const f = requireForm(state.forms, id, expert);
      if (!revision || f.revision !== revision) throw new ApiError(409, 'STALE', 'Данные изменились. Обновите карточку');
      const current = card(f, expert, state.reviewDrafts);
      const now = new Date().toISOString();
      const office = f.office!;
      let action: string;
      if (cmd.kind === 'final') {
        const final = current.final;
        if (!final || final.version !== cmd.version || !current.signed) throw Error('Эта версия ЭЗ недоступна для подписи');
        if (final.mark || final.disputed) throw Error('Решение по ЭЗ уже зафиксировано');
        const reason = cmd.reason.trim();
        if (typeof cmd.agree !== 'boolean' || (!cmd.agree && !reason)) throw Error('Укажите причину несогласия');
        const edition = last(office.editions)!;
        (edition.marks ??= []).push({ expert, version: final.version, at: now, agree: cmd.agree,
          reason: cmd.agree ? '' : reason });
        if (cmd.agree) office.registration!.signatures.push(mockUser('expert').full_name!);
        action = (cmd.agree ? 'Подпись члена комиссии' : 'Несогласие члена комиссии') +
          ' • ЭЗ №' + final.number + ' v' + final.version;
      } else {
        if (cmd.kind !== 'sign' && cmd.kind !== 'draft') throw Error('Неизвестная операция');
        if (office.opinions?.some(row => row.expert === expert && row.version === f.version &&
          row.round === (office.round ?? 1) && (row.assignment ?? 0) === assignmentIndex(f, expert)) ||
          f.status !== 'under_review' || !f.version) throw Error('Мнение уже подписано или сбор завершён');
        const input = normalize(cmd.input);
        if (input.codes.some(code => !clauses[code])) throw Error('Пункт деактивирован. Обновите карточку и уточните мнение.');
        if (cmd.kind === 'sign' && cmd.preview !== undefined && opinionText(input) !== cmd.preview)
          throw Error('Формулировки изменились. Обновите карточку и проверьте текст мнения.');
        const round = office.round ?? 1;
        const assignment = assignmentIndex(f, expert);
        const drafts = state.reviewDrafts ??= [];
        if (current.draft) drafts.splice(drafts.indexOf(current.draft), 1);
        const scope = ' • заявка v' + f.version + ' • раунд ' + round + ' • назначение ' + (assignment + 1);
        if (cmd.kind === 'draft') {
          if (!input.codes.length && !input.reason && !input.decision) throw Error('Заполните черновик');
          drafts.push({ ...input, expert, assignment, round, form: id, version: f.version, updated: now });
          action = 'Сохранён черновик мнения' + scope;
        } else {
          const error = Object.values(reviewErrors(input)).find(Boolean);
          if (error) throw Error(error);
          (office.opinions ??= []).push({ expert, assignment, round, version: f.version, signed: now,
            review: input, wording: { ...clauses }, decision: input.decision, text: opinionText(input) });
          const summary = opinions(f);
          if (summary.ready) f.status = 'collected';
          action = 'Подписано мнение' + scope + (summary.ready ? ' • заключения собраны' :
            summary.external ? ' • требуется дополнительная экспертиза' :
            summary.missing ? ' • недостаточно сведений' : '');
        }
      }
      f.revision++;
      if (cmd.kind !== 'draft') {
        f.updated_at = now;
        (f.history ??= []).push({ actor_id: expert, action, created_at: now });
      }
      state.audit.push({ actor: expert, action, at: now, form: id });
      return card(f, expert, state.reviewDrafts);
    });
  },
};
