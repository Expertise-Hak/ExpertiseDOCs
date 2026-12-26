import { useEffect, useState } from 'react';
import { apiRequest } from '../api/client';
import { Table } from './RegistryTable';
import { AdminDialog, allAccounts, useAdminRows } from './AdminControls';

const statuses = { available: 'Доступен', vacation: 'Отпуск', business_trip: 'Командировка', inactive: 'Недоступен' };
type Account = { id: number; full_name: string; email: string; role: string; status: string };
type Direction = { id: number; name: string; is_active: boolean };
interface Expert {
  id: number; user_id: number; full_name: string; email: string;
  subdivision: string; work_position: string; fields: Direction[];
  status: keyof typeof statuses; availability?: string; user_status: string; user_role?: string | null; substitute: number | null;
  absence_from: string | null; absence_to: string | null; load: number; warning: string | null;
}

function available(expert: Expert) {
  const today = new Date().toLocaleDateString('sv-SE');
  return expert.user_status === 'active' && (expert.user_role === undefined || expert.user_role === 'expert') &&
    expert.status === 'available' && (expert.availability === undefined || expert.availability === 'ready') &&
    !(expert.absence_from && expert.absence_from <= today && (!expert.absence_to || today <= expert.absence_to));
}

function ExpertEditor({ current, experts, close, saved }: {
  current?: Expert; experts: Expert[]; close: () => void; saved: () => void;
}) {
  const [users, setUsers] = useState<Account[]>();
  const [error, fail] = useState('');
  const directions = useAdminRows<Direction>('/admin/fields');
  const [status, setStatus] = useState(current?.status ?? 'available');
  const [from, setFrom] = useState(current?.absence_from ?? '');
  const [to, setTo] = useState(current?.absence_to ?? '');
  const [substitute, choose] = useState(current?.substitute ?? 0);
  useEffect(() => {
    if (current) return;
    const controller = new AbortController();
    allAccounts<Account>(controller.signal).then(rows => {
      const known = new Set(experts.map(e => e.user_id));
      setUsers(rows.filter(u => u.role === 'expert' && u.status === 'active' && !known.has(u.id)));
    }).catch(e => { if (!controller.signal.aborted) fail(e.message); });
    return () => controller.abort();
  }, [current, experts]);

  const invalid = substitute > 0 && !experts.some(e => e.id === substitute && available(e));
  const existing = current?.fields.map(field => field.id) ?? [];
  async function save(values: FormData) {
    const position = String(values.get('position')).trim();
    const department = String(values.get('department')).trim();
    if (!position || !department) throw Error('Укажите должность и подразделение.');
    const fields = values.getAll('direction').map(Number);
    const active = existing.filter(id => directions.rows.some(d => d.id === id && d.is_active));
    const changed = !current || fields.length !== active.length || fields.some(id => !active.includes(id));
    if (from && !to && current?.absence_to) throw Error('Для перехода на бессрочное отсутствие сначала снимите период и сохраните профиль.');
    const data = {
      ...(!current && { user_id: Number(values.get('user')) }),
      ...(changed && { fields }),
      ...(position !== current?.work_position && { work_position: position }),
      ...(department !== current?.subdivision && { subdivision: department }),
      ...(status !== current?.status && { status }),
      ...(substitute !== (current?.substitute ?? 0) && (substitute ? { substitute } : { clear_substitute: true })),
      ...((from !== (current?.absence_from || '') || to !== (current?.absence_to || '')) &&
        (from ? { absence_from: from, ...(to && { absence_to: to }) } : { clear_absence: true })),
    };
    if (!Object.keys(data).length) { close(); return; }
    await apiRequest('/admin/experts' + (current ? '/' + current.id : ''), {
      method: current ? 'PATCH' : 'POST', body: JSON.stringify(data),
    });
    saved();
  }
  return <AdminDialog title={current ? 'Профиль эксперта' : 'Новый эксперт'} close={close} save={save}
    disabled={!!directions.status || (!current && !users?.length) || invalid}>
    {current ? <strong>{current.full_name} · {current.email}</strong> :
      error ? <p role="alert">{error}</p> : !users ? <p role="status">Загрузка пользователей…</p> :
      !users.length ? <p>Нет пользователей без профиля. Сначала назначьте роль эксперта в разделе «Пользователи».</p> :
      <label className="form-row">Учётная запись<select required name="user" defaultValue="">
        <option value="">Выберите эксперта</option>
        {users.map(u => <option key={u.id} value={u.id}>{u.full_name} · {u.email}</option>)}
      </select></label>}
    <div className="admin-pair">
      <label className="form-row">Должность<input name="position" required maxLength={255} defaultValue={current?.work_position} /></label>
      <label className="form-row">Подразделение<input name="department" required maxLength={255} defaultValue={current?.subdivision} /></label>
    </div>
    <div className="admin-pair">
      <label className="form-row">Статус эксперта<select value={status} onChange={e => setStatus(e.target.value as Expert['status'])}>
        {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label className="form-row">Замещающий эксперт<select value={substitute} onChange={e => choose(Number(e.target.value))}>
        <option value="0">Не назначен</option>
        {experts.filter(e => e.id !== current?.id && (e.id === current?.substitute || available(e))).map(e =>
          <option key={e.id} value={e.id} disabled={!available(e)}>{e.full_name} · {e.subdivision}{!available(e) && ' (недоступен)'}</option>)}
      </select></label>
    </div>
    {invalid && <p role="alert">Указанный замещающий недоступен. Измените выбор.</p>}
    <div className="admin-pair">
      <label className="form-row">Начало отсутствия<input type="date" value={from} required={!!to} onChange={e => setFrom(e.target.value)} /></label>
      <label className="form-row">Конец отсутствия<input type="date" min={from} value={to} onChange={e => setTo(e.target.value)} /></label>
    </div>
    <small>Чтобы снять период отсутствия, очистите обе даты. После отпуска проверьте статус эксперта.</small>
    {!!current?.load && <p className="sec-notice">Активных назначений — {current.load}. Изменения профиля не заменяют участника в утверждённой группе.</p>}
    <fieldset className="admin-directions"><legend>Направления экспертизы</legend>
      {directions.status || directions.rows.filter(f => f.is_active).map(f =>
        <label key={f.id} className="sec-check"><input type="checkbox" name="direction" value={f.id}
          defaultChecked={existing.includes(f.id)} />{f.name}</label>)}
    </fieldset>
  </AdminDialog>;
}

export function AdminExperts() {
  const { rows, status, reload } = useAdminRows<Expert>('/admin/experts');
  const [editing, edit] = useState<Expert | 'new'>();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [notice, notify] = useState('');
  const filtered = rows.filter(e => (!filter || filter === e.status) &&
    [e.full_name, e.email, e.subdivision, ...e.fields.map(f => f.name)].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const names = new Map(rows.map(e => [e.id, e]));
  return <section className="workspace-section">
    <div className="workspace-section-heading"><h1>Реестр экспертов</h1>
      <div className="request-actions"><button className="back-button" onClick={reload}>Обновить</button>
        <button className="new-request-button" disabled={!!status} onClick={() => edit('new')}>Добавить эксперта</button></div></div>
    <div className="requests-filters">
      <label className="form-row">Поиск эксперта<input type="search" placeholder="ФИО, email, подразделение или направление" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <label className="form-row">Статус<select value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">Все статусы</option>
        {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
    </div>
    {notice && <p className="sec-notice" role="status">{notice}</p>}
    {status || <>
      <p className="workspace-count">Экспертов — {filtered.length} · Доступно — {filtered.filter(available).length} · Активных назначений — {filtered.reduce((n, e) => n + e.load, 0)}</p>
      <Table key={filter + search} title="Реестр экспертов" rows={filtered}
        columns={['Эксперт', 'Направления', 'Доступность', 'Нагрузка', 'Действие']} cells={e => {
          const substitute = e.substitute ? names.get(e.substitute) : null;
          return [
            <><strong>{e.full_name}</strong><small>{e.email}</small><small>{e.work_position} · {e.subdivision}</small></>,
            e.fields.map(f => f.name).join(', ') || 'Нет направлений',
            <><span className={'status-badge ' + (available(e) ? 'tone-success' : 'tone-warning')}>
              {e.user_status !== 'active' ? 'Заблокирован' : e.user_role !== undefined && e.user_role !== 'expert' ? 'Роль изменена' :
                e.status === 'available' && !available(e) ? 'Отсутствует' : statuses[e.status]}</span>
              {e.absence_from && <small>С {e.absence_from} {e.absence_to && 'по ' + e.absence_to}</small>}
              {substitute && <small>Замещает — {substitute.full_name}{!available(substitute) && ' (недоступен)'}</small>}
              {e.warning && <p className="critical">{e.warning}</p>}</>,
            <strong>{e.load}</strong>,
            <button className="back-button" aria-label={'Изменить профиль — ' + e.full_name} onClick={() => edit(e)}>Изменить</button>,
          ];
        }} />
    </>}
    {editing && <ExpertEditor current={editing === 'new' ? undefined : editing} experts={rows} close={() => edit(undefined)}
      saved={() => { notify(editing === 'new' ? 'Профиль эксперта создан' : 'Профиль эксперта обновлён'); edit(undefined); reload(); }} />}
  </section>;
}
