import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import { DashboardPage } from './DashboardPage';
import { UserRoster } from './UserRoster';
import { AdminFields } from './AdminFields';

interface Profile {
  id: number;
  full_name: string;
  subdivision: string;
  enabled: boolean;
  revision: number;
}

export function ChairAuthority() {
  const [people, setPeople] = useState<Profile[]>([]);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef(false);

  async function refresh(person?: Profile) {
    if (pending.current) return;
    const action = person?.enabled ? 'Отозвать полномочия' : 'Выдать полномочия';
    if (person && !confirm(action + ' председателя — ' + person.full_name + '?')) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (person) {
        await apiRequest('/admin/chairs/' + person.id, {
          method: 'PUT', body: JSON.stringify({ enabled: !person.enabled, revision: person.revision }),
        });
        setNotice(person.enabled ? 'Полномочия отозваны' : 'Полномочия выданы');
      }
      setPeople(await apiRequest<Profile[]>('/admin/chairs', { cache: 'no-store' }));
    } catch (e) {
      setError((e as Error).message);
      setPeople([]);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  useEffect(() => { void refresh(); }, []);
  const rows = people.filter(p => [p.full_name, p.subdivision].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  return <>
    <DashboardPage busy={busy} />
    <main className="requests-page secretary admin">
      <div className="requests-header">
        <h1>Пользователи и полномочия</h1>
        <button className="save-draft-button" disabled={busy} onClick={() => refresh()}>Обновить</button>
      </div>
      <UserRoster />
      <AdminFields />
      <h2>Полномочия председателя</h2>
      <p>Выдайте эксперту право быть председателем. Для конкретной заявки председателя выбирает секретарь.</p>
      <label className="form-row">Поиск по ФИО или подразделению
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} />
      </label>
      {busy && <p role="status">Обработка…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {!busy && !error && !rows.length && <p>Эксперты не найдены</p>}
      {rows.map(p => <section key={p.id} className="request-card">
        <h2>{p.full_name}</h2>
        <p>{p.subdivision} · {p.enabled ? 'Может быть председателем' : 'Эксперт'}</p>
        <button className="save-draft-button" disabled={busy} onClick={() => refresh(p)}>
          {p.enabled ? 'Отозвать полномочия' : 'Выдать полномочия'}
        </button>
      </section>)}
    </main>
  </>;
}
