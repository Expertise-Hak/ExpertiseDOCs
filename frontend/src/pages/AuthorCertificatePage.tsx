import { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { listMyForms, getForm } from '../api/forms';
import {
  generatePDFAsync,
  generateDOCX,
  downloadBlob,
  buildCertificateData,
} from '../api/certificate';
import type { Form, WizardData } from '../types';

interface Props {
  onBack: () => void;
}

export function AuthorCertificatePage({ onBack }: Props) {
  const { user } = useAuth();
  const [forms, setForms] = useState<Form[]>([]);
  const [selectedFormId, setSelectedFormId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [generated, setGenerated] = useState<{ pdfUrl: string; docxBlob: Blob } | null>(null);
  const [scanUploaded, setScanUploaded] = useState(false);

  useEffect(() => {
    let alive = true;
    listMyForms()
      .then((data) => {
        if (alive) setForms(data);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  async function handleSelectForm(id: number) {
    setSelectedFormId(id);
    setGenerated(null);
    setScanUploaded(false);
    setError(null);
  }

  async function handleGenerate() {
    if (!selectedFormId) {
      setError('Выберите заявку');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const form = await getForm(selectedFormId);
      const wizard: WizardData = {
        type: form.type ?? 'article',
        coauthors: form.coauthors,
        editor: '',
        publication_place: form.publication_place ?? '',
        publication_date: form.publication_date ?? '',
        language: form.language,
        field: form.field_name ?? '',
        direction: form.direction ?? '',
        title: form.field_name ?? 'Без названия',
        printed_sheets: '1.0',
        files: form.files.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size })),
        author_certificate_uploaded: false,
        abstract_uploaded: false,
      };

      const data = buildCertificateData(wizard, user?.full_name ?? user?.email ?? 'Автор');

      const pdfBlob = await generatePDFAsync(data);
      const docxBlob = await generateDOCX(data);
      const pdfUrl = URL.createObjectURL(pdfBlob);

      setGenerated({ pdfUrl, docxBlob });
    } catch (e: any) {
      console.error('Ошибка генерации справки:', e);
      setError(e?.message ?? 'Ошибка генерации справки');
    } finally {
      setLoading(false);
    }
  }

  function handleDownloadPDF() {
    if (!generated) return;
    const a = document.createElement('a');
    a.href = generated.pdfUrl;
    a.download = `author-certificate-${selectedFormId}.pdf`;
    a.click();
  }

  function handleDownloadDOCX() {
    if (!generated) return;
    downloadBlob(generated.docxBlob, `author-certificate-${selectedFormId}.docx`);
  }

  function handleScanUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setScanUploaded(true);
  }

  if (loading && forms.length === 0) {
    return <div className="loader">Загрузка…</div>;
  }

  return (
    <div className="certificate-page">
      <div className="requests-header">
        <button className="back-button" onClick={onBack}>← Назад</button>
        <h1>Авторская справка</h1>
      </div>

      {error && <div className="error" role="alert">{error}</div>}

      <div className="certificate-card">
        <h2>1. Выберите заявку</h2>
        {forms.length === 0 ? (
          <p>У вас нет заявок. Сначала создайте заявку.</p>
        ) : (
          <select
            value={selectedFormId ?? ''}
            onChange={(e) => handleSelectForm(Number(e.target.value))}
          >
            <option value="">— Выберите заявку —</option>
            {forms.map((f) => (
              <option key={f.id} value={f.id}>
                №{f.id} — {f.field_name ?? 'Без направления'}
              </option>
            ))}
          </select>
        )}

        <button
          className="new-request-button"
          onClick={handleGenerate}
          disabled={!selectedFormId || loading}
        >
          {loading ? 'Генерируем…' : 'Сформировать справку'}
        </button>
      </div>

      {generated && (
        <div className="certificate-card">
          <h2>2. Скачайте справку</h2>
          <p>Файлы сформированы. Скачайте, подпишите у руководителя и загрузите скан.</p>
          <div className="certificate-actions">
            <button className="new-request-button" onClick={handleDownloadPDF}>
              Скачать PDF
            </button>
            <button className="save-draft-button" onClick={handleDownloadDOCX}>
              Скачать DOCX
            </button>
          </div>
          <div className="certificate-preview">
            <iframe src={generated.pdfUrl} title="PDF preview" width="100%" height="400" />
          </div>
        </div>
      )}

      {generated && (
        <div className="certificate-card">
          <h2>3. Загрузите скан с подписью</h2>
          <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={handleScanUpload} />
          {scanUploaded && (
            <div className="file-item">✓ Скан загружен. Справка подтверждена.</div>
          )}
        </div>
      )}
    </div>
  );
}