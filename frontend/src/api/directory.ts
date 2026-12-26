import { materialTypes, materialNames } from './authorRules';
import { clauses } from './expertRules';
import { MOCK_FIELDS } from './mock';
import { demoLimits, experts, fieldRoutes, reasons, routeFor } from './secretaryRules';
import type { Account, Directory, Entry, Kind, Profile, Version } from './admin.interface';
import type { Route } from './secretary.interface';
import type { User } from '../types';

export const demoAuthors: User[] = [
  { id: 1, email: 'author@example.com', role: 'author', full_name: 'Иванов Иван Иванович' },
  { id: 2, email: 'student@example.com', role: 'author', full_name: 'Соколова Анна' },
];
const initialExperts = structuredClone(experts);
export function blankProfile(id: number): Profile {
  return { id, position: '', department: '', fields: [], absence: 'Недоступен', from: '', until: '' };
}

function seed(): Directory {
  const users: User[] = [...demoAuthors,
    { id: 3, email: 'secretary@example.com', role: 'IECC_secretary', full_name: 'Петрова Мария Олеговна' },
    { id: 4, email: 'admin@example.com', role: 'admin', full_name: 'Лебедева Дарья Ильинична' },
    ...initialExperts.map((e): User => ({
      id: e.id, email: 'expert' + e.id + '@example.com', role: 'expert', full_name: e.name,
    })),
  ];
  const entries: Entry[] = [];
  function add(kind: Kind, code: string, text: string, route?: Route) {
    entries.push({ id: entries.length + 1, kind, code, versions: [{ text, active: true, route }] });
  }
  // Existing numeric field IDs are referenced by assignments and submissions.
  MOCK_FIELDS.forEach(f => add('field', f.code!, f.name, routeFor(f.name)));
  materialTypes.forEach(t => add('material', t.code, t.name));
  reasons.forEach((text, i) => add('reason', String(i+1), text));
  Object.entries(clauses).forEach(([code,text]) => add('clause', code, text));
  for (const route of ['А','Б']) add('template', route, 'Экспертное заключение · маршрут ' + route);
  return {
    revision: 1, entries, accounts: users.map(u => ({ ...u, blocked: false })),
    profiles: initialExperts.map(e => ({
      ...blankProfile(e.id), position: 'Научный сотрудник', department: 'Исследовательский центр',
      fields: e.fields, absence: e.unavailable ? 'Отпуск' : '', substitute: e.substitute,
    })),
    routes: { А: [demoLimits.А], Б: [demoLimits.Б] },
  };
}

const initial = seed();
export const seedDirectory = () => structuredClone(initial);
export const demoAccounts: Account[] = [];
export const templates: Partial<Record<Route,string>> = {};
export const current = (entry: Entry): Version => entry.versions[entry.versions.length-1];
export function localDay(date = new Date()) {
  return [String(date.getFullYear()).padStart(4,'0'), ...[date.getMonth()+1,date.getDate()].map(n => String(n).padStart(2,'0'))].join('-');
}
export function unavailable(p: Profile, user: Account, today = localDay()) {
  if (user.blocked) return 'Заблокирован';
  if (user.role !== 'expert') return 'Роль изменена';
  return (!p.from || p.from <= today) && (!p.until || today <= p.until) ? p.absence : '';
}

// Synchronous read models for existing rule functions. Only the IndexedDB record is authoritative.
let applied = '';
export function project(d: Directory) {
  const day = localDay();
  const key = day + '/' + d.revision;
  if (key === applied) return;
  demoAccounts.splice(0, demoAccounts.length, ...d.accounts.map(a => ({...a})));
  const users = new Map(d.accounts.map(a => [a.id,a]));
  experts.splice(0, experts.length, ...d.profiles.map(p => {
    const user = users.get(p.id)!;
    const original = initialExperts.find(e => e.id === p.id);
    return { id: p.id, user: original?.user ?? p.id, chair: original?.chair, name: user.full_name!,
      fields: [...p.fields], unavailable: unavailable(p,user,day), substitute: p.substitute };
  }));
  reasons.length = materialTypes.length = MOCK_FIELDS.length = 0;
  fieldRoutes.clear();
  materialNames.clear();
  for (const code of Object.keys(clauses)) delete clauses[code];
  for (const route of ['А','Б'] as const) {
    delete templates[route];
    demoLimits[route] = { ...d.routes[route][d.routes[route].length-1] };
  }
  for (const entry of d.entries) {
    const { text, active, route } = current(entry);
    if (entry.kind === 'material') materialNames.set(entry.code,text);
    if (!active) continue;
    const { kind, id, code } = entry;
    if (kind === 'field') {
      MOCK_FIELDS.push({ id, code, name: text });
      fieldRoutes.set(text,route!);
    }
    if (kind === 'material') materialTypes.push({ code, name:text });
    if (kind === 'reason') reasons.push(text);
    if (kind === 'clause') clauses[code] = text;
    if (kind === 'template') templates[code as Route] = text;
  }
  applied = key;
}
