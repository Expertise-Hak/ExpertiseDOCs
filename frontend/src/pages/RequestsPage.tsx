import './authorQueue.css';
import { lazy, Suspense, useEffect, useState } from 'react';
import { approved, draftOf, editable, typeLabel, workingDays } from '../api/authorRules';
import { MemoPanel } from './MemoPanel';
import { ExternalReviewReal } from './ExternalReviewReal';
import { listMyForms, getForm, getAuthorCard, withdrawForm, createForm, downloadFile } from '../api/forms';
import { downloadBlob, fileLabels } from '../api/download';
import { DocumentActions } from './DocumentPreview';
import { FileUpload } from './FileUpload';
import { apiRequest, USE_MOCK } from '../api/client';
import { attachTheses, deleteDraft } from '../api/forms.real';
import { previewPreparedMaterial } from '../api/files.real';
import type { Form, FormStatus } from '../types';

import { Status } from './RequestInfo';
import { STATUS_LABELS } from './formStatus';

const ReturnedReviewPdf = lazy(() => import('./ReturnedReviewPdf'));

interface Props {
  detail: number | null;
  onSelect: (id: number | null) => void;
  onCreate: () => void;
  onEdit: (formId: number) => void;
}

const historyLabels: Record<string, string> = {
  draft_created: 'Создан черновик',
  draft_saved: 'Сохранены изменения',
  withdrawn: 'Заявка отозвана автором',
  conclusion_registered: 'Заключение зарегистрировано',
  conclusion_agree: 'Член комиссии подтвердил заключение',
  conclusion_disagree: 'Подтверждение приостановлено из-за несогласия',
  conclusion_approve: 'Председатель утвердил заключение',
  conclusion_scan: 'Скан передан автору',
  conclusion_manual: 'Оригинал выдан лично',
  conclusion_failed: 'Не удалось отправить скан',
  conclusion_archive: 'Заключение передано в архив',
  submitted: 'Заявка отправлена на проверку',
  resubmitted: 'Заявка повторно отправлена на проверку',
  returned: 'Заявка возвращена на доработку',
  accepted: 'Заявка принята в работу',
  route_a: 'Подтверждён маршрут А',
  route_b: 'Подтверждён маршрут Б',
  experts_assigned: 'Назначены эксперты',
  external_reviews_completed: 'Экспертиза завершена',
  certificate_generated: 'Сформирована авторская справка',
  certificate_signed: 'Подписана авторская справка',
  certificate_scan_uploaded: 'Загружен скан авторской справки',
  certificate_checked: 'Проверена авторская справка',
  theses_attached: 'Приложены тезисы',
};

function calendar(value?: string | null) {
  return value ? new Date(value + 'T00:00:00').toLocaleDateString('ru', {
    day: 'numeric', month: 'long', year: 'numeric',
  }) : 'Не указана';
}

function editLabel(form: Form) {
  return form.status === 'rejected' ? 'Исправить заявку' : 'Продолжить черновик';
}

