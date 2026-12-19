import { useEffect, useState } from 'react';
import { listMyForms, getForm, getReturns } from '../api/forms';
import type { Form, FormReturn, FormStatus } from '../types';

const STATUS_LABELS: Record<FormStatus, string> = {
  draft: 'Черновик',
  submitted: 'На проверке',
  accepted: 'Принята',
  under_review: 'На экспертизе',
  awaiting_approvement: 'На подписании',
  approved: 'Завершена',
  rejected: 'Возвращена',
  archived: 'В архиве',
};

const STATUS_COLORS: Record<FormStatus, string> = {
  draft: '#8a94a6',
  submitted: '#4bbecf',
  accepted: '#2a8a99',
  under_review: '#f0a020',
  awaiting_approvement: '#f0a020',
  approved: '#2e7d32',
  rejected: '#b42318',
  archived: '#8a94a6',
};

interface Props {
  onCreate: () => void;
}

export function RequestsPage({ onCreate }: Props) {
  const [forms, setForms] = useState<Form[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Form | null>(null);
  const [returns, setReturns] = useState<FormReturn[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FormStatus | 'all'>('all');

  useEffect(() => {
    listMyForms()
      .then(setForms)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  async function openForm(id: number) {
    try {
      const form = await getForm(id);
      setSelected(form);
      const r = await getReturns(id);
      setReturns(r);
    } catch (e: any) {
      setError(e.message);
    }
  }

  if (loading) return <div className="loader">Загрузка…</div>;
  if (error) return <div className="error">{error}</div>;

  if (selected) {
    return (
      <div className="requests-page">
        <button className="back-button" onClick={() => setSelected(null)}>← Назад</button>
        <h1>Заявка №{selected.id}</h1>
        <div className="request-card">
          <p><strong>Статус:</strong> <span className="status-badge" style={{ background: STATUS_COLORS[selected.status] }}>{STATUS_LABELS[selected.status]}</span></p>
          <p><strong>Вид:</strong> {selected.type ?? '—'}</p>
          <p><strong>Направление:</strong> {selected.field_name ?? '—'}</p>
          <p><strong>Место публикации:</strong> {selected.publication_place ?? '—'}</p>
          <p><strong>Дата:</strong> {selected.publication_date ?? '—'}</p>
          <p><strong>Язык:</strong> {selected.language}</p>
          <p><strong>Создана:</strong> {new Date(selected.created_at).toLocaleString('ru')}</p>
          {selected.submitted_at && <p><strong>Отправлена:</strong> {new Date(selected.submitted_at).toLocaleString('ru')}</p>}
          {selected.is_critical && <p className="critical">⚠️ Критический срок (менее 15 рабочих дней)</p>}
        </div>

        {returns.length > 0 && (
          <div className="returns-block">
            <h2>Причины возврата</h2>
            {returns.map((r, i) => (
              <div key={i} className="return-item">
                <p>{r.reason}</p>
                <small>{new Date(r.created_at).toLocaleString('ru')}</small>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const filtered = forms.filter((f) => {
    if (filter !== 'all' && f.status !== filter) return false;
    const q = search.trim().toLowerCase();
    if (q && !(f.field_name ?? '').toLowerCase().includes(q) && !(f.publication_place ?? '').toLowerCase().includes(q)) return false;
    return true;
  });

  return (
    <div className="requests-page">
      <div className="requests-header">
        <h1>Мои заявки</h1>
        <button className="new-request-button" onClick={onCreate}>+ Новая заявка</button>
      </div>

      {forms.length === 0 ? (
        <div className="empty-state">
          <p>У вас пока нет заявок</p>
          <button className="new-request-button" onClick={onCreate}>Создать новую</button>
        </div>
      ) : (
        <>
          <div className="requests-filters">
            <input
              type="text"
              placeholder="Поиск по направлению или месту публикации…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select value={filter} onChange={(e) => setFilter(e.target.value as FormStatus | 'all')}>
              <option value="all">Все статусы</option>
              {Object.entries(STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </div>

          <div className="requests-list">
            {filtered.map((f) => (
              <div key={f.id} className="request-row" onClick={() => openForm(f.id)}>
                <div className="request-row-main">
                  <span className="request-id">№{f.id}</span>
                  <span className="request-title">{f.field_name ?? 'Без направления'}</span>
                </div>
                <div className="request-row-meta">
                  <span className="status-badge" style={{ background: STATUS_COLORS[f.status] }}>
                    {STATUS_LABELS[f.status]}
                  </span>
                  <span>{f.publication_date ?? '—'}</span>
                  {f.is_critical && <span className="critical">⚠️</span>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}