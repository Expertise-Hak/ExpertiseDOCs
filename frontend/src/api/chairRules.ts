import type { Form } from '../types';
import type { Opinion } from './secretary.interface';
import { originalClauses, decisions, validOpinion } from './expertRules';
import { experts, exclusion, expertName, last, opinions } from './secretaryRules';
import { dateError } from './validation';

export function chairs(f: Form, expert: number) {
  const team = last(f.office?.teams);
  const member = experts.find(e => e.id === expert);
  return !!member?.chair && team?.chair === expert && team.members.includes(expert) && !exclusion(f, member, true);
}

export function outcome(row: Opinion) {
  if (!row.review) return row.text;
  return [decisions[row.decision], ...row.review.codes.filter(code => ['В','Г','Е'].includes(code))
    .map(code => (row.wording ?? originalClauses)[code])].join('. ');
}

// Shared by the read-only panel and the final transaction. The caller checks chair authority.
export function chairReview(f: Form, summary = opinions(f)) {
  const office = f.office!;
  const team = last(office.teams)!;
  const reg = office.registration;
  const edition = last(office.editions);
  const final = f.conclusion;
  const pending = f.status === 'awaiting_approvement';
  const marks = pending && edition ? edition.marks ?? [] : [];
  const problems: string[] = [];
  const members = team.members.map(id => ({
    id, name: expertName(id), chair: team.chair === id,
    opinion: summary.rows.find(r => r.expert === id),
    mark: marks.find(m => m.expert === id && m.version === edition?.version),
  }));
  const size = members.length;
  const unanimous = summary.complete && !summary.disagreement && !summary.missing;
  const signatures = members.filter(m => m.mark?.agree === true && Number.isFinite(Date.parse(m.mark.at)));
  if (new Set(team.members).size !== size || !Number.isInteger(team.minimum) || size < team.minimum ||
      team.minimum < team.quorum || members.some(m => {
        const expert = experts.find(e => e.id === m.id);
        return !expert || exclusion(f, expert, true);
      })) problems.push('Проверьте состав комиссии и допустимость назначений.');
  if (!summary.quorum) problems.push('Кворум не достигнут.');
  if (summary.duplicates.size) problems.push('Обнаружены дубли мнений одного участника.');
  if (summary.rows.length !== size) problems.push('Не все участники подписали действующие мнения.');
  if (summary.missing) problems.push('По пункту Ж недостаточно сведений.');
  if (summary.disagreement) problems.push('Не разрешено разногласие или требуется дополнительная экспертиза.');
  if (summary.invalid.size) problems.push('Нарушена целостность подписанного мнения.');
  const external = office.external ?? [];
  if (external.some(e => !e.sent || !e.result || e.result.version !== f.version || !e.result.text.trim() ||
    !e.result.file) || external.length + 1 !== (office.round ?? 1))
    problems.push('Внешняя экспертиза не завершена для этой подачи.');
  if (!f.version || !Number.isInteger(f.version) || f.version < 1) problems.push('Нет подтверждённой версии подачи.');
  if (!pending) problems.push('Утверждать можно только зарегистрированное ЭЗ на подписании.');
  else {
    if (!edition || !reg || !final || final.status !== 'submitted' || final.confirmed_at || final.confirmed_by ||
        !final.content.trim() || !reg.number.trim() || dateError(reg.date) || !edition.pdf || !edition.docx ||
        !Number.isInteger(reg.version) || reg.version < 1 || reg.version !== edition.version ||
        final.version !== edition.version || edition.text !== final.content ||
        reg.number !== edition.number || reg.date !== edition.date)
      problems.push('Регистрация, версия или содержание ЭЗ не совпадают.');
    if (!edition || edition.opinions.length !== summary.rows.length ||
        summary.rows.some(row => !edition.opinions.some(saved =>
          saved.expert === row.expert && saved.version === row.version && saved.round === row.round &&
          saved.assignment === row.assignment && saved.signed === row.signed && saved.decision === row.decision &&
          saved.text === row.text && validOpinion(saved))))
      problems.push('Состав мнений изменился после регистрации ЭЗ.');
    if (marks.some(m => !m.agree)) problems.push('Есть несогласие с этой версией ЭЗ.');
    // Demo convention only. Membership and quorum are not a signature policy.
    if (signatures.length !== size || marks.length !== size || reg?.signatures.length !== size ||
        signatures.some(m => !reg?.signatures.includes(m.name)))
      problems.push('Нужны отдельные подписи всех членов комиссии по текущей версии ЭЗ.');
  }
  return {
    members, minimum: team.minimum, quorum: team.quorum, hasQuorum: summary.quorum,
    count: summary.rows.length, unanimous, signatures: signatures.length, problems,
    result: unanimous && summary.rows.length ? outcome(summary.rows[0]) : undefined,
    external: external.map(e => ({ reason: e.reason, sent: e.sent, result: e.result?.text, at: e.result?.at })),
  };
}

export type ChairReview = ReturnType<typeof chairReview>;
