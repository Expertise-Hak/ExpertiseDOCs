import type { Form } from '../types';
import { roles, type Account, type AuditRow, type Change, type Directory, type Filters, type Profile } from './admin.interface';
import { current, localDay } from './directory';
import { last } from './secretaryRules';
import { dateError, emailError } from './validation';

export function workload(forms: Form[]) {
  const loads: Record<number,number> = {};
  for (const f of forms) {
    if (!['under_review','external','collected','awaiting_approvement'].includes(f.status)) continue;
    for (const id of last(f.office?.teams)?.members ?? []) loads[id] = (loads[id] ?? 0) + 1;
  }
  return loads;
}
export function period(from: string, until: string, required = false) {
  return {
    from: dateError(from, required),
    until: dateError(until, required) || (!dateError(from) && until && until < from ? 'Конец периода раньше начала' : ''),
  };
}

export function profileErrors(p: Profile, d: Directory) {
  const dated = p.absence === 'Отпуск' || p.absence === 'Командировка';
  return {
    position: p.position.trim() ? '' : 'Укажите должность',
    department: p.department.trim() ? '' : 'Укажите подразделение',
    fields: !p.fields.length || new Set(p.fields).size !== p.fields.length ||
      p.fields.some(id => !d.entries.some(e => e.id === id && e.kind === 'field' && current(e).active))
      ? 'Выберите действующие направления без повторов' : '',
    substitute: p.substitute !== undefined && (p.substitute === p.id ||
      !d.accounts.some(a => a.id === p.substitute && a.role === 'expert')) ? 'Выберите другого эксперта' : '',
    absence: !['','Отпуск','Командировка','Недоступен'].includes(p.absence) ||
      (!dated && (p.from || p.until)) ? 'Проверьте вид отсутствия' : '',
    ...period(p.from,p.until,dated),
  };
}
export function changeErrors(cmd: Change, d: Directory): Record<string,string> {
  const role = 'role' in cmd && !Object.keys(roles).includes(cmd.role) ? 'Выберите роль' : '';
  switch (cmd.kind) {
    case 'create': {
      const email = cmd.email.trim().toLowerCase();
      return { role, name: cmd.name.trim() ? '' : 'Укажите ФИО',
        email: emailError(email) || (['blocked@example.com','norole@example.com'].includes(email) ||
          d.accounts.some(a => a.email === email) ? 'Адрес уже занят' : '') };
    }
    case 'access':
      return { role: role || (typeof cmd.blocked !== 'boolean' ? 'Проверьте статус' : '') };
    case 'profile': return profileErrors(cmd.value,d);
    case 'route': {
      const {minimum, quorum} = cmd.value;
      return { route: ['А','Б'].includes(cmd.route) ? '' : 'Неизвестный маршрут',
        minimum: Number.isSafeInteger(minimum) && minimum >= 1 ? '' : 'Укажите целое число от 1',
        quorum: Number.isSafeInteger(quorum) && quorum >= 1 && quorum <= minimum ? '' :
          'Кворум должен быть целым числом от 1 до минимального состава' };
    }
    case 'entry': {
      const text = cmd.value.text.trim().toLowerCase();
      const duplicate = !['clause','template'].includes(cmd.group) && d.entries.some(e =>
        e.id !== cmd.id && e.kind === cmd.group && current(e).text.toLowerCase() === text);
      return { text: !text ? 'Заполните значение' : duplicate ? 'Такое значение уже есть' : '',
        active: typeof cmd.value.active !== 'boolean' ? 'Проверьте состояние' : '' };
    }
    default: throw Error('Недопустимое действие');
  }
}
export function filterAudit(rows: AuditRow[], f: Filters) {
  const error = Object.values(period(f.from, f.until)).find(Boolean);
  if (error) throw Error(error);
  const object = f.object.trim().toLowerCase();
  return rows.filter(r => {
    if (f.actor && String(r.actor) !== f.actor || f.action && r.action !== f.action ||
      object && !r.object.toLowerCase().includes(object)) return false;
    if (!f.from && !f.until) return true;
    const day = localDay(new Date(r.at));
    return (!f.from || day >= f.from) && (!f.until || day <= f.until);
  });
}
export function filterAccounts(accounts: Account[], search:string, role:string, status:string) {
  const q = search.trim().toLowerCase();
  return accounts.filter(a => (!role || a.role === role) && (!status || status === (a.blocked ? 'blocked' : 'active')) &&
    (!q || [a.full_name,a.email].some(s => s?.toLowerCase().includes(q))));
}
