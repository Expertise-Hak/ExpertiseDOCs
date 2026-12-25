import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';

interface Direction { id: number; name: string; is_active: boolean }
export function AdminFields() {
  const [rows, setRows] = useState<Direction[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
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
      setRows(old => old.map(row => row.id === updated.id ? updated : row));
      setNotice('Направление «' + updated.name + '» ' + (updated.is_active ? 'восстановлено' : 'отключено'));
    } catch (e) { setError((e as Error).message); }
    finally { pending.current = false; setBusy(false); setChanging(undefined); }
  }
  useEffect(() => { void load(); }, []);
  return <section className="request-card">
    <div className="workspace-section-heading"><h2>Справочник направлений</h2>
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
    <ul className="directory-list">{visible.map(f => <li key={f.id} className={f.is_active ? '' : 'is-inactive'}>
      <strong>{f.name}</strong>
      <span className={'status-badge ' + (f.is_active ? 'tone-success' : 'tone-neutral')}>{f.is_active ? 'Доступно в заявках' : 'Отключено'}</span>
      <button type="button" className={f.is_active ? 'withdraw-button' : 'save-draft-button'} disabled={busy}
        aria-label={(f.is_active ? 'Отключить направление: ' : 'Восстановить направление: ') + f.name}
        onClick={() => toggle(f)}>{changing === f.id ? 'Сохранение…' : f.is_active ? 'Отключить' : 'Восстановить'}</button>
    </li>)}</ul>
    {!!rows.length && !visible.length && <p className="empty-state">{search ? 'Направления не найдены. Измените запрос.' : 'Нет активных направлений. Добавьте новое или покажите отключённые, чтобы восстановить направление.'}</p>}
  </section>;
}
