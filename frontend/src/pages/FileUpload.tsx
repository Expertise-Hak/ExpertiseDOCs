import { useRef, useState } from 'react';
import { PendingAttachment } from '../api/files.real';
import { fileSize } from '../api/download';
import type { Form } from '../types';

interface Props {
  label: string;
  accept: string;
  busy: boolean;
  setBusy: (value: boolean) => void;
  upload: (file: File) => Promise<Form>;
  onChange: (form: Form) => void;
  confirmReplace?: boolean;
}

export function FileUpload({ label, accept, busy, setBusy, upload, onChange, confirmReplace }: Props) {
  const running = useRef(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<PendingAttachment>();
  async function send(name: string, operation: () => Promise<Form>) {
    if (busy || running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    setNotice(name);
    try {
      const updated = await operation();
      onChange(updated);
      setPending(undefined);
      setNotice('Файл прикреплён к заявке.');
    } catch (e) {
      setNotice('');
      setError(e instanceof Error ? e.message : 'Не удалось загрузить файл. Выберите его повторно.');
      if (e instanceof PendingAttachment) setPending(e);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return <div className="form-row">
    <label className="form-row">{label}
      <input type="file" accept={accept} disabled={busy || !!pending} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file || pending || running.current) return;
        if (confirmReplace && !confirm('При замене материала потребуется новая справка. Продолжить?')) return;
        send('Загрузка… ' + file.name + fileSize(file.size), () => upload(file));
      }} />
    </label>
    {notice && <small role="status">{notice}</small>}
    {error && <small className="field-error" role="alert">{error}</small>}
    {pending && <div className="request-actions">
      <button type="button" className="back-button" disabled={busy}
        onClick={() => send('Обновление…', pending.retry)}>{pending.action}</button>
      <button type="button" className="back-button" disabled={busy}
        onClick={() => { setError(''); setPending(undefined); }}>Отменить повтор</button>
    </div>}
  </div>;
}
