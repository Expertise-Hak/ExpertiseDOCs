import { validOpinion } from './expertRules';
import { allStudents, approved, detailsError, draftOf, packageError } from './authorRules';
import type { Form } from '../types';
import type { Check, Route, Limits, Team, Opinion } from './secretary.interface';

export const reasons = ['Неполный комплект документов', 'Ошибка в авторской справке',
  'Несовпадение сведений', 'Нечитаемый файл', 'Недостаточно сведений', 'Нарушение срока подачи'];
export const demoLimits: Record<Route, Limits> = {
  А: { minimum: 3, quorum: 2 },
  Б: { minimum: 3, quorum: 2 },
};

export function checks(f: Form) {
  const items = {
    word: 'Материал Word открывается и читается',
    scan: 'Скан справки читается и содержит подписи',
    title: 'Названия материала и справки совпадают',
    format: 'Вид материала, язык и число печатных листов сверены',
    people: 'ФИО автора, соавторов и сведения о редакторе сверены',
    affiliation: 'Аффилиация и контакт автора проверены',
    ...(!['ru','русский','russian'].includes((f.language || 'ru').trim().toLowerCase()) ? { abstract: 'Русский реферат содержит перевод заголовка и инициалы всех авторов' } : {}),
    ...((f.all_authors_are_students ?? allStudents(draftOf(f))) ? { students: 'Есть подписи обучающегося и научного руководителя' } : {}),
  };
  return Object.entries(items);
}

export const last = <T>(items?: T[]) => items?.[items.length - 1];

export function acceptanceError(f: Form, check: Pick<Check,'marks'|'version'> | undefined = last(f.office?.checks)) {
  if (!['submitted','values_check'].includes(f.status)) return 'Приём недоступен в текущем статусе';
  if (!f.submitted_at || !f.version) return 'Нет зафиксированной подачи';
  const issue = detailsError(draftOf(f), true) || packageError(f);
  if (issue) return 'Неполная заявка. Замечание для автора: ' + issue;
  if (!check || check.version !== f.version || checks(f).some(([key]) => check.marks[key] !== true))
    return 'Завершите чек-лист текущей версии заявки';
  return '';
}

export const fieldRoutes = new Map<string, Route>();
export function routeFor(field: string): Route {
  return fieldRoutes.get(field) ?? (field === 'Математическая робототехника' ? 'А' : 'Б');
}

interface Expert {
  id: number;
  name: string;
  fields: number[];
  chair?: boolean;
  substitute?: number;
  unavailable?: string;
  user?: number;
}

// Demo registry. Stable IDs are distinct from user IDs.
export const experts: Expert[] = [
  { id: 11, name: 'Орлова Вера Игоревна', fields: [1,2,3,4], chair: true },
  { id: 12, name: 'Котов Павел Иванович', fields: [1,2,3,4] },
  { id: 13, name: 'Фомина Алла Андреевна', fields: [1,2,3,4], unavailable: 'Отпуск', substitute: 14 },
  { id: 14, name: 'Яковлев Артём Олегович', fields: [1,2,3,4] },
  { id: 15, name: 'Белова Анна Львовна', fields: [1,2,3,4], chair: true },
  { id: 16, name: 'Иванов Иван Иванович', fields: [1,2], user: 1 },
  { id: 17, name: 'Соколов Пётр Максимович', fields: [1,2] },
  { id: 18, name: 'Миронова Ольга Олеговна', fields: [3,4] },
];
export const expertName = (id: number) => experts.find(x => x.id === id)?.name ?? 'Неизвестный эксперт';

function canonical(value: string) {
  return value.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z-]+/g, ' ').trim().split(' ');
}

export function exclusion(f: Form, e: Expert, assigned = false) {
  if (!assigned && e.unavailable) return e.unavailable;
  if (!f.field_id || (!assigned && !e.fields.includes(f.field_id))) return 'Другое направление';
  const people = [f.author_name, f.editor, ...f.coauthors.map(c => c.full_name)];
  const [lastName, first, middle] = canonical(e.name);
  if (e.user === f.author_id || people.some(person => {
    if (!person) return false;
    const tokens = canonical(person);
    if (!tokens.includes(lastName)) return false;
    const names = tokens.filter(t => t !== lastName);
    return !names.length || (first?.startsWith(names[0]) && (!names[1] || middle?.startsWith(names[1])));
  })) return 'Конфликт интересов';
  return '';
}

export function suggest(f: Form, minimum: number) {
  const choices = experts.map(e => e.unavailable ? experts.find(x => x.id === e.substitute) : e)
    .filter((e): e is Expert => !!e && !exclusion(f, e));
  const chair = choices.find(e => e.chair)?.id ?? 0;
  const members = [...new Set([chair, ...choices.map(e => e.id)])].filter(Boolean).slice(0, minimum);
  return { members, chair };
}

