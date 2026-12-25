import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import { roles } from '../api/admin.interface';
import type { Role } from '../types';
import './adminWorkspace.css';

interface Account { id: number; full_name: string; email: string; role: Role | null; status: 'active' | 'blocked'; last_login: string | null }

function AccountCard({ account, reload }: { account: Account; reload: () => Promise<void> }) {
  const [role, setRole] = useState<Role>(account.role ?? 'author');
  const [blocked, setBlocked] = useState(account.status === 'blocked');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function changeRole() {
    if (busy || role === account.role || !confirm(`Изменить роль пользователя ${account.full_name} на «${roles[role]}»?`)) return;
    setBusy(true); setError('');
    try {
      await apiRequest(`/admin/users/${account.id}/role`, { method: 'PATCH', body: JSON.stringify({ role_name: role }) });
      await reload();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function changeStatus() {
    if (busy || blocked === (account.status === 'blocked') || !confirm(`${blocked ? 'Заблокировать' : 'Разблокировать'} доступ для ${account.full_name}?`)) return;
    setBusy(true); setError('');
    try {
      await apiRequest(`/admin/users/${account.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: blocked ? 'blocked' : 'active' }) });
      await reload();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <article className="account-card account-row">
    <div className="account-identity"><h3>{account.full_name}</h3><p>{account.email}</p></div>
    <span className="account-role">{account.role ? roles[account.role] : 'Роль не назначена'}</span>
    <span className={'status-badge ' + (account.status === 'active' ? 'tone-success' : 'tone-error')}>{account.status === 'active' ? 'Активен' : 'Заблокирован'}</span>
    <small>Последний вход: {account.last_login ? new Date(account.last_login).toLocaleString('ru') : 'Не входил'}</small>
    <details className="account-editor"><summary aria-label={"Изменить доступ — " + account.full_name}>Изменить доступ</summary>
    <div className="account-controls">
      <label className="form-row">Роль
        <select value={role} disabled={busy} onChange={e => setRole(e.target.value as Role)}>
          {Object.entries(roles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <button className="back-button" disabled={busy || role === account.role} onClick={changeRole}>Сохранить роль</button>
      <label className="sec-check"><input type="checkbox" checked={blocked} disabled={busy}
        onChange={e => setBlocked(e.target.checked)} /> Заблокирован</label>
      <button className={blocked ? 'withdraw-button' : 'save-draft-button'}
        disabled={busy || blocked === (account.status === 'blocked')} onClick={changeStatus}>
        {blocked ? 'Заблокировать' : 'Разблокировать'} доступ
      </button>
    </div>
    {error && <p role="alert" className="error">{error} Обновите запись и повторите действие.</p>}
    </details>
  </article>;
}

export function UserRoster() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [page, setPage] = useState(0);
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
    try { setAccounts(await apiRequest<Account[]>('/admin/users', { cache: 'no-store' })); }
    catch (e) { setError((e as Error).message); }
    finally { pending.current = false; setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  const rows = accounts.filter(a => (!role || a.role === role) && (!status || a.status === status) &&
    `${a.full_name} ${a.email}`.toLowerCase().includes(search.trim().toLowerCase()));
  useEffect(() => { setPage(0); }, [search, role, status]);
  const offset = page * 15 < rows.length ? page * 15 : 0;
  return <section className="user-roster">
    <div className="workspace-section-heading"><h2>Реестр пользователей</h2>
      <button className="save-draft-button" disabled={busy} onClick={load}>Обновить пользователей</button></div>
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
      <div className="account-roster-list">{rows.slice(offset, offset + 15).map(a =>
        <AccountCard key={[a.id, a.role, a.status].join("-")} account={a} reload={load} />)}</div>
      {rows.length > 15 && <nav className="request-actions" aria-label="Страницы пользователей">
        <button className="back-button" disabled={!offset} onClick={() => setPage(page - 1)}>Назад</button>
        <span>{offset + 1}–{Math.min(offset + 15, rows.length)} из {rows.length}</span>
        <button className="back-button" disabled={offset + 15 >= rows.length} onClick={() => setPage(page + 1)}>Далее</button>
      </nav>}
    </>}
  </section>;
}
