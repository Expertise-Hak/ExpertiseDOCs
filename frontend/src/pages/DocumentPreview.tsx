import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { reviewDocuments } from '../api/reviewDocuments';
import type { User } from '../types';
import { expertApi } from '../api/expert';
import type { Assignment, Attachment } from '../api/expert.interface';
import { wordText } from '../api/wordPreview';
import { checkFile } from '../api/authorRules';
import { downloadBlob, fileSize } from '../api/download';
import { apiRequest, USE_MOCK } from '../api/client';

const ReviewEditor = lazy(() => import('./ReviewEditor'));

function ExternalResultPreview({ formId, fileId, version }: { formId: number; fileId: number; version: number }) {
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ url: string; name: string }>();
  const [error, fail] = useState('');
  useEffect(() => {
    let active = true;
    let url = '';
    setResult(undefined);
    fail('');
    apiRequest<Blob>(`/forms/${formId}/external-result`, {
      headers: { Accept: 'application/octet-stream' }, cache: 'no-store',
    }).then(async blob => {
      if (!blob.size || !(await blob.slice(0, 8).text()).startsWith('%PDF-')) throw Error('Ответ не является читаемым PDF');
      if (!active) return;
      const name = blob instanceof File && blob.name ? blob.name : `Внешний ответ v${version}.pdf`;
      url = URL.createObjectURL(blob.slice(0, blob.size, 'application/pdf'));
      setResult({ url, name });
    }).catch(e => { if (active) fail(e instanceof Error ? e.message : 'Не удалось открыть внешний ответ'); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [formId, fileId, version, attempt]);
  return <section className="request-card">
    <h3>Внешнее заключение · подача v{version}</h3>
    {error && <p role="alert" className="error">{error}
      <button type="button" className="back-button" onClick={() => retry(value => value + 1)}>Повторить просмотр</button>
    </p>}
    {!result && !error && <p role="status">Загружаем внешний ответ…</p>}
    {result && <iframe className="expert-pdf" title={result.name} src={result.url + '#toolbar=0'} />}
  </section>;
}

interface DocumentProps {
  id: number;
  doc: Attachment;
  load: (id: number, fileId: number) => Promise<Blob>;
}

function Preview({ id, doc, load }: DocumentProps) {
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ text?: string; url?: string; error?: boolean; pdf?: boolean }>();
  useEffect(() => {
    let active = true;
    let url = '';
    setResult(undefined);
    async function read() {
      const blob = await load(id, doc.id);
      const name = blob instanceof File && blob.name ? blob.name : doc.name;
      const pdf = /\.pdf$/i.test(name);
      if (/\.docx?$/i.test(name)) {
        const text = await wordText(blob, name);
        if (active) setResult({ text });
        return;
      }
      await checkFile(new File([blob], name), 'abstract');
      if (pdf && (!navigator.pdfViewerEnabled || !(await blob.slice(-2048).text()).includes('%%EOF')))
        throw Error('PDF недоступен');
      if (!active) return;
      const type = pdf ? 'application/pdf' : /\.png$/i.test(name) ? 'image/png' : 'image/jpeg';
      url = URL.createObjectURL(blob.slice(0, blob.size, type));
      setResult({ url, pdf });
    }
    read().catch(() => { if (active) setResult({ error: true }); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [id, doc.id, doc.name, attempt, load]);

  if (!result) return <p role="status">Открываем документ…</p>;
  if (result.error) return <div role="alert" className="error">
    Не удалось открыть документ. Проверьте формат и доступность файла.
    {load === expertApi.preview && ' Техническая ошибка не означает пункт Ж.'}
    <button className="back-button" onClick={() => retry(attempt + 1)}>Повторить просмотр</button>
  </div>;
  if (result.text) return <>
    <small>Текстовый просмотр Word без точной вёрстки, иллюстраций и вложенных объектов.</small>
    <div className="word-preview" tabIndex={0}>{result.text}</div>
  </>;
  return result.pdf ? <iframe className="expert-pdf" title={doc.name} src={result.url + '#toolbar=0'}
    onError={() => setResult({ error: true })} /> :
    <img alt={doc.name} className="expert-scan" src={result.url} draggable={false} onError={() => setResult({ error: true })} />;
}

function Download({ id, doc, load }: DocumentProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try { downloadBlob(await load(id, doc.id), doc.name); }
    catch (e) { setError(e instanceof Error ? e.message : 'Не удалось скачать документ'); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="back-button" disabled={busy} onClick={save} aria-label={'Скачать ' + doc.name}>
      {busy ? 'Скачивание…' : error ? 'Повторить скачивание' : 'Скачать'}
    </button>
    {error && <small className="field-error" role="alert">{error}</small>}
  </>;
}

export function DocumentActions({ previewLoad, ...props }: DocumentProps & { previewLoad?: DocumentProps['load'] }) {
  const [open, setOpen] = useState<'original' | 'prepared'>();
  const { doc } = props;
  return <div className="document-list">
    <span>{doc.label} · {doc.name}{fileSize(doc.size)}</span>
    <div className="request-actions">
      <button type="button" className="back-button" aria-expanded={open === 'original'}
        onClick={() => setOpen(open === 'original' ? undefined : 'original')}>
        {open === 'original' ? 'Закрыть просмотр' : 'Просмотреть'}
      </button>
      {previewLoad && !/\.pdf$/i.test(doc.name) &&
        <button type="button" className="back-button" aria-expanded={open === 'prepared'}
          onClick={() => setOpen(open === 'prepared' ? undefined : 'prepared')}>
          {open === 'prepared' ? 'Закрыть PDF' : 'PDF для экспертизы'}
        </button>}
      <Download {...props} />
    </div>
    {open === 'original' && <Preview {...props} />}
    {open === 'prepared' && previewLoad && <Preview {...props} load={previewLoad}
      doc={{ ...doc, name: doc.name.replace(/\.[^.]+$/, '') + '.pdf' }} />}
  </div>;
}

function ReviewHints({ item, doc }: { item: Assignment; doc: Attachment }) {
  interface Hint {
    page: number; label: string; reason: string; quote: string; before: string; after: string;
  }
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ hints: Hint[]; notice: string }>();
  const [error, fail] = useState('');
  useEffect(() => {
    if (!open) return;
    let active = true;
    setResult(undefined); fail('');
    apiRequest<{ hints: Hint[]; notice: string }>(
      `/expert/assignments/${item.id}/documents/${doc.id}/review/hints`, { cache: 'no-store' })
      .then(value => { if (active) setResult(value); })
      .catch(e => { if (active) fail((e as Error).message || 'Не удалось загрузить подсказки'); });
    return () => { active = false; };
  }, [open, attempt, item.id, doc.id]);
  return <section className="request-card">
    <h3>Подсказки по фрагментам</h3>
    <p className="hint-text">Автоматические подсказки могут ошибаться. Проверьте текст самостоятельно. Они не меняют мнение и не блокируют решение.</p>
    {!open ? <button type="button" className="back-button" onClick={() => setOpen(true)}>Проверить фрагменты</button> : <>
      {!result && !error && <p role="status">Ищем фрагменты в PDF…</p>}
      {error && <p role="alert" className="error">{error}
        <button type="button" className="back-button" onClick={() => setAttempt(value => value + 1)}>Повторить</button>
      </p>}
      {result && <>
        <p className="hint-text">{result.notice}</p>
        {!result.hints.length ? <p role="status">Подсказок нет. Это не подтверждает отсутствие ограничений.</p> :
          result.hints.map((hint, index) => <article key={index} className="sec-divider">
            <strong>{hint.label} · страница {hint.page}</strong>
            <p>{hint.before}<mark>{hint.quote}</mark>{hint.after}</p>
            <p>{hint.reason}</p>
          </article>)}
      </>}
    </>}
  </section>;
}

function ReviewMaterialPreview({ item, doc, user, version }: {
  item: Assignment;
  doc: Attachment;
  user: User;
  version?: number;
}) {
  const load = useCallback(() => reviewDocuments(item, doc, user).pdf(version), [item, doc, user, version]);
  return <Preview key={version ?? 0} id={item.id} load={load}
    doc={{ ...doc, name: doc.name.replace(/\.[^.]+$/, '') + '.pdf' }} />;
}

export function DocumentPreview({ item, documentVersions, onSaved }: {
  item: Assignment;
  documentVersions: Record<number, number>;
  onSaved: (fileId: number, version: number) => void;
}) {
  const { user } = useAuth();
  const [selected, select] = useState<number>();
  const [editing, setEditing] = useState(false);
  const externalResult = [...(item.form.external_review ?? [])].reverse().find(event =>
    event.stage === 'result' && event.file_id && event.submission_version === item.form.version);
  const doc = item.documents.find(d => d.id === selected);
  const material = user?.role === 'expert' && item.form.status === 'under_review' && !item.signed
    && doc?.type === 'material' && (!USE_MOCK || /\.pdf$/i.test(doc.name));
  return <section className="request-card">
    <h2>Материалы</h2>
    {item.externalResult && <p>Внешний ответ — {item.externalResult}</p>}
    {!USE_MOCK && user?.role === 'expert' && item.form.status === 'under_review' && externalResult?.file_id &&
      <ExternalResultPreview formId={item.form.id} fileId={externalResult.file_id} version={externalResult.submission_version} />}
    {!item.documents.length && <p>Документы не приложены.</p>}
    {item.documents.map(d => <button key={d.id} className="back-button" aria-pressed={selected === d.id}
      onClick={() => { setEditing(false); select(d.id); }}>{d.label} · {d.name}{fileSize(d.size)}
      {!USE_MOCK && d.type === 'material' && <small>{documentVersions[d.id]
        ? ' · Разметка сохранена · v' + documentVersions[d.id] : ' · PDF ещё не сохранён'}</small>}
    </button>)}
    {doc && <><strong>{doc.name}</strong>
      {material && <button type="button" className="new-request-button" onClick={() => setEditing(true)}>Открыть редактор</button>}
      {material && user ? <ReviewMaterialPreview key={doc.id} item={item} doc={doc} user={user}
        version={documentVersions[doc.id]} /> : <Preview key={doc.id} id={item.id} doc={doc} load={expertApi.preview} />}
      {!USE_MOCK && <Download key={'download-' + doc.id} id={item.id} doc={doc} load={expertApi.preview} />}
      <button className="back-button" onClick={() => { setEditing(false); select(undefined); }}>Закрыть просмотр</button></>}
    {editing && material && doc && user && <Suspense fallback={<p role="status">Загружаем редактор…</p>}>
      <ReviewEditor key={user.id + ':' + doc.id} item={item} doc={doc} expert={user} onClose={() => setEditing(false)}
        onSaved={version => onSaved(doc.id, version)} />
    </Suspense>}
      {!USE_MOCK && user?.role === 'expert' && item.form.status === 'under_review' && doc?.type === 'material' &&
        <ReviewHints key={item.id + ':' + doc.id + ':' + documentVersions[doc.id]} item={item} doc={doc} />}
    <div className="certificate-actions">
      <a target="_blank" rel="noreferrer" href="https://www.hse.ru/exportcontrol/spiski">Списки контролируемых товаров и технологий</a>
      <a target="_blank" rel="noreferrer" href="https://ecguide.ru/">ecguide.ru</a>
    </div>
  </section>;
}
