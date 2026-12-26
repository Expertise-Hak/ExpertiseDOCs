import { useState } from 'react';
import { PDFViewer, type ViewerConfig } from '@embedpdf/viewer-react';
import { downloadBlob } from '../api/download';
import { downloadReturnedDocument } from '../api/reviewDocuments';
import type { ReturnedReviewDocument } from '../types';

const features: ViewerConfig['features'] = { 'documents.open': false, 'documents.tabs': false, 'documents.download': false };
const strings: ViewerConfig['strings'] = { ru: { 'panel:comments': 'Комментарии' } };

export default function ReturnedReviewPdf({ formId, document, preview = false, loadPdf }: {
  formId: number;
  document: ReturnedReviewDocument;
  preview?: boolean;
  loadPdf?: (formId: number, objectId: string) => Promise<Blob>;
}) {
  const [file, setFile] = useState<File>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load(download: boolean) {
    if (busy) return;
    if (open && !download) {
      setOpen(false);
      return;
    }
    setError('');
    setBusy(true);
    try {
      const pdf = file ?? new File([await (loadPdf ?? ((id, objectId) =>
        downloadReturnedDocument(id, objectId, preview)))(formId, document.id)],
        document.filename, { type: 'application/pdf' });
      setFile(pdf);
      if (download) downloadBlob(pdf, pdf.name);
      else setOpen(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не удалось открыть PDF.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="document-list">
    <strong>{document.expert || document.filename}</strong>
    <div className="request-actions">
      <button className="back-button" type="button" disabled={busy} aria-expanded={open}
        onClick={() => void load(false)}>{open ? 'Закрыть PDF' : 'Посмотреть PDF'}</button>
      <button className="back-button" type="button" disabled={busy} onClick={() => void load(true)}>Скачать PDF</button>
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    {open && file && <PDFViewer src={file} readOnly locale="ru" strings={strings} features={features}
      style={{ width: '100%', height: 'min(650px, 75dvh)' }} />}
  </div>;
}
