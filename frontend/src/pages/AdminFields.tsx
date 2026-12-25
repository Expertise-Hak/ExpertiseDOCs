import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';

interface Direction { id: number; name: string; is_active: boolean }
export function AdminFields() {
  const [rows, setRows] = useState<Direction[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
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
        setName(''); setNotice('Направление добавлено');
      }
      setRows(await apiRequest<Direction[]>('/admin/fields', { cache: 'no-store' }));
    } catch (e) { setError((e as Error).message); }
    finally { pending.current = false; setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  return <section className="request-card">
    <div className="workspace-section-heading"><h2>Справочник направлений</h2>
      <button type="button" className="save-draft-button" disabled={busy} onClick={() => load()}>Обновить направления</button></div>
    <p>Новые направления доступны при заполнении заявки. Математическая робототехника относится к маршруту А, остальные — к Б.</p>
    <form className="directory-create" onSubmit={e => { e.preventDefault(); void load(true); }}>
      <label className="form-row">Новое направление
        <input required maxLength={255} placeholder="Например, биоинформатика" value={name} disabled={busy} onChange={e => setName(e.target.value)} />
      </label>
      <button className="new-request-button" disabled={busy || !name.trim()}>Добавить направление</button>
    </form>
    {busy && <p role="status">Обработка…</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status" className="sec-notice">{notice}</p>}
    {!busy && !error && !rows.length && <p className="empty-state">Направлений пока нет. Добавьте первое, чтобы автор мог выбрать его в заявке.</p>}
    <ul className="directory-list">{rows.map(f => <li key={f.id}><strong>{f.name}</strong>
      <span className={'status-badge ' + (f.is_active ? 'tone-success' : 'tone-neutral')}>{f.is_active ? 'Доступно в заявках' : 'Отключено'}</span></li>)}</ul>
  </section>;
}
