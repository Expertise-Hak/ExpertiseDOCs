import { useEffect, useMemo, useRef, useState } from 'react';
import { PDFViewer, type Viewer, type ViewerConfig } from '@embedpdf/viewer-react';
import { USE_MOCK } from '../api/client';
import { downloadBlob } from '../api/download';
import type { Assignment, Attachment } from '../api/expert.interface';
import { reviewDocuments, type DraftVersion } from '../api/reviewDocuments';
import type { User } from '../types';
import './reviewEditor.css';

const viewerStrings: ViewerConfig['strings'] = {
  ru: {
    'commands.mode.view': 'Просмотр',
    'commands.mode.annotate': 'Разметка',
    'commands.mode.shapes': 'Фигуры',
    'commands.annotate.highlight': 'Выделить текст',
    'commands.annotate.note': 'Заметка на странице',
    'panel:comments': 'Комментарии',
    'history:undo': 'Отменить действие',
    'history:redo': 'Повторить действие',
  },
};

const viewerFeatures: ViewerConfig['features'] = {
  'documents.open': false,
  'documents.download': false,
  'documents.tabs': false,
  forms: false,
  signatures: false,
  pages: false,
  stamps: false,
  redaction: false,
  attachments: false,
};

interface EditorProps {
  item: Assignment;
  doc: Attachment;
  expert: User;
  onClose: () => void;
  onSaved: (version: number) => void;
}

