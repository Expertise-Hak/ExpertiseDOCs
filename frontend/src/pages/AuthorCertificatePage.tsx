import { useEffect, useState } from 'react';
import { generateCertificate, signCertificate, downloadFile, uploadFile } from '../api/forms';
import { downloadBlob } from '../api/download';
import { currentCertificate, detailsError, draftOf, allStudents } from '../api/authorRules';
import type { Form } from '../types';
import { FileUpload } from './FileUpload';
import { DocumentActions } from './DocumentPreview';

function Preview({ id, pdf }: { id: number; pdf: number }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let disposed = false;
    let src = '';
    setError('');
    setUrl('');
    downloadFile(id, pdf).then(blob => {
      if (!disposed) {
        src = URL.createObjectURL(blob);
        setUrl(src);
      }
    }).catch(e => { if (!disposed) setError(e.message); });
    return () => { disposed = true; if (src) URL.revokeObjectURL(src); };
  }, [id, pdf]);
  if (error) return <p role="alert">{error} Попробуйте скачать PDF.</p>;
  return url ? <iframe className="certificate-preview" title="Просмотр справки" width="100%" height="360" src={url} />
    : <p>Открываем PDF…</p>;
}

interface PanelProps {
  form: Form;
  onChange: (form: Form) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}

export function CertificatePanel({ form, onChange, busy, setBusy }: PanelProps) {
  const [error, setError] = useState('');
  const [checked, setChecked] = useState(false);
  const draft = draftOf(form);
  const issue = detailsError(draft);
  const cert = currentCertificate(form);
  async function run(task: () => Promise<Form | void>) {
    setBusy(true);
    setError('');
    try {
      const updated = await task();
      if (updated) { onChange(updated); setChecked(false); }
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }
  function generate() {
    if (cert && !confirm('Создать новую версию? Для неё потребуются новые подписи и скан.')) return;
    run(() => generateCertificate(form.id, form.revision, draft));
  }
  function download(fileId: number, name: string) {
    run(async () => downloadBlob(await downloadFile(form.id, fileId), name));
  }
  return <section className="certificate-card">
    <h2>Авторская справка</h2>
    <p>{form.title || 'Заполните данные заявки'} · {form.print_sheets || '—'} печ. л.</p>
    {issue && <p className="critical">{issue}. Исправьте данные в мастере заявки.</p>}
    {!cert && !!form.certificates?.length && <p className="critical">Данные изменились. Сформируйте новую справку.</p>}
    <button className="new-request-button" disabled={busy || !!issue} onClick={generate}>
      {cert ? 'Сформировать новую версию' : 'Сформировать справку'}
    </button>
    {cert && <>
      <p>Версия {cert.version} · {cert.created_at ? new Date(cert.created_at).toLocaleString('ru') : 'Дата не указана'} · {cert.generation_ms} мс</p>
      <div className="certificate-actions">
        <button disabled={busy} className="save-draft-button" onClick={() => download(cert.pdf, 'certificate-' + form.id + '-v' + cert.version + '.pdf')}>Скачать PDF</button>
        <button disabled={busy} className="save-draft-button" onClick={() => download(cert.docx, 'certificate-' + form.id + '-v' + cert.version + '.docx')}>Скачать DOCX</button>
      </div>
      <Preview key={cert.pdf} id={form.id} pdf={cert.pdf} />
      {!cert.signed_at ? <>
        <p>Распечатайте справку и соберите подписи. В демо фиксируется факт подписания на бумаге.</p>
        <label className="signature-check"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />
          Название и аффилиация сверены. {allStudents(draft)
            ? 'Подписи обучающегося и научного руководителя получены.' : 'Справка подписана автором.'}</label>
        <button className="save-draft-button" disabled={!checked || busy}
          onClick={() => run(() => signCertificate(form.id, form.revision, checked, cert.id))}>Зафиксировать подписание</button>
      </> : <>
        <p>Подписание зафиксировал(а) {cert.signed_by} · {new Date(cert.signed_at).toLocaleString('ru')}</p>
        {cert.scan ? <DocumentActions id={form.id} doc={{ ...cert.scan, label: 'Скан справки' }} load={downloadFile} />
          : <FileUpload key={cert.id} label="Скан с подписями • PDF, JPEG или PNG" accept=".pdf,.jpg,.jpeg,.png"
              busy={busy} setBusy={setBusy} onChange={onChange}
              upload={file => uploadFile(form.id, file, 'certificate_scan', form.revision, cert.id)} />}
      </>}
    </>}
    {busy && <p role="status">Обработка…</p>}
    {error && <div role="alert" className="error">{error}</div>}
  </section>;
}
