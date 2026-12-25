import { useEffect, useState } from 'react';
import { apiRequest } from '../api/client';
import { roles } from '../api/admin.interface';
import type { Role } from '../types';

interface Account { id: number; full_name: string; email: string; role: Role | null; status: string; last_login: string | null }

export function UserRoster() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  async function load() {
    setBusy(true); setError('');
    try { setAccounts(await apiRequest<Account[]>('/admin/users', { cache: 'no-store' })); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  const rows = accounts.filter(a => (!role || a.role === role) && (!status || a.status === status) &&
    `${a.full_name} ${a.email}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="request-card">
    <h2>Пользователи</h2>
    <button className="save-draft-button" disabled={busy} onClick={load}>Обновить пользователей</button>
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
    {error && <p role="alert">{error}</p>}
    {!busy && !error && <>
      <p role="status">Найдено: {rows.length}</p>
      {rows.map(a => <article key={a.id} className="request-card">
        <h3>{a.full_name}</h3><p>{a.email}</p>
        <p>{a.role ? roles[a.role] : 'Роль не назначена'} · {a.status === 'active' ? 'Активен' : 'Заблокирован'}</p>
        <small>Последний вход: {a.last_login ? new Date(a.last_login).toLocaleString('ru') : 'Не входил'}</small>
      </article>)}
    </>}
  </section>;
}
