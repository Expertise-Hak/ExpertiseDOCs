import { useEffect, useState } from 'react';
import { apiRequest } from '../api/client';
import { downloadBlob } from '../api/download';
import type { Form } from '../types';

interface Entry {
  form_id: number;
  version: number;
  number: string;
  registered_on: string;
  title: string;
  author: string;
  result: string;
  chair: string;
  approved_at: string;
  signatures: string[];
  delivery: string | null;
  delivery_at: string | null;
  archived_at: string | null;
  retain_until: string | null;
}

const deliveries: Record<string, string> = {
  conclusion_scan: 'Скан передан',
  conclusion_manual: 'Оригинал выдан лично',
  conclusion_failed: 'Ошибка отправки скана',
};
const stamp = (value?: string | null) => value ? new Date(value).toLocaleString('ru') : '';

function exportEntries(entries: Entry[]) {
  const rows = [['Заявка', 'Номер ЭЗ', 'Регистрация', 'Версия', 'Название', 'Автор', 'Решение', 'Председатель',
    'Дата утверждения', 'Подтверждения', 'Выдача', 'Дата выдачи или попытки', 'Архив', 'Хранить до']];
  for (const e of entries) {
    rows.push([String(e.form_id), e.number, e.registered_on, String(e.version), e.title, e.author, e.result,
      e.chair, stamp(e.approved_at), e.signatures.join(', '), deliveries[e.delivery ?? ''] ?? '',
      stamp(e.delivery_at), stamp(e.archived_at), stamp(e.retain_until)]);
  }
  const quote = (s: string) => '"' + (/^\s*[=+@-]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"';
  const csv = rows.map(row => row.map(quote).join(';')).join('\r\n');
  downloadBlob(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }), 'conclusions.csv');
}

export function ConclusionRegistry({ open }: { open: (id: number) => void }) {
  const [entries, setEntries] = useState<Entry[]>();
  const [error, fail] = useState('');
  const [retry, refresh] = useState(0);
  const [query, search] = useState('');
  const [filter, select] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fail('');
    setEntries(undefined);
    apiRequest<Entry[]>('/secretary/registry', { cache: 'no-store', signal: controller.signal })
      .then(rows => { if (!controller.signal.aborted) setEntries(rows); })
      .catch(e => { if (!controller.signal.aborted) fail(e.message); });
    return () => controller.abort();
  }, [retry]);
  const term = query.trim().replace(/^№\s*/, '').toLocaleLowerCase('ru');
  const visible = entries?.filter(row => {
    if (filter === 'archived' && !row.archived_at) return false;
    if (filter === 'approved' && row.archived_at) return false;
    if (filter === 'pending' && row.delivery && row.delivery !== 'conclusion_failed') return false;
    return [row.form_id, row.number, row.author, row.title, row.chair].join(' ').toLocaleLowerCase('ru').includes(term);
  });
  return <>
    <div className="requests-filters">
      <label className="form-row">Поиск по реестру
        <input type="search" value={query} onChange={e => search(e.target.value)} placeholder="Номер ЭЗ или заявки, название, автор" />
      </label>
      <label className="form-row">Состояние заключения
        <select value={filter} onChange={e => select(e.target.value)}>
          <option value="">Все утверждённые</option>
          <option value="pending">Ожидают выдачи</option>
          <option value="approved">Вне архива</option>
          <option value="archived">В архиве</option>
        </select>
      </label>
      <button className="save-draft-button" disabled={!visible?.length} onClick={() => visible && exportEntries(visible)}>
        Экспорт CSV{visible && ' · ' + visible.length}
      </button>
      <button className="back-button" onClick={() => refresh(value => value + 1)}>Обновить</button>
    </div>
    {error ? <p role="alert" className="error">{error}</p> : !visible ? <p role="status">Загрузка реестра…</p> :
      !visible.length ? <p className="empty-state">Заключений по выбранным условиям нет.</p> :
      <div className="requests-list">{visible.map(row =>
        <button key={row.form_id} className="request-row" onClick={() => open(row.form_id)}>
          <span className="request-row-main">
            <span className="request-id">ЭЗ №{row.number} от {row.registered_on} · v{row.version} · заявка №{row.form_id}</span>
            <span className="request-title">{row.title} · {row.author}</span>
            <strong>{row.result}</strong>
            <small>Утвердил(а) {row.chair} · {stamp(row.approved_at)}</small>
            <small>{deliveries[row.delivery ?? ''] ?? 'Выдача не подтверждена'} {stamp(row.delivery_at)}</small>
            {row.archived_at && <small>В архиве с {stamp(row.archived_at)} · хранить минимум до {stamp(row.retain_until)}</small>}
          </span>
          <span className="status-badge tone-success">{row.archived_at ? 'В архиве' : 'Утверждено'}</span>
        </button>)}</div>}
  </>;
}

const actions = {
  scan: 'Подтвердить передачу скана',
  manual: 'Подтвердить личную выдачу',
  failed: 'Отметить ошибку отправки',
  archive: 'Передать в архив',
};

export function IssueConclusion({ form, reload }: { form: Form; reload: () => void }) {
  const [busy, lock] = useState(false);
  const [error, fail] = useState('');
  const edition = form.edition;
  if (!edition?.marks.some(m => m.action === 'approve')) return null;
  const last = form.history?.slice().reverse().find(e => deliveries[e.action]);
  const issued = last && last.action !== 'conclusion_failed';
  const version = edition.version;
  const path = '/secretary/forms/' + form.id;
  async function act(action: keyof typeof actions) {
    if (busy || !confirm(actions[action] + ' для ЭЗ №' + edition!.number + ' v' + version + '?')) return;
    lock(true);
    fail('');
    try {
      await apiRequest(path + '/registry', { method: 'POST', body: JSON.stringify({ action, version }) });
      reload();
    } catch (e) { fail((e as Error).message); }
    finally { lock(false); }
  }
  async function download(format: string) {
    lock(true);
    fail('');
    try {
      const file = await apiRequest<Blob>(path + '/conclusion/' + version + '/' + format,
        { headers: { Accept: 'application/octet-stream' }, cache: 'no-store' });
      downloadBlob(file, 'conclusion-' + form.id + '-v' + version + '.' + format);
    } catch (e) { fail((e as Error).message); }
    finally { lock(false); }
  }
  return <section className="request-card">
    <h2>Выдача и архив · ЭЗ №{edition.number} · v{version}</h2>
    <div className="request-actions">
      {['pdf', 'docx'].map(format => <button key={format} className="back-button" disabled={busy}
        onClick={() => download(format)}>Скачать ЭЗ {format.toUpperCase()}</button>)}
    </div>
    {last && <p role="status">{deliveries[last.action]} · {stamp(last.created_at)}</p>}
    {!issued && <p>Передайте скан ответным письмом или выдайте оригинал в ЦИСПТ, 2 этаж, зона 5.6, каб. 2.5.
      Здесь фиксируется факт выдачи. Письмо отправьте отдельно.</p>}
    <div className="request-actions">
      {!issued && (['scan','manual','failed'] as const).map(method => <button key={method}
        className={method === 'scan' ? 'new-request-button' : 'back-button'}
        disabled={busy || (method === 'failed' && !!last)} onClick={() => act(method)}>{actions[method]}</button>)}
      {form.status === 'approved' && <button className="save-draft-button" disabled={busy}
        onClick={() => act('archive')}>{actions.archive}</button>}
    </div>
    <small>Срок хранения в архиве — не менее трёх лет. Автор сохраняет доступ к утверждённому экземпляру.</small>
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}