export function teamError(f: Form, team: Omit<Team, 'at'>, repeat = false) {
  const { members, chair, minimum, quorum } = team;
  if (!Number.isInteger(minimum) || !Number.isInteger(quorum) || quorum < 1 || minimum < quorum)
    return 'Кворум должен быть от 1 до минимального состава';
  if (new Set(members).size !== members.length) return 'Повторное назначение эксперта';
  if (members.length < minimum) return 'Недостаточно экспертов';
  for (const id of members) {
    const expert = experts.find(x => x.id === id);
    if (!expert) return 'Эксперт не найден';
    const reason = exclusion(f, expert);
    if (reason) return expert.name + ' — ' + reason;
  }
  if (!members.includes(chair) || !experts.find(x => x.id === chair)?.chair) return 'Выберите председателя из состава комиссии';
  const previous = last(f.office?.teams);
  if (previous && members.length < previous.members.length) return 'Выберите замену выбывающему эксперту';
  if (!repeat && previous && previous.chair === chair && members.length === previous.members.length &&
      members.every(id => previous.members.includes(id))) return 'Состав не изменился';
  return '';
}

export function hasAssignment(f: Form, expert: number) {
  return !!last(f.office?.teams)?.members.includes(expert);
}

// A returning member starts a new assignment. Continuous membership survives other replacements.
export function assignmentIndex(f: Form, expert: number) {
  const teams = f.office?.teams ?? [];
  let i = teams.length;
  while (i > 0 && teams[i - 1].members.includes(expert)) i--;
  return i;
}

export function disputed(f: Form) {
  const edition = last(f.office?.editions);
  return f.status === 'awaiting_approvement' && !!edition &&
    edition.version === f.office?.registration?.version && !!edition.marks?.some(m => !m.agree);
}

export function previousOpinions(f: Form, expert?: number): Form['previous_opinions'] {
  return (f.office?.opinions ?? [])
    .filter(row => row.version < (f.version ?? 0) && (expert === undefined || row.expert === expert))
    .reverse().map(row => ({
      submission_version: row.version, version: row.round, recorded_at: row.signed,
      opinion: { author: expertName(row.expert), reason: row.text, decision: row.decision,
        missing: '', wording: row.wording ?? {} },
    }));
}

export function opinions(f: Form) {
  const team = last(f.office?.teams);
  const signed = new Map<number, Opinion>();
  const duplicates = new Set<number>();
  const invalid = new Set<number>();
  for (const row of f.office?.opinions ?? []) {
    if (hasAssignment(f, row.expert) && row.version === f.version && row.round === (f.office?.round ?? 1)
      && (row.assignment ?? 0) === assignmentIndex(f, row.expert)
      && Number.isFinite(Date.parse(row.signed)) && row.text.trim() && row.decision.trim()) {
      if (!validOpinion(row)) invalid.add(row.expert);
      if (signed.has(row.expert)) duplicates.add(row.expert);
      signed.set(row.expert, row);
    }
  }
  // Conflicting records must not silently overwrite each other in the quorum count.
  for (const id of duplicates) signed.delete(id);
  for (const id of invalid) signed.delete(id);
  const rows = [...signed.values()];
  const decisions = new Set(rows.map(r => r.decision));
  const missing = decisions.has('Ж');
  const restrictions = new Set(rows.filter(r => r.decision !== 'Ж').map(r =>
    r.review?.codes.filter(c => !['А','Б'].includes(c)).join('') ?? (r.decision === 'А' ? '' : r.decision)));
  const disagreement = restrictions.size > 1 || rows.some(r => r.review?.codes.includes('Д')) ||
    decisions.has('Д') || [...decisions].filter(value => value !== 'Ж').length > 1;
  const external = disputed(f) || disagreement;
  const quorum = !!team && Number.isInteger(team.quorum) && team.quorum > 0 && rows.length >= team.quorum;
  const complete = !!team && rows.length === team.members.length && quorum;
  const ready = complete && !external && !missing && decisions.size === 1 &&
    !f.office?.external?.some(e => !e.result);
  return { rows, missing, external, ready, complete, quorum, duplicates, invalid, disagreement };
}

export function registered(f: Form) {
  const reg = f.office?.registration;
  return approved(f) && !!reg?.number && !!reg.date && reg.version === f.conclusion?.version &&
    !!reg.signatures.length;
}

export function registryCsv(rows: Form[]) {
  const quote = (value: string) => '"' + (/^\s*[=+@-]/.test(value) ? "'" : '') + value.replace(/"/g, '""') + '"';
  const table = [['Заявка','Номер ЭЗ','Регистрация','Версия','Утвердил','Дата утверждения','Подписи','Архив','Хранить до','Выдача']];
  for (const f of rows.filter(registered)) {
    const reg = f.office!.registration!;
    table.push([String(f.id), reg.number, reg.date, String(f.conclusion!.version), f.conclusion!.confirmed_by!,
      f.conclusion!.confirmed_at!, reg.signatures.join(', '), f.office?.archive?.at ?? '',
      f.office?.archive?.until ?? '', f.delivery ?? '']);
  }
  return new Blob(['\uFEFF', table.map(row => row.map(quote).join(';')).join('\r\n')], {type:'text/csv;charset=utf-8'});
}
