import type { Role, User } from '../types';
import type { Limits, Route } from './secretary.interface';

export const roles: Record<Role,string> = {
  author: 'Автор', IECC_secretary: 'Секретарь КВЭК', expert: 'Эксперт', admin: 'Администратор',
};
export const kinds = {
  material: 'Виды материала', field: 'Направления', reason: 'Причины возврата',
  clause: 'Формулировки А–Ж', template: 'Шаблоны ЭЗ',
};
export type Kind = keyof typeof kinds;
export interface Account extends User { blocked: boolean; lastLogin?: string }
export interface Profile {
  id: number;
  position: string;
  department: string;
  fields: number[];
  absence: '' | 'Отпуск' | 'Командировка' | 'Недоступен';
  from: string;
  until: string;
  substitute?: number;
}
export interface Version { text: string; active: boolean; route?: Route }
export interface Entry { id: number; kind: Kind; code: string; versions: Version[] }
export interface Directory {
  revision: number;
  accounts: Account[];
  profiles: Profile[];
  entries: Entry[];
  routes: Record<Route, Limits[]>;
}
export type Change =
  | { kind: 'create'; name: string; email: string; role: Role }
  | { kind: 'access'; id: number; role: Role; blocked: boolean; confirmed?: boolean }
  | { kind: 'profile'; value: Profile }
  | { kind: 'entry'; group: Kind; id?: number; value: Version }
  | { kind: 'route'; route: Route; value: Limits };

export interface AuditRow { at: string; actor: number; user: string; action: string; object: string; ip: string }
export interface Filters { from: string; until: string; actor: string; action: string; object: string }
export interface AdminView extends Directory {
  loads: Record<number,number>;
  audit: AuditRow[];
}
export interface AdminApi {
  get(): Promise<AdminView>;
  execute(revision: number, change: Change): Promise<void>;
  exportAudit(filters: Filters, format: 'csv'|'xlsx'): Promise<Blob>;
}
