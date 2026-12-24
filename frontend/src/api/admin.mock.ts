import { mockUser } from './auth';
import { store, type State } from './mockStore';
import { blankProfile, current } from './directory';
import { changeErrors, workload, filterAudit } from './adminRules';
import { kinds, roles, type AdminApi, type Change, type AuditRow } from './admin.interface';
import { last } from './secretaryRules';

// Never return the application's history, notification payloads, names of files or approval text.
const actions = ['Вход','Создан черновик','Новая экспертиза','Изменения сохранены','Сформирована справка',
  'Зафиксировано подписание справки','Материал Word','Скан справки','Русский реферат','На проверке',
  'Повторная подача','Заявка отозвана','Сохранена проверка комплекта','Возвращена на доработку',
  'Принята заявка','Направление','Назначена комиссия','Изменён состав комиссии','Сохранён черновик мнения',
  'Подписано мнение','Подпись члена комиссии','Несогласие члена комиссии','Зарегистрировано ЭЗ',
  'Дополнительная экспертиза','СЗ','Внешняя отправка','Внешний ответ','Получен внешний ответ',
  'Утверждённое ЭЗ передано в архив','Ручная выдача','Передача скана','Не удалось передать скан'];

function journal(state: State): AuditRow[] {
  const people = new Map(state.directory.accounts.map(a => [a.id, a.full_name + ' · №' + a.id]));
  return state.audit.map(e => ({
    at:e.at, actor:e.actor, user:people.get(e.actor) ?? '№' + e.actor,
    action: e.object ? e.action : e.approval ? 'Утверждено ЭЗ' :
      actions.find(name => e.action.startsWith(name)) ?? 'Изменение заявки',
    object:e.object ?? (e.form ? 'Заявка №' + e.form : 'Пользователь №' + e.actor),
    ip:'127.0.0.1',
  })).reverse();
}

function apply(state: State, cmd: Change, actor: number) {
  const d = state.directory;
  const error = Object.values(changeErrors(cmd,d)).find(Boolean);
  if (error) throw Error(error);
  const at = new Date().toISOString();
  function log(action: string, object: string) { state.audit.push({at, actor, action, object}); }
  switch (cmd.kind) {
    case 'create': {
      const id = d.accounts.reduce((max,a) => Math.max(max,a.id),0)+1;
      d.accounts.push({ id, role:cmd.role, email:cmd.email.trim().toLowerCase(), full_name:cmd.name.trim(), blocked:false });
      if (cmd.role === 'expert') d.profiles.push(blankProfile(id));
      log('Создан пользователь · ' + roles[cmd.role], 'Пользователь №' + id);
      break;
    }
    case 'access': {
      const account = d.accounts.find(a => a.id === cmd.id);
      if (!account) throw Error('Пользователь не найден');
      if (account.blocked === cmd.blocked && account.role === cmd.role) throw Error('Доступ не изменился');
      if ((cmd.blocked || cmd.role !== 'admin') && !d.accounts.some(a => a.id !== cmd.id && a.role === 'admin' && !a.blocked))
        throw Error('Нельзя лишить систему последнего активного администратора');
      if (account.role === 'expert' && (cmd.role !== 'expert' || cmd.blocked) && workload(state.forms)[cmd.id] && cmd.confirmed !== true)
        throw Error('Есть активные назначения. Обновите список и подтвердите необходимость замены эксперта.');
      if (cmd.role === 'expert' && !d.profiles.some(p => p.id === cmd.id)) d.profiles.push(blankProfile(cmd.id));
      const object = 'Пользователь №' + cmd.id;
      if (account.role !== cmd.role) log('Смена роли · ' + roles[account.role] + ' → ' + roles[cmd.role], object);
      if (account.blocked !== cmd.blocked) log(cmd.blocked ? 'Блокировка' : 'Разблокировка', object);
      account.role = cmd.role;
      account.blocked = cmd.blocked;
      break;
    }
    case 'profile': {
      const p = cmd.value;
      const i = d.profiles.findIndex(old => old.id === p.id);
      if (i < 0 || !d.accounts.some(a => a.id === p.id && a.role === 'expert')) throw Error('Эксперт не найден');
      d.profiles[i] = { id:p.id, position:p.position.trim(), department:p.department.trim(), fields:[...p.fields],
        absence:p.absence, from:p.from, until:p.until, substitute:p.substitute };
      log('Изменён профиль эксперта', 'Эксперт №' + p.id);
      break;
    }
    case 'route': {
      const rows = d.routes[cmd.route];
      const { minimum, quorum } = cmd.value;
      if (last(rows)?.minimum === minimum && last(rows)?.quorum === quorum) throw Error('Параметры не изменились');
      rows.push({minimum, quorum});
      log('Изменены параметры маршрута', 'Маршрут ' + cmd.route + ' v' + rows.length);
      break;
    }
    case 'entry': {
      let entry = d.entries.find(e => e.id === cmd.id && e.kind === cmd.group);
      if (!entry) {
        if (cmd.id !== undefined || !['material','field','reason'].includes(cmd.group)) throw Error('Недопустимая запись');
        const id = d.entries.reduce((max,e) => Math.max(max,e.id),0)+1;
        entry = { id, kind:cmd.group, code:'custom-'+id, versions:[] };
        d.entries.push(entry);
      }
      const prev = current(entry);
      const text = cmd.value.text.trim();
      const active = cmd.value.active;
      if (prev?.text === text && prev.active === active) throw Error('Запись не изменилась');
      const route = entry.kind === 'field' ? entry.code === 'robotics' ? 'А' : 'Б' : undefined;
      entry.versions.push({ text, active, route });
      log(active ? 'Новая версия справочника' : 'Деактивация записи',
        kinds[entry.kind] + ' №' + entry.id + ' v' + entry.versions.length);
      break;
    }
  }
  d.revision++;
}

export const adminMock: AdminApi = {
  get: () => store(false, state => {
    mockUser('admin');
    return { ...state.directory, loads:workload(state.forms), audit:journal(state) };
  }),
  async execute(revision, cmd) {
    await store(true, state => {
      const actor = mockUser('admin');
      if (revision !== state.directory.revision) throw Error('Данные изменились. Обновите список перед сохранением.');
      apply(state,cmd,actor.id);
    });
    if (cmd.kind === 'access') {
      window.dispatchEvent(new Event('demo-access'));
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel('demo-access');
        channel.postMessage(cmd.id);
        channel.close();
      }
    }
  },
  async exportAudit(filters, format) {
    const { exportRows } = await import('./auditExport');
    const rows = await store(false, state => {
      mockUser('admin');
      return filterAudit(journal(state),filters);
    });
    return exportRows(rows,format);
  },
};
