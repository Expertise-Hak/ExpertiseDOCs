import { Table } from './RegistryTable';
import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import { DashboardPage } from './DashboardPage';
import { UserRoster } from './UserRoster';
import { AdminFields } from './AdminFields';
import { AdminExperts } from './AdminExperts';
import { AdminAudit } from './AdminAudit';
import { AdminDirectories } from './AdminDirectories';

interface Profile {
  id: number;
  full_name: string;
  subdivision: string;
  enabled: boolean;
  revision: number;
}

export function ChairAuthority() {
  const [section, setSection] = useState<'users' | 'experts' | 'fields' | 'chairs' | 'roster' | 'directory' | 'audit'>('users');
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
      { label: 'Реестр экспертов', active: section === 'roster', action: () => setSection('roster') },
      { label: 'Эксперты по направлениям', active: section === 'experts', action: () => setSection('experts') },
      { label: 'Направления', active: section === 'fields', action: () => setSection('fields') },
      { label: 'Председатели', active: section === 'chairs', action: () => { setSection('chairs'); void refresh(); } },
      { label: 'Справочники и маршруты', active: section === 'directory', action: () => setSection('directory') },
      { label: 'Журнал аудита', active: section === 'audit', action: () => setSection('audit') },
    ]} />
    <main className="requests-page secretary admin administration">
      <div hidden={section !== 'users'}><UserRoster /></div>
      {section === 'roster' && <AdminExperts />}
      {section === 'directory' && <AdminDirectories />}
      {section === 'audit' && <AdminAudit />}
      <div hidden={section !== 'fields' && section !== 'experts'}>
        <AdminFields experts={section === 'experts'} navigate={setSection} />
      </div>
      <div hidden={section !== 'chairs'}>
      <section className="workspace-section">
      <div className="workspace-section-heading"><h1>Председатели</h1>
        <button className="save-draft-button" disabled={busy} onClick={() => refresh()}>Обновить экспертов</button></div>
      <p className="hint-text">Доступные эксперты могут возглавить группу с разрешения администратора. Председателя конкретной комиссии выбирает секретарь.</p>
      <label className="form-row">Поиск по ФИО или подразделению
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} />
      </label>
      {busy && <p role="status">Обработка…</p>}
      {notice && <p role="status" className="sec-notice">{notice}</p>}
      {error && <p role="alert" className="error">{error} Обновите экспертов и повторите действие.</p>}
      {!busy && !error && !rows.length && <p className="empty-state">{search ? 'По вашему запросу экспертов нет. Измените поиск.' : 'Нет активных профилей экспертов.'}</p>}
      {!!rows.length && <Table title="Полномочия председателя" rows={rows} key={search}
        columns={['Эксперт', 'Подразделение', 'Полномочия', 'Действие']} cells={p => [
        <strong>{p.full_name}</strong>,
        p.subdivision || 'Не указано',
        <span className={'status-badge ' + (p.enabled ? 'tone-success' : 'tone-neutral')}>{p.enabled ? 'Может быть председателем' : 'Эксперт'}</span>,
        <button className="back-button" disabled={busy} onClick={() => refresh(p)}
          aria-label={(p.enabled ? 'Отозвать полномочия' : 'Выдать полномочия') + ' — ' + p.full_name}>
          {p.enabled ? 'Отозвать полномочия' : 'Выдать полномочия'}
        </button>
      ]} />}
      </section>
      </div>
    </main>
  </>;
}
