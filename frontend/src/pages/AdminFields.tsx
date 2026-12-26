import { Table } from './RegistryTable';
import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';

interface Direction { id: number; name: string; is_active: boolean }
interface Specialist { id: number; name: string; subdivision: string; enabled: boolean; available: boolean; chair: boolean }

function Specialists({ field }: { field: Direction }) {
  const [people, setPeople] = useState<Specialist[]>([]);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const endpoint = '/admin/fields/' + field.id + '/experts';
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Specialist[]>(endpoint, { signal: controller.signal, cache: 'no-store' })
      .then(setPeople).catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [endpoint]);
  async function change(person: Specialist) {
    if (busy || !confirm((person.enabled ? 'Исключить из направления' : 'Добавить в направление') +
      ' «' + field.name + '» — ' + person.name + '? Уже назначенные группы сохранятся.')) return;
    setBusy(true); setError('');
    try {
      const result = await apiRequest<Pick<Specialist, 'id' | 'enabled'>>(endpoint + '/' + person.id,
        { method: 'PUT', body: JSON.stringify({ enabled: !person.enabled }) });
      if (result.id !== person.id || result.enabled !== !person.enabled) throw Error('Обновите список экспертов');
      setPeople(old => old.map(item => item.id === person.id ? { ...item, enabled: result.enabled } : item));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const eligible = people.filter(p => p.enabled && p.available);
  const visible = people.filter(p => (p.name + ' ' + p.subdivision).toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="specialists" aria-label={'Эксперты направления ' + field.name}>
    <p>Отметьте экспертов, которых секретарь сможет выбрать для направления «{field.name}».</p>
    <p aria-live="polite">Доступно для назначения · {eligible.length} &nbsp; С правом председательства · {eligible.filter(p => p.chair).length}</p>
    <label className="form-row">Поиск по ФИО или подразделению<input type="search" value={search} onChange={e => setSearch(e.target.value)} /></label>
    {busy && <p role="status">Обработка…</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {!busy && !error && !visible.length && <p>{search ? 'Никого не нашли' : 'Нет активных профилей экспертов'}</p>}
    {!!visible.length && <Table title="Эксперты направления" key={search} rows={visible}
      columns={['Эксперт', 'Подразделение', 'Доступность', 'В направлении']} cells={person => [
        <><strong>{person.name}</strong>{person.chair && <small>Может быть председателем</small>}</>,
        person.subdivision || 'Не указано',
        person.available ? 'Доступен' : 'Недоступен',
        <label className="sec-check">
          <input type="checkbox" aria-label={'В направлении — ' + person.name} checked={person.enabled}
            disabled={busy} onChange={() => change(person)} />
          {person.enabled ? 'Да' : 'Нет'}
        </label>,
      ]} />}
  </section>;
}

export function AdminFields({ experts, navigate }: {
  experts: boolean;
  navigate: (section: 'fields' | 'experts') => void;
}) {
  const [rows, setRows] = useState<Direction[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [expanded, setExpanded] = useState<number>();
  const [changing, setChanging] = useState<number>();
  const visible = rows.filter(f => (showInactive || f.is_active) && f.name.toLocaleLowerCase('ru').includes(search.trim().toLocaleLowerCase('ru')));
  const pending = useRef(false);
  const dirty = name.trim().length > 0;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  async function load(create = false) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(''); setNotice('');
    try {
      if (create) {
        const added = await apiRequest<Direction>('/admin/fields', { method: 'POST', body: JSON.stringify({ name }) });
        setRows(old => [...old.filter(f => f.id !== added.id), added]);
        setName(''); setSearch(''); setNotice('Направление добавлено');
      }
      setRows(await apiRequest<Direction[]>('/admin/fields', { cache: 'no-store' }));
    } catch (e) { setError((e as Error).message); }
    finally { pending.current = false; setBusy(false); }
  }
  async function toggle(field: Direction) {
    if (pending.current || !confirm(field.is_active
      ? 'Отключить направление «' + field.name + '»? Оно исчезнет из выбора в новых заявках и назначениях. Старые заявки сохранят своё направление.'
      : 'Восстановить направление «' + field.name + '»? Оно снова станет доступно в заявках.')) return;
    pending.current = true; setBusy(true); setChanging(field.id); setError(''); setNotice('');
    try {
      const updated = await apiRequest<Direction>('/admin/fields/' + field.id, {
        method: 'PATCH', body: JSON.stringify({ is_active: !field.is_active }),
      });
      if (updated.id !== field.id || updated.is_active !== !field.is_active) throw Error('Сервер не подтвердил изменение направления');
      setExpanded(undefined);
      setRows(old => old.map(row => row.id === updated.id ? updated : row));
      setNotice('Направление «' + updated.name + '» ' + (updated.is_active ? 'восстановлено' : 'отключено'));
    } catch (e) { setError((e as Error).message); }
    finally { pending.current = false; setBusy(false); setChanging(undefined); }
  }
  useEffect(() => { void load(); }, []);
  const active = rows.filter(f => f.is_active);
  const field = active.find(f => f.id === expanded) ?? active[0];
  if (experts) return <section>
    <div className="workspace-section-heading">
      <h1>Эксперты по направлениям</h1>
      <button className="back-button" onClick={() => navigate('fields')}>К направлениям</button>
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    {busy ? <p role="status">Загрузка…</p> : field ? <>
      <label className="form-row">Направление экспертизы
        <select value={field.id} onChange={e => setExpanded(Number(e.target.value))}>
          {active.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </label>
      <Specialists key={field.id} field={field} />
    </> : <p className="empty-state">Добавьте или восстановите направление в справочнике.</p>}
  </section>;
  return <section className="directions">
    <div className="workspace-section-heading"><h1>Справочник направлений</h1>
      <button type="button" className="save-draft-button" disabled={busy} onClick={() => load()}>Обновить направления</button></div>
    <p className="hint-text">Управляйте направлениями для заявок. Отключённые направления скрыты при выборе, но сохраняются в ранее созданных заявках.</p>
    <form className="directory-create" onSubmit={e => { e.preventDefault(); void load(true); }}>
      <label className="form-row">Новое направление
        <input required maxLength={255} placeholder="Биоинформатика" value={name} disabled={busy} onChange={e => setName(e.target.value)} />
      </label>
      <button className="new-request-button" disabled={busy || !name.trim()}>Добавить направление</button>
    </form>
    {busy && <p role="status">Обработка…</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status" className="sec-notice">{notice}</p>}
    {!busy && !error && !rows.length && <p className="empty-state">Направлений пока нет. Добавьте первое, чтобы автор мог выбрать его в заявке.</p>}
    <div className="directory-toolbar">
      <label className="form-row">Поиск направления<input type="search" placeholder="Название направления" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <label className="sec-check"><input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} /> Показать отключённые</label>
      <span className="hint-text">Активных: {rows.filter(f => f.is_active).length} · отключённых: {rows.filter(f => !f.is_active).length}</span>
    </div>
    {!!visible.length && <Table title="Направления" key={JSON.stringify([search, showInactive])} rows={visible}
      columns={['Направление', 'Статус', 'Состав', 'Действие']} cells={f => [
        <strong>{f.name}</strong>,
        <span className={'status-badge ' + (f.is_active ? 'tone-success' : 'tone-neutral')}>{f.is_active ? 'Доступно в заявках' : 'Отключено'}</span>,
        f.is_active ? <button className="back-button" onClick={() => { setExpanded(f.id); navigate('experts'); }}>Эксперты</button> : '—',
        <button type="button" className={f.is_active ? 'withdraw-button' : 'back-button'} disabled={busy}
          aria-label={(f.is_active ? 'Отключить направление: ' : 'Восстановить направление: ') + f.name}
          onClick={() => toggle(f)}>{changing === f.id ? 'Сохранение…' : f.is_active ? 'Отключить' : 'Восстановить'}</button>,
      ]} />}
    {!!rows.length && !visible.length && <p className="empty-state">{search ? 'Направления не найдены. Измените запрос.' : 'Нет активных направлений. Добавьте новое или покажите отключённые, чтобы восстановить направление.'}</p>}
  </section>;
}