export default function ReviewEditor({ item, doc, expert, onClose, onSaved }: EditorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const viewer = useRef<Viewer>();
  const changes = useRef(0);
  const [file, setFile] = useState<File>();
  const [versions, setVersions] = useState<DraftVersion[]>([]);
  const [history, setHistory] = useState(0);
  const api = useMemo(() => reviewDocuments(item, doc, expert), [item, doc, expert]);
  const [status, setStatus] = useState('');
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [attempt, retry] = useState(0);
  const [ready, setReady] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const identity = useMemo(() => ({ displayName: expert.full_name || expert.email }), [expert.full_name, expert.email]);
  const { id: formId } = item.form;
  const pdfName = doc.name.replace(/\.[^.]+$/, "") + ".pdf";

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  useEffect(() => {
    let active = true;
    async function open() {
      const drafts = await api.list();
      if (active) setVersions(drafts);
      const pdf = await api.pdf(drafts[0]?.version ?? 0);
      if (!(await pdf.slice(0, 1024).text()).includes('%PDF-')) throw Error('Редактору нужен читаемый PDF.');
      if (!active) return;
      setFile(new File([pdf], pdfName, { type: 'application/pdf' }));
      if (drafts.length) setStatus('Открыт черновик v' + drafts[0].version + '.');
    }
    open().catch(error => {
      if (active) setLoadError(error instanceof Error ? error.message : 'Не удалось открыть PDF.');
    });
    return () => { active = false; };
  }, [api, attempt, pdfName]);

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function connect(instance: Viewer) {
    viewer.current = instance;
    const markChanged = () => {
      changes.current++;
      setDirty(true);
      setStatus('Есть несохранённые изменения.');
    };
    instance.documents.onOpened(({ documentId }) => {
      const annotation = instance.forDocument(documentId).get('annotation');
      annotation.onCreated(markChanged);
      annotation.onUpdated(markChanged);
      annotation.onDeleted(markChanged);
      setReady(true);
    });
    instance.watch(() => Number(instance.commands.canExecute('history:undo')) +
      2 * Number(instance.commands.canExecute('history:redo')), setHistory, { immediate: true });
    instance.commands.onExecuted(({ commandId }) => {
      if (commandId === 'history:undo' || commandId === 'history:redo') markChanged();
    });
  }

  function close() {
    if (!busy && (!dirty || window.confirm('Закрыть редактор без сохранения последних изменений?'))) onClose();
  }

  async function act(run: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setActionError('');
    try {
      await run();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Не удалось обработать PDF.');
    } finally {
      setBusy(false);
    }
  }

  function save(download: boolean) {
    const current = viewer.current;
    if (!current || !ready || !file) return;
    void act(async () => {
      const changeAtStart = changes.current;
      const bytes = await current.documents.download(undefined, { mode: 'rewrite' });
      const pdf = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
      if (download) {
        downloadBlob(pdf, pdfName.replace(/\.pdf$/i, '') + ' — с замечаниями.pdf');
        return;
      }
      const { version, previous_version } = await api.save(pdf, versions[0]?.version ?? 0);
      setVersions([{ version, saved_at: new Date().toISOString() },
        ...versions.filter(item => item.version === previous_version)]);
      onSaved(version);
      if (changeAtStart === changes.current) {
        setDirty(false);
        setStatus('Личный черновик сохранён · v' + version + '.');
      }
    });
  }

  function restore(version: number) {
    const source = version ? 'резервный черновик v' + version : 'исходный PDF';
    if (!confirm('Открыть ' + source + '? Несохранённые изменения будут потеряны.')) return;
    void act(async () => {
      const pdf = await api.pdf(version);
      setReady(false);
      setHistory(0);
      setLoadError('');
      setFile(new File([pdf], pdfName, { type: 'application/pdf' }));
      setDirty(true);
      setStatus('Открыт ' + source + '. Сохраните его как текущую версию.');
    });
  }

  function reset() {
    const annotation = viewer.current?.tryGet('annotation');
    if (!annotation || !confirm('Удалить все пометки и комментарии в этом PDF?')) return;
    void act(async () => {
      const notes = annotation.list().filter(item => item.subtype !== 'widget' && item.subtype !== 'link' &&
        item.subtype !== 'file-attachment' && item.subtype !== 'popup' && annotation.canDelete(item.ref));
      if (!notes.length) return;
      annotation.selection.select(notes.map(item => item.ref));
      const result = await annotation.selection.delete();
      if (result.failed.length) throw Error('Часть пометок не удалось удалить.');
    });
  }

  return <dialog ref={dialog} className="review-editor" aria-labelledby="review-editor-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="review-editor-header">
      <div>
        <h2 id="review-editor-title">Разметка документа</h2>
        <p>Заявка №{formId} · {doc.name}</p>
      </div>
      <button type="button" className="back-button" onClick={close} disabled={busy}>К заявке</button>
    </div>
    <div className="review-editor-tools">
      <div className="review-editor-actions">
        <button type="button" className="new-request-button" disabled={!ready || busy}
          onClick={() => void save(false)}>Сохранить личный черновик</button>
        <button type="button" className="back-button" disabled={!ready || busy}
          onClick={() => save(true)}>Скачать PDF</button>
        <button type="button" className="back-button" disabled={busy || !(history & 1)}
          onClick={() => void act(async () => { await viewer.current?.commands.execute('history:undo'); })}>Назад</button>
        <button type="button" className="back-button" disabled={busy || !(history & 2)}
          onClick={() => void act(async () => { await viewer.current?.commands.execute('history:redo'); })}>Вперёд</button>
        <button type="button" className="back-button" disabled={!ready || busy} onClick={reset}>Сбросить разметку</button>
        {versions.length > 1 && <button type="button" className="back-button" disabled={busy}
          onClick={() => restore(versions[1].version)}>Открыть резервную версию</button>}
        {versions.length > 0 && (loadError || actionError) &&
          <button type="button" className="back-button" disabled={busy}
            onClick={() => restore(0)}>Открыть исходный PDF</button>}
      </div>
      <p className="hint-text" role="status">{status || (USE_MOCK ? 'Личный черновик хранится в этом браузере.' : 'Сохраните изменения перед подписанием.')}</p>
    </div>
    {actionError && <p className="review-editor-message error" role="alert">{actionError}</p>}
    {loadError && <div className="review-editor-message error" role="alert">
      {loadError} <button type="button" className="back-button"
        onClick={() => { setLoadError(''); retry(attempt + 1); }}>Повторить загрузку</button>
    </div>}
    {file ? <div className="review-editor-viewer">
      <PDFViewer src={file} locale="ru" strings={viewerStrings} features={viewerFeatures} identity={identity}
        style={{ width: '100%', height: '100%' }} warnBeforeLeaving={false} onReady={connect} />
    </div> : !loadError && <p className="review-editor-message" role="status">Открываем PDF…</p>}
  </dialog>;
}
