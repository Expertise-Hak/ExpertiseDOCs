import { useEffect, useState } from 'react';
import { listMyForms, getForm, getReturns, withdrawForm } from '../api/forms';
import {
  generateConclusionPDFAsync,
  generateConclusionDOCX,
  downloadBlob,
} from '../api/certificate';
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
  withdrawn: 'Отозвана',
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
  withdrawn: '#8a94a6',
};

interface Props {
  onCreate: () => void;
  onEdit: (formId: number) => void;
}

export function RequestsPage({ onCreate, onEdit }: Props) {
  const [forms, setForms] = useState<Form[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Form | null>(null);
  const [returns, setReturns] = useState<FormReturn[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FormStatus | 'all'>('all');
  const [withdrawing, setWithdrawing] = useState(false);
  const [conclusionLoading, setConclusionLoading] = useState(false);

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

  async function handleWithdraw() {
    if (!selected) return;
    setWithdrawing(true);
    setError(null);
    try {
      const updated = await withdrawForm(selected.id);
      setSelected(updated);
      setForms((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setWithdrawing(false);
    }
  }

  async function handleDownloadConclusion(format: 'pdf' | 'docx') {
    if (!selected || !selected.conclusion) return;
    setConclusionLoading(true);
    try {
      const data = {
        form_id: selected.id,
        title: selected.field_name ?? 'Без названия',
        field: selected.field_name ?? '—',
        version: selected.conclusion.version,
        content: selected.conclusion.content,
        confirmed_by: selected.conclusion.confirmed_by ?? '—',
        confirmed_at: selected.conclusion.confirmed_at ?? new Date().toISOString(),
      };
      if (format === 'pdf') {
        const blob = await generateConclusionPDFAsync(data);
        downloadBlob(blob, `conclusion-${selected.id}.pdf`);
      } else {
        const blob = await generateConclusionDOCX(data);
        downloadBlob(blob, `conclusion-${selected.id}.docx`);
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setConclusionLoading(false);
    }
  }

  if (loading) return <div className="loader">Загрузка…</div>;
  if (error) return <div className="error">{error}</div>;

  if (selected) {
    const canEdit = selected.status === 'draft' || selected.status === 'rejected';
    const canWithdraw = selected.status === 'submitted';
    const canDownloadConclusion =
      selected.status === 'approved' && Boolean(selected.conclusion);
    const afterAcceptance =
      selected.status === 'accepted' ||
      selected.status === 'under_review' ||
      selected.status === 'awaiting_approvement' ||
      selected.status === 'approved' ||
      selected.status === 'archived';

    return (
      <div className="requests-page">
        <button className="back-button" onClick={() => setSelected(null)}>← Назад</button>
        <h1>Заявка №{selected.id}</h1>

        {selected.status === 'rejected' && returns.length > 0 && (
          <div className="error-banner" role="alert">
            <strong>Заявка возвращена на доработку</strong>
            <p>{returns[0].reason}</p>
          </div>
        )}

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

        {(canEdit || canWithdraw) && (
          <div className="request-actions">
            {canEdit && (
              <button className="new-request-button" onClick={() => onEdit(selected.id)}>
                {selected.status === 'rejected' ? 'Исправить и отправить снова' : 'Продолжить черновик'}
              </button>
            )}
            {canWithdraw && (
              <button className="withdraw-button" onClick={handleWithdraw} disabled={withdrawing}>
                {withdrawing ? 'Отзываем…' : 'Отозвать заявку'}
              </button>
            )}
          </div>
        )}

        {afterAcceptance && selected.status !== 'approved' && (
          <p className="hint-text">
            Отзыв возможен только до приёма. Заключение будет доступно после утверждения.
          </p>
        )}

        {canDownloadConclusion && (
          <div className="conclusion-block">
            <h2>Экспертное заключение</h2>
            <p><strong>Версия:</strong> {selected.conclusion!.version}</p>
            <p><strong>Утверждено:</strong> {selected.conclusion!.confirmed_by ?? '—'}</p>
            <p><strong>Дата утверждения:</strong> {selected.conclusion!.confirmed_at ? new Date(selected.conclusion!.confirmed_at).toLocaleString('ru') : '—'}</p>
            <p className="conclusion-warning">
              ⚠️ Заключение о запрете или ограничениях не является разрешением на публикацию.
            </p>
            <div className="certificate-actions">
              <button className="new-request-button" onClick={() => handleDownloadConclusion('pdf')} disabled={conclusionLoading}>
                {conclusionLoading ? 'Генерируем…' : 'Скачать PDF'}
              </button>
              <button className="save-draft-button" onClick={() => handleDownloadConclusion('docx')} disabled={conclusionLoading}>
                Скачать DOCX
              </button>
            </div>
          </div>
        )}

        {selected.status !== 'approved' && selected.status !== 'draft' && selected.status !== 'rejected' && selected.status !== 'withdrawn' && (
          <p className="hint-text">Итоговое заключение пока не утверждено. Текущий этап: {STATUS_LABELS[selected.status]}.</p>
        )}

        {returns.length > 0 && (
          <div className="returns-block">
            <h2>История возвратов</h2>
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