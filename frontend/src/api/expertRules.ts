import type { Opinion } from './secretary.interface';
import type { Attachment, ReviewInput } from './expert.interface';
import { fileLabels } from './download';
import type { Form } from '../types';

// Краткие формулировки приложения А из BUSINESS_RULES. Полный шаблон требует согласования.
export const clauses: Record<string, string> = {
  А: 'Государственной тайны нет. Материалы не подлежат засекречиванию.',
  Б: 'Сведений из списков контролируемых товаров и технологий нет. Лицензия ФСТЭК не требуется.',
  В: 'Есть государственная, служебная или коммерческая тайна. Публикация запрещена.',
  Г: 'Есть контролируемые сведения. Нужна лицензия ФСТЭК или разрешение Комиссии по экспортному контролю.',
  Д: 'Нужна дополнительная экспертиза во внешней организации или во ФСТЭК России.',
  Е: 'Возможен объект интеллектуальной собственности. Нужна предварительная патентная заявка.',
  Ж: 'Недостаточно сведений. Необходимы дополнительные сведения или возврат автору.',
};

export const originalClauses = { ...clauses };
export const decisions: Record<string, string> = {
  А: 'Возможна открытая публикация',
  В: 'Запретить публикацию',
  Г: 'Требуется лицензия или разрешение',
  Д: 'Запросить дополнительную экспертизу',
  Е: 'Требуется патентная заявка',
  Ж: 'Запросить недостающие сведения',
};

export function normalize(input: ReviewInput): ReviewInput {
  if (!Array.isArray(input.codes) || input.codes.some(c => !Object.keys(originalClauses).includes(c)) ||
    (input.decision !== '' && !Object.keys(decisions).includes(input.decision)))
    throw Error('Проверьте формулировки и решение');
  const codes = Object.keys(originalClauses).filter(code => input.codes.includes(code));
  return { codes, decision: input.decision, reason: input.reason.trim(),
    missing: codes.includes('Ж') ? input.missing.trim() : '' };
}

export function reviewErrors(input: ReviewInput) {
  const { codes, decision, reason, missing } = normalize(input);
  const has = (code: string) => codes.includes(code);
  const conflict = (has('Б') && has('Г')) || (has('А') && has('В')) ||
    (has('Ж') && codes.some(c => ['В','Г','Д','Е'].includes(c)));
  let issue = '';
  if (!decision) issue = 'Укажите ваше решение';
  else if (decision === 'А' && codes.some(c => c !== 'А' && c !== 'Б'))
    issue = 'Нельзя разрешить публикацию без учёта ограничений';
  else if (decision !== 'А' && !has(decision)) issue = 'Решение должно соответствовать выбранным пунктам';
  else if (has('В') && decision !== 'В') issue = 'Пункт В запрещает публикацию';
  else if (has('Ж') && decision !== 'Ж') issue = 'Укажите необходимость уточнения';
  else if (has('Д') && !has('В') && decision !== 'Д') issue = 'Укажите необходимость дополнительной экспертизы';
  return {
    codes: !codes.length ? 'Выберите хотя бы один пункт' :
      conflict ? 'Сочетание требует согласования. Можно сохранить черновик.' : '',
    decision: issue,
    reason: !reason ? 'Обоснуйте решение' : '',
    missing: has('Ж') && !missing ? 'Перечислите недостающие сведения' : '',
  };
}

export function opinionText(input: ReviewInput, wording = clauses) {
  const { codes, decision, reason, missing } = normalize(input);
  return [...codes.map(code => code + ' — ' + (wording[code] ?? 'Пункт деактивирован')),
    decision && !reviewErrors(input).decision && 'Решение — ' + decisions[decision], reason && 'Обоснование — ' + reason,
    missing && 'Недостающие сведения — ' + missing].filter(Boolean).join('\n');
}

// Preserve the signed wording. Earlier demo examples have no structured review.
export function validOpinion(row: Opinion) {
  if (!row.review) return Object.keys(originalClauses).includes(row.decision);
  try {
    return row.review.decision === row.decision && !Object.values(reviewErrors(row.review)).some(Boolean)
      && opinionText(row.review, row.wording ?? originalClauses) === row.text;
  } catch { return false; }
}

export function formDocuments(f: Form): Attachment[] {
  return f.files.map(({id, name, type, size}) => ({ id, name, size, type, label: fileLabels[type] || 'Документ' }));
}
