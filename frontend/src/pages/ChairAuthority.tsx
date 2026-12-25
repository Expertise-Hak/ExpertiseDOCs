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
  const [section, setSection] = useState<'users' | 'fields' | 'chairs'>('users');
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
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  useEffect(() => { void refresh(); }, []);
  const rows = people.filter(p => [p.full_name, p.subdivision].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  return <>
    <DashboardPage items={[
      { label: 'Пользователи', active: section === 'users', action: () => setSection('users') },
      { label: 'Направления', active: section === 'fields', action: () => setSection('fields') },
      { label: 'Председатели', active: section === 'chairs', action: () => setSection('chairs') },
    ]} />
    <main className="requests-page secretary admin">
      <div className="requests-header">
        <div><p className="workspace-eyebrow">Администрирование</p>
          <h1>{section === 'users' ? 'Пользователи' : section === 'fields' ? 'Направления экспертизы' : 'Полномочия председателя'}</h1>
          <p className="workspace-description">{section === 'users' ? 'Учётные записи, роли и состояние доступа к системе.' : section === 'fields' ?
            'Справочник для заявок и выбора маршрута экспертизы.' : 'Эксперты, которым можно поручить утверждение общего заключения.'}</p>
        </div>
      </div>
      <div hidden={section !== 'users'}><UserRoster /></div>
      <div hidden={section !== 'fields'}><AdminFields /></div>
      <div hidden={section !== 'chairs'}>
      <section className="workspace-section">
      <div className="workspace-section-heading"><h2>Доступные эксперты</h2>
        <button className="save-draft-button" disabled={busy} onClick={() => refresh()}>Обновить экспертов</button></div>
      <p className="hint-text">Право выдаёт администратор. Председателя конкретной комиссии выбирает секретарь.</p>
      <label className="form-row">Поиск по ФИО или подразделению
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} />
      </label>
      {busy && <p role="status">Обработка…</p>}
      {notice && <p role="status" className="sec-notice">{notice}</p>}
      {error && <p role="alert" className="error">{error} Обновите экспертов и повторите действие.</p>}
      {!busy && !error && !rows.length && <p className="empty-state">{search ? 'По вашему запросу экспертов нет. Измените поиск.' : 'Нет активных профилей экспертов.'}</p>}
      <div className="account-roster-list">{rows.map(p => <article key={p.id} className="account-card chair-row">
        <div><h3>{p.full_name}</h3>
          <p>{p.subdivision || 'Подразделение не указано'}</p></div>
        <span className={'status-badge ' + (p.enabled ? 'tone-success' : 'tone-neutral')}>{p.enabled ? 'Может быть председателем' : 'Эксперт'}</span>
        <button className="save-draft-button" disabled={busy} onClick={() => refresh(p)}
          aria-label={(p.enabled ? 'Отозвать полномочия' : 'Выдать полномочия') + ' — ' + p.full_name}>
          {p.enabled ? 'Отозвать полномочия' : 'Выдать полномочия'}
        </button>
      </article>)}</div>
      </section>
      </div>
    </main>
  </>;
}
