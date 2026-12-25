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
    <h2>Направления</h2>
    <p>Новые направления доступны при заполнении заявки. Математическая робототехника относится к маршруту А, остальные — к Б.</p>
    <form onSubmit={e => { e.preventDefault(); void load(true); }}>
      <label className="form-row">Название направления
        <input required maxLength={255} value={name} disabled={busy} onChange={e => setName(e.target.value)} />
      </label>
      <button className="new-request-button" disabled={busy || !name.trim()}>Добавить направление</button>
      <button type="button" className="back-button" disabled={busy} onClick={() => load()}>Обновить направления</button>
    </form>
    {busy && <p role="status">Обработка…</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <ul>{rows.map(f => <li key={f.id}>{f.name}{!f.is_active && ' · отключено'}</li>)}</ul>
  </section>;
}
