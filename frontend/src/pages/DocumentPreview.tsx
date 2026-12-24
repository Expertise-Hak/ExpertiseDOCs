import { useEffect, useState } from 'react';
import { expertApi } from '../api/expert';
import type { Assignment, Attachment } from '../api/expert.interface';
import { wordText } from '../api/wordPreview';
import { checkFile } from '../api/authorRules';

function Preview({ id, doc }: { id: number; doc: Attachment }) {
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ text?: string; url?: string; error?: boolean }>();
  const pdf = /\.pdf$/i.test(doc.name);
  useEffect(() => {
    let active = true;
    let url = '';
    setResult(undefined);
    async function read() {
      const blob = await expertApi.preview(id, doc.id);
      if (/\.docx?$/i.test(doc.name)) {
        const text = await wordText(blob, doc.name);
        if (active) setResult({ text });
        return;
      }
      await checkFile(new File([blob], doc.name), 'abstract');
      if (pdf && (!navigator.pdfViewerEnabled || !(await blob.slice(-2048).text()).includes('%%EOF')))
        throw Error('PDF недоступен');
      if (!active) return;
      const type = pdf ? 'application/pdf' : /\.png$/i.test(doc.name) ? 'image/png' : 'image/jpeg';
      url = URL.createObjectURL(blob.slice(0, blob.size, type));
      setResult({ url });
    }
    read().catch(() => { if (active) setResult({ error: true }); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [id, doc.id, doc.name, attempt, pdf]);

  if (!result) return <p role="status">Открываем документ…</p>;
  if (result.error) return <div role="alert" className="error">
    Не удалось открыть документ. Проверьте назначение, формат и доступность файла. Техническая ошибка не означает пункт Ж.
    <button className="back-button" onClick={() => retry(attempt + 1)}>Повторить просмотр</button>
  </div>;
  if (result.text) return <>
    <small>Текстовый просмотр Word без точной вёрстки, иллюстраций и вложенных объектов.</small>
    <div className="word-preview" tabIndex={0}>{result.text}</div>
  </>;
  return pdf ? <iframe className="expert-pdf" title={doc.name} src={result.url + '#toolbar=0'}
    onError={() => setResult({ error: true })} /> :
    <img alt={doc.name} className="expert-scan" src={result.url} draggable={false} onError={() => setResult({ error: true })} />;
}

export function DocumentPreview({ item }: { item: Assignment }) {
  const [selected, select] = useState<number>();
  const doc = item.documents.find(d => d.id === selected);
  return <section className="request-card">
    <h2>Материалы</h2>
    {item.externalResult && <p>Внешний ответ — {item.externalResult}</p>}
    {!item.documents.length && <p>Документы не приложены.</p>}
    {item.documents.map(d => <button key={d.id} className="back-button" aria-pressed={selected === d.id}
      onClick={() => select(d.id)}>{d.label} · {d.name}</button>)}
    {doc && <><strong>{doc.name}</strong>
      <Preview key={doc.id} id={item.id} doc={doc} />
      <button className="back-button" onClick={() => select(undefined)}>Закрыть просмотр</button></>}
    <div className="certificate-actions">
      <a target="_blank" rel="noreferrer" href="https://www.hse.ru/exportcontrol/spiski">Списки контролируемых товаров и технологий</a>
      <a target="_blank" rel="noreferrer" href="https://ecguide.ru/">ecguide.ru</a>
    </div>
  </section>;
}
