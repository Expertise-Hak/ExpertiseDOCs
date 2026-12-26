import { Table } from './RegistryTable';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import { roles } from '../api/admin.interface';
import type { Role } from '../types';
import './adminWorkspace.css';
import { AdminDialog, allAccounts } from './AdminControls';

interface Account { id: number; full_name: string; email: string; role: Role | null; status: 'active' | 'blocked'; last_login: string | null }

function AccessEditor({ account, reload, close }: { close: () => void; account: Account; reload: () => Promise<void> }) {
  const [role, setRole] = useState<Role>(account.role ?? 'author');
  const [blocked, setBlocked] = useState(account.status === 'blocked');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function changeRole() {
    if (busy || role === account.role || !confirm(`Изменить роль пользователя ${account.full_name} на «${roles[role]}»?`)) return;
    setBusy(true); setError('');
    try {
      await apiRequest(`/admin/users/${account.id}/role`, { method: 'PATCH', body: JSON.stringify({ role_name: role }) });
      close(); await reload();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function changeStatus() {
    if (busy || blocked === (account.status === 'blocked') || !confirm(`${blocked ? 'Заблокировать' : 'Разблокировать'} доступ для ${account.full_name}?`)) return;
    setBusy(true); setError('');
    try {
      await apiRequest(`/admin/users/${account.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: blocked ? 'blocked' : 'active' }) });
      close(); await reload();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="account-editor" aria-labelledby="access-title"
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <h2 id="access-title">Изменить доступ</h2>
    <strong>{account.full_name}</strong><small>{account.email}</small>
    <p className="hint-text">Роль и блокировка сохраняются отдельно.</p>
    <div className="account-controls">
      <label className="form-row">Роль
        <select value={role} disabled={busy || blocked !== (account.status === 'blocked')} onChange={e => setRole(e.target.value as Role)}>
          {Object.entries(roles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <button className="back-button" disabled={busy || role === account.role} onClick={changeRole}>Сохранить роль</button>
      <label className="sec-check"><input type="checkbox" checked={blocked} disabled={busy || role !== (account.role ?? 'author')}
        onChange={e => setBlocked(e.target.checked)} /> Заблокирован</label>
      <button className={blocked ? 'withdraw-button' : 'save-draft-button'}
        disabled={busy || blocked === (account.status === 'blocked')} onClick={changeStatus}>
        {blocked ? 'Заблокировать' : 'Разблокировать'} доступ
      </button>
    </div>
    {error && <p role="alert" className="error">{error} Обновите запись и повторите действие.</p>}
    <button className="back-button" onClick={close} disabled={busy}>Закрыть</button>
  </dialog>;
}

export function UserRoster() {
  const [creating, create] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [editing, edit] = useState<Account>();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const pending = useRef(false);
  async function load() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setError('');
    try { setAccounts(await allAccounts<Account>()); }
    catch (e) { setError((e as Error).message); }
    finally { pending.current = false; setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  const rows = accounts.filter(a => (!role || a.role === role) && (!status || a.status === status) &&
    `${a.full_name} ${a.email}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="user-roster">
    <div className="workspace-section-heading"><h1>Реестр пользователей</h1>
      <div className="request-actions">
        <button className="save-draft-button" disabled={busy} onClick={load}>Обновить пользователей</button>
        <button className="new-request-button" disabled={busy} onClick={() => create(true)}>Создать пользователя</button>
      </div></div>
    {creating && <AdminDialog title="Новый пользователь" close={() => create(false)} submit="Создать"
      save={async values => {
        const full_name = String(values.get('full_name')).trim();
        const password = String(values.get('password'));
        if (full_name.length < 2) throw Error('Укажите ФИО.');
        if (new TextEncoder().encode(password).length > 72) throw Error('Сократите пароль до 72 байт.');
        await apiRequest('/admin/users', { method: 'POST', body: JSON.stringify({
          full_name, password, email: values.get('email'), role_name: values.get('role'),
        }) });
        create(false); setRole(''); setStatus(''); setSearch(String(values.get('email'))); await load();
      }}>
      <label className="form-row">ФИО<input name="full_name" required minLength={2} maxLength={255} /></label>
      <label className="form-row">Email<input name="email" type="email" required autoComplete="off" /></label>
      <label className="form-row">Пароль<input name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={72} /></label>
      <label className="form-row">Роль<select name="role">
        {Object.entries(roles).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
      </select></label>
      <small>Для назначения экспертом добавьте профиль в разделе «Реестр экспертов».</small>
    </AdminDialog>}
    <div className="requests-filters">
      <label className="form-row">ФИО или email<input type="search" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <label className="form-row">Роль<select value={role} onChange={e => setRole(e.target.value)}>
        <option value="">Все роли</option>{Object.entries(roles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label className="form-row">Статус<select value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">Все статусы</option><option value="active">Активные</option><option value="blocked">Заблокированные</option>
      </select></label>
    </div>
    {busy && <p role="status">Загрузка пользователей…</p>}
    {error && <p role="alert" className="error">{error} Повторите загрузку. Ранее полученные записи могут быть неактуальны.</p>}
    {!busy && <>
      <p className="workspace-count" role="status">Найдено: {rows.length}{rows.length !== accounts.length && ' из ' + accounts.length}</p>
      {!rows.length && <p className="empty-state">{accounts.length ? 'Измените запрос или сбросьте фильтры.' : 'После регистрации пользователи появятся здесь.'}</p>}
      {(search || role || status) && <button className="back-button" onClick={() => { setSearch(''); setRole(''); setStatus(''); }}>Сбросить фильтры</button>}
      {!!rows.length && <Table title="Пользователи" key={JSON.stringify([search, role, status])} rows={rows}
        columns={['ФИО и email', 'Роль', 'Статус', 'Последний вход', 'Доступ']}
        cells={a => [
          <><strong>{a.full_name}</strong><small>{a.email}</small><small>ID {a.id}</small></>,
          a.role ? roles[a.role] : 'Роль не назначена',
          <span className={'status-badge ' + (a.status === 'active' ? 'tone-success' : 'tone-error')}>
            {a.status === 'active' ? 'Активен' : 'Заблокирован'}
          </span>,
          a.last_login ? new Date(a.last_login).toLocaleString('ru') : 'Не входил',
          <button className="back-button" aria-label={'Изменить доступ — ' + a.full_name} onClick={() => edit(a)}>Изменить</button>,
        ]} />}
      {editing && <AccessEditor account={editing} close={() => edit(undefined)} reload={load} />}
    </>}
  </section>;
}