export function RequestsPage({ onCreate, onEdit, detail, onSelect }: Props) {
  const [forms, setForms] = useState<Form[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Form | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FormStatus | 'all'>('all');
  const [withdrawing, setWithdrawing] = useState(false);
  const [conclusionLoading, setConclusionLoading] = useState(false);

  const [changes, setChanges] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setChanges('');
    async function read() {
      const item = detail ? await getAuthorCard(detail) : null;
      // Only a confirmed original can have linked repeat applications.
      const items = !item || approved(item) ? await listMyForms() : [];
      if (active) {
        setSelected(item);
        setForms(items);
      }
    }
    read().catch(e => { if (active) { setError(e.message); setSelected(null); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [detail, attempt]);

  async function startRepeat(f: Form) {
    setPending(true);
    setError(null);
    try {
      const draft = await createForm({ ...draftOf(f), original_id: f.id, changes: changes.trim(),
        publication_date: '', first_disclosure_date: '' });
      onEdit(draft.id);
    } catch (e) { setError((e as Error).message); }
    finally { setPending(false); }
  }

  async function saveFile(id: number, fileId: number, name: string) {
    setPending(true);
    setError(null);
    try { downloadBlob(await downloadFile(id, fileId), name); }
    catch (e) { setError((e as Error).message); }
    finally { setPending(false); }
  }

  async function handleWithdraw() {
    if (!selected || withdrawing || !confirm('Отозвать заявку №' + selected.id + '? Проверка прекратится. Отменить отзыв нельзя.')) return;
    setWithdrawing(true);
    setError(null);
    try {
      const updated = await withdrawForm(selected.id, selected.revision);
      setSelected({ ...selected, ...updated });
      setForms((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Операция не выполнена');
    } finally {
      setWithdrawing(false);
    }
  }

  async function handleDelete() {
    if (!selected || pending || !confirm('Удалить заявку №' + selected.id + ' и её загруженные материалы?')) return;
    setPending(true);
    setError(null);
    try {
      await deleteDraft(selected.id, selected.revision);
      onSelect(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не удалось удалить заявку.');
    } finally {
      setPending(false);
    }
  }

  async function handleDownloadConclusion(format: 'pdf' | 'docx') {
    if (!selected || !selected.conclusion) return;
    setConclusionLoading(true);
    setError(null);
    try {
      const fresh = await getForm(selected.id);
      if (!approved(fresh) || !fresh.conclusion || fresh.conclusion.version !== selected.conclusion.version)
        throw Error('Утверждённая версия недоступна. Обновите карточку.');
      if (!USE_MOCK) {
        const blob = await apiRequest<Blob>(`/forms/${fresh.id}/conclusion/${fresh.conclusion.version}/${format}`, {
          cache: 'no-store', headers: { Accept: 'application/octet-stream' },
        });
        downloadBlob(blob, `conclusion-${fresh.id}-v${fresh.conclusion.version}.${format}`);
        return;
      }
      const copy = fresh.conclusion.approvedCopy;
      if (copy) {
        const blob = await downloadFile(fresh.id, copy[format]);
        downloadBlob(blob, 'approved-v' + fresh.conclusion.version + '.' + format);
        return;
      }
      // Earlier demonstration records have no stored files.
      const data = {
        form_id: selected.id,
        title: fresh.title ?? 'Без названия',
        field: selected.field_name ?? '—',
        version: selected.conclusion.version,
        content: fresh.conclusion.content,
        confirmed_by: fresh.conclusion.confirmed_by!,
        confirmed_at: fresh.conclusion.confirmed_at!,
      };
      const { generateConclusionPDFAsync, generateConclusionDOCX } = await import('../api/certificate');
      if (format === 'pdf') {
        const blob = await generateConclusionPDFAsync(data);
        downloadBlob(blob, `conclusion-${selected.id}.pdf`);
      } else {
        const blob = await generateConclusionDOCX(data);
        downloadBlob(blob, `conclusion-${selected.id}.docx`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Операция не выполнена');
    } finally {
      setConclusionLoading(false);
    }
  }

  if (loading) return <div className="loader">Загрузка…</div>;
  if (error && !selected) return <main className="requests-page">
    <p className="error" role="alert">{error}</p>
    <button className="back-button" onClick={() => setAttempt(attempt + 1)}>Повторить</button>
    {detail && <button className="back-button" onClick={() => onSelect(null)}>К списку</button>}
  </main>;

  if (selected) {
    const returns = selected.returns ?? [];
    const canEdit = editable(selected);
    const canWithdraw = ['submitted', 'values_check'].includes(selected.status) &&
      (USE_MOCK || selected.available_actions?.includes('withdraw'));
    const canDownloadConclusion = approved(selected);
    const delivery = selected.history?.slice().reverse().find(event =>
      ['conclusion_scan', 'conclusion_manual', 'conclusion_failed'].includes(event.action));
    const deadline = selected.first_disclosure_date || selected.publication_date;
    const afterAcceptance =
      selected.status === 'accepted' ||
      selected.status === 'under_review' ||
      selected.status === 'collected' ||
      selected.status === 'external' ||
      selected.status === 'awaiting_approvement' ||
      selected.status === 'approved' ||
      selected.status === 'archived';

    return (
      <main className="requests-page author-detail">
        <button className="back-button" onClick={() => onSelect(null)}>← Назад к списку</button>
        <header className="detail-head">
          <div className="detail-meta"><span>Заявка №{selected.id}</span><Status f={selected} /></div>
          <h1>{selected.title || 'Без названия'}</h1>
          {selected.status_message && selected.status !== 'rejected' && <p>{selected.status_message}</p>}
        {(canEdit || canWithdraw) && (
          <div className="request-actions">
            {canEdit && (
              <button className="new-request-button" onClick={() => onEdit(selected.id)}>
                {editLabel(selected)}
              </button>
            )}
            {canWithdraw && (
              <button className="withdraw-button" onClick={handleWithdraw} disabled={withdrawing}>
                {withdrawing ? 'Отзываем…' : 'Отозвать заявку'}
              </button>
            )}
          </div>
        )}

        </header>
        {error && <div role="alert" className="error">{error}</div>}
        {!USE_MOCK && selected.status === 'external' && <ExternalReviewReal form={selected} secretary={false}
          refresh={() => setAttempt(value => value + 1)} />}
        {selected.original_id && <div className="request-card">
          <button className="back-button" onClick={() => onSelect(selected.original_id!)}>Исходная заявка №{selected.original_id}</button>
          <p>Существенные изменения: {selected.changes}</p>
        </div>}
        {forms.filter(f => f.original_id === selected.id).map(f => <button key={f.id} className="back-button"
          onClick={() => onSelect(f.id)}>Повторная экспертиза №{f.id} · {STATUS_LABELS[f.status]}</button>)}

        {!USE_MOCK && editable(selected) && <div className="request-actions">
          <button type="button" className="withdraw-button" disabled={pending}
            onClick={() => void handleDelete()}>Удалить заявку</button>
        </div>}

        {selected.status === 'rejected' && (
          <div className="error-banner" role="alert">
            <strong>Заявка возвращена на доработку</strong>
            <p>{returns[0]?.reason || selected.status_message || 'Замечания можно посмотреть в истории заявки.'}</p>
          </div>
        )}

        {returns.length > 1 && <details className="request-card">
          <summary>История возвратов · {returns.length}</summary>
          {returns.map((item, index) => <p key={index}>
            <strong>{new Date(item.created_at).toLocaleString('ru')}</strong> · {item.reason}
          </p>)}
        </details>}

        {returns.some(item => item.documents?.length || item.legacy_reviews_without_pdf) && <section className="request-card">
          <h2>PDF с замечаниями экспертов</h2>
          {returns.filter(item => item.documents?.length || item.legacy_reviews_without_pdf).map(item => <details key={item.created_at}
            open={selected.status === 'rejected' && item === returns[0]}>
            <summary>Возврат от {new Date(item.created_at).toLocaleString('ru')}</summary>
            {!!item.legacy_reviews_without_pdf && <p>Часть мнений была подписана до появления PDF-разметки.</p>}
            <Suspense fallback={<p role="status">Загружаем просмотр PDF…</p>}>
              {item.documents?.map(document => <ReturnedReviewPdf key={document.id} formId={selected.id} document={document} />)}
            </Suspense>
          </details>)}
        </section>}

        <div className="request-card">
          <h2>О материале</h2>
          <div className="record-columns">
            <div>
              <p><strong>Вид:</strong> {typeLabel(selected.type)}</p>
              <p><strong>Направление:</strong> {selected.field_name ?? '—'}</p>
              <p><strong>Место публикации:</strong> {selected.publication_place ?? '—'}</p>
              <p><strong>Дата публикации:</strong> {calendar(selected.publication_date)}</p>
              <p><strong>Язык:</strong> {!selected.language ? '—' : selected.language === 'ru' ? 'Русский' : selected.language === 'en' ? 'Английский' : 'Другой иностранный'}</p>
              {selected.russian_title && <p>Перевод названия: {selected.russian_title}</p>}
            </div>
            <div>
              <p>Авторы: {[selected.author_name, ...selected.coauthors.map(c => c.full_name)].filter(Boolean).join(', ')}</p>
              {selected.editor && <p>Редактор: {selected.editor}</p>}
              {selected.print_sheets && <p>Печатные листы: {selected.print_sheets}</p>}
              <p><strong>Создана:</strong> {new Date(selected.created_at).toLocaleString('ru')}</p>
              {selected.submitted_at && <p><strong>Отправлена:</strong> {new Date(selected.submitted_at).toLocaleString('ru')}</p>}
              <p>Первое раскрытие: {calendar(deadline)}</p>
              {selected.contact && <p>Почта для связи: {selected.contact}</p>}
              {selected.supervisor && <p>Научный руководитель: {selected.supervisor}</p>}
              {deadline && !canDownloadConclusion && !['withdrawn', 'archived', 'approved'].includes(selected.status) && <p className={selected.is_critical ? 'critical' : ''}>
                {selected.is_critical && 'Критический срок • '}до раскрытия осталось рабочих дней: {workingDays(deadline)}</p>}
            </div>
          </div>
        </div>
        {!!(selected.files.length || selected.certificates?.length) && <section className="request-card">
          <h2>Документы</h2>
          {selected.files.map(file => <DocumentActions key={file.id} id={selected.id}
            doc={{ ...file, label: fileLabels[file.type] || 'Документ' }} load={downloadFile}
            previewLoad={!USE_MOCK && file.type === 'material' ? previewPreparedMaterial : undefined} />)}
          {selected.certificates?.map(c => <details key={c.version}>
            <summary>Справка v{c.version} · {c.valid ? 'актуальная' : 'предыдущая'}</summary>
            {c.signed_at && <p>{c.signed_by} · {new Date(c.signed_at).toLocaleString('ru')}</p>}
            {([['pdf', c.pdf], ['docx', c.docx]] as const).map(([ext, fileId]) =>
              <button key={ext} className="back-button" disabled={pending}
                onClick={() => saveFile(selected.id, fileId, 'certificate-v' + c.version + '.' + ext)}>{ext.toUpperCase()}</button>)}
            {c.scan && <DocumentActions id={selected.id} doc={{ ...c.scan, label: 'Скан справки' }} load={downloadFile} />}
          </details>)}
        </section>}

        {selected.status === 'external' && selected.memo && <MemoPanel key={selected.id} form={selected} onChange={setSelected} />}
        {!USE_MOCK && selected.status === 'approved' && selected.available_actions?.includes('upload_theses') &&
          <FileUpload label="Приложить тезисы после согласования (DOC, DOCX или PDF)" accept=".doc,.docx,.pdf"
            busy={pending} setBusy={setPending} upload={file => attachTheses(selected.id, file)} onChange={setSelected} />}
        {!USE_MOCK && afterAcceptance && !canDownloadConclusion && <p className="hint-text">Заключение будет доступно после утверждения председателем.</p>}
        {USE_MOCK && afterAcceptance && !canDownloadConclusion && (
          <p className="hint-text">
            Отзыв возможен только до приёма. Заключение будет доступно после утверждения.
          </p>
        )}

        {canDownloadConclusion && (
          <div className="conclusion-block">
            <h2>Экспертное заключение</h2>
            {selected.conclusion!.approvedCopy && <>
              <p>{selected.conclusion!.approvedCopy.registration}</p>
              <p><strong>Решение комиссии</strong> · {selected.conclusion!.approvedCopy.result}</p>
            </>}
            <p className="opinion-text">{selected.conclusion!.content}</p>
            <p>{delivery ? historyLabels[delivery.action] + ' · ' + new Date(delivery.created_at).toLocaleString('ru') :
              selected.delivery ?? 'Скан выдают ответным письмом. Отправка пока не подтверждена.'}</p>
            <p>Оригинал • ЦИСПТ, 2 этаж, зона 5.6, каб. 2.5.</p>
            <p><strong>Версия:</strong> {selected.conclusion!.version}</p>
            <p><strong>Утверждено:</strong> {selected.conclusion!.confirmed_by ?? '—'}</p>
            <p><strong>Дата утверждения:</strong> {selected.conclusion!.confirmed_at ? new Date(selected.conclusion!.confirmed_at).toLocaleString('ru') : '—'}</p>
            <p className="conclusion-warning">
              ⚠️ Заключение о запрете или ограничениях не является разрешением на публикацию.
            </p>
            <div className="certificate-actions">
              <button className="new-request-button" onClick={() => handleDownloadConclusion('pdf')} disabled={conclusionLoading}>
                {conclusionLoading ? 'Подготовка…' : 'Скачать PDF'}
              </button>
              <button className="save-draft-button" onClick={() => handleDownloadConclusion('docx')} disabled={conclusionLoading}>
                Скачать DOCX
              </button>
            </div>
          </div>
        )}

        {canDownloadConclusion && <section className="request-card">
          <h2>Повторная экспертиза</h2>
          <p>Если содержание существенно изменилось, уточните необходимость новой экспертизы у ответственного. Исходное ЭЗ останется связано с прежней версией.</p>
          <label className="form-row">Существенные изменения
            <textarea maxLength={4000} value={changes} disabled={pending} onChange={e => setChanges(e.target.value)} />
          </label>
          <button className="new-request-button" disabled={pending || !changes.trim()}
            onClick={() => startRepeat(selected)}>Создать связанную заявку</button>
        </section>}
        <section className="request-card">
          <h2>История и комментарии</h2>
          {!selected.history?.length && <p>Нет записей</p>}
          <ol className="author-history">{selected.history?.map((event, i) => <li key={i}>
            <small>{new Date(event.created_at).toLocaleString('ru')}</small> · {historyLabels[event.action] ?? event.action}
            {event.comment && <p>{event.comment}</p>}
          </li>)}</ol>
        </section>
        {!!selected.versions?.length && <section className="request-card">
          <h2>Версии заявки</h2>
          {selected.versions.slice().reverse().map(v => <details key={v.version}>
            <summary>Подача v{v.version} · {new Date(v.submitted_at).toLocaleString('ru')}</summary>
            <p>{v.data.title} · {v.data.publication_place} · {calendar(v.data.publication_date)} {v.certificate_version && '· справка v' + v.certificate_version}</p>
            <p>Направление: {v.data.field || '—'} · Первое раскрытие: {calendar(v.data.first_disclosure_date || v.data.publication_date)}</p>
            {v.data.coauthors?.length > 0 && <p>Соавторы: {v.data.coauthors.map(c => c.full_name).join(', ')}</p>}
            {v.files.map(file => <button key={file.id} className="back-button" disabled={pending}
              onClick={() => saveFile(selected.id, file.id, file.name)}>{file.name}</button>)}
          </details>)}
        </section>}
      </main>
    );
  }

  const quickFilters = [
    ['all', 'Все заявки'], ['rejected', 'На доработку'], ['draft', 'Черновики'], ['approved', 'Завершены'],
    ['archived', 'Архив'],
  ] as const;
  const counts = new Map<string, number>();
  for (const item of forms) counts.set(item.status, (counts.get(item.status) ?? 0) + 1);
  const reset = () => { setSearch(''); setFilter('all'); };
  const q = search.trim().replace(/^№\s*/, '').toLowerCase();
  const filtered = forms.filter((f) => {
    if (filter !== 'all' && f.status !== filter) return false;
    if (q && ![f.id, f.title, f.field_name, f.publication_place].join(' ').toLowerCase().includes(q)) return false;
    return true;
  });

  return (
    <main className="requests-page author-queue">
      <div className="requests-header">
        <h1>Мои заявки</h1>
        <button className="new-request-button" onClick={onCreate}>+ Новая заявка</button>
      </div>

      {forms.length === 0 ? (
        <div className="empty-state">
          <h2>У вас пока нет заявок</h2>
          <p>Создайте заявку, чтобы отправить материал на экспертизу. Черновик можно сохранить и продолжить позже.</p>
        </div>
      ) : (
        <>
          <div className="queue-tabs" role="group" aria-label="Быстрые фильтры">
            {quickFilters.map(([value, label]) => {
              const count = value === 'all' ? forms.length : counts.get(value) ?? 0;
              return <button type="button" key={value} aria-pressed={filter === value}
                onClick={() => setFilter(value)}>{label} <span>{count}</span></button>;
            })}
          </div>
          <div className="requests-filters">
            <label className="form-row">Поиск по заявкам
              <input
                type="search"
                placeholder="Номер или название"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <label className="form-row">Статус
              <select value={filter} onChange={(e) => setFilter(e.target.value as FormStatus | 'all')}>
                <option value="all">Все статусы</option>
                {Object.entries(STATUS_LABELS).filter(([key]) => USE_MOCK || counts.has(key) || key === filter).map(([k, v]) => (
                  <option key={k} value={k}>{USE_MOCK ? v : forms.find(f => f.status === k)?.status_label || v}</option>
                ))}
              </select>
            </label>
            {(search || filter !== 'all') && <button className="back-button"
              onClick={reset}>Сбросить</button>}
          </div>

          <div className="requests-list">
            {!filtered.length ? <p role="status" className="empty-state">
              {q ? 'По вашему запросу заявок нет' : 'В этой категории пока нет заявок'}
            </p> : <div className="queue-columns" aria-hidden="true">
              <span>Материал</span><span>Статус</span><span>Дата раскрытия</span><span>Действие</span>
            </div>}
            {filtered.map((f) => (
              <div key={f.id} className="author-request">
                <button className="request-row" onClick={() => onSelect(f.id)}>
                  <span className="request-row-main">
                    <span className="request-id">№ {f.id} · {new Date(f.submitted_at || f.created_at).toLocaleDateString('ru')}
                      {f.type && ' · ' + typeLabel(f.type)}</span>
                    <span className="request-title">{f.title || 'Без названия'}</span>
                  </span>
                  <Status f={f} />
                  <span className="queue-date">
                    <span className="queue-date-label">Дата раскрытия · </span>
                    {f.first_disclosure_date || f.publication_date
                      ? new Date((f.first_disclosure_date || f.publication_date) + 'T00:00:00').toLocaleDateString('ru')
                      : 'Не указана'}
                    {f.is_critical && !approved(f) && <span className="critical">Критический срок</span>}
                  </span>
                  {!editable(f) && <span className="queue-open">Открыть <span aria-hidden="true">→</span></span>}
                </button>
                {editable(f) && <button className="back-button author-request-edit"
                  aria-label={`${editLabel(f)} №${f.id}`} onClick={() => onEdit(f.id)}>{editLabel(f)}</button>}
              </div>
            ))}
          </div>
        </>
      )}
    </main>
  );
}
