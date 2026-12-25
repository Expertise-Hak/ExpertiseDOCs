import { useEffect, useState } from 'react';
import { expertApi } from '../api/expert';
import type { Assignment, Attachment } from '../api/expert.interface';
import { wordText } from '../api/wordPreview';
import { checkFile } from '../api/authorRules';
import { downloadBlob, fileSize } from '../api/download';
import { USE_MOCK } from '../api/client';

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

export function DocumentActions(props: DocumentProps) {
  const [open, setOpen] = useState(false);
  const { doc } = props;
  return <div className="document-list">
    <span>{doc.label} · {doc.name}{fileSize(doc.size)}</span>
    <div className="request-actions">
      <button type="button" className="back-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Закрыть просмотр' : 'Просмотреть'}
      </button>
      <Download {...props} />
    </div>
    {open && <Preview {...props} />}
  </div>;
}

export function DocumentPreview({ item }: { item: Assignment }) {
  const [selected, select] = useState<number>();
  const doc = item.documents.find(d => d.id === selected);
  return <section className="request-card">
    <h2>Материалы</h2>
    {item.externalResult && <p>Внешний ответ — {item.externalResult}</p>}
    {!item.documents.length && <p>Документы не приложены.</p>}
    {item.documents.map(d => <button key={d.id} className="back-button" aria-pressed={selected === d.id}
      onClick={() => select(d.id)}>{d.label} · {d.name}{fileSize(d.size)}</button>)}
    {doc && <><strong>{doc.name}</strong>
      <Preview key={doc.id} id={item.id} doc={doc} load={expertApi.preview} />
      {!USE_MOCK && <Download key={'download-' + doc.id} id={item.id} doc={doc} load={expertApi.preview} />}
      <button className="back-button" onClick={() => select(undefined)}>Закрыть просмотр</button></>}
    <div className="certificate-actions">
      <a target="_blank" rel="noreferrer" href="https://www.hse.ru/exportcontrol/spiski">Списки контролируемых товаров и технологий</a>
      <a target="_blank" rel="noreferrer" href="https://ecguide.ru/">ecguide.ru</a>
    </div>
  </section>;
}
