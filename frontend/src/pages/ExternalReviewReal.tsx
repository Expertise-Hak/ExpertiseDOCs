import { useState } from 'react';
import { apiRequest } from '../api/client';
import type { Form } from '../types';

const labels: Record<string, string> = {
  waiting: 'Ожидает подготовки служебной записки', po: 'Передана в ПО', feu: 'Согласована ПО и передана в ФЭУ',
  cispt: 'Согласована ФЭУ и передана в ЦИСПТ', approved: 'СЗ согласована ЦИСПТ',
  returned: 'СЗ возвращена на исправление', sent: 'Материалы направлены на внешнюю экспертизу', result: 'Получен ответ',
};

export function ExternalReviewReal({ form, secretary, refresh }: {
  form: Form; secretary: boolean; refresh: () => void;
}) {
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [recipient, setRecipient] = useState('');
  const [file, setFile] = useState<File>();
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const events = (form.external_review ?? []).filter(row => row.submission_version === form.version);
  const current = events[events.length - 1];
  const next = current?.stage === 'waiting' || current?.stage === 'returned' ? 'po' :
    current?.stage === 'po' ? 'feu' : current?.stage === 'feu' ? 'cispt' :
      current?.stage === 'cispt' ? 'approved' : current?.stage === 'approved' ? 'sent' : undefined;

  async function act(stage: string) {
    const eventId = secretary ? form.event_id : form.revision;
    if (!eventId || busy) return;
    setBusy(true); fail('');
    try {
      if (stage === 'result') {
        if (!file) throw Error('Выберите PDF внешнего ответа');
        const data = new FormData();
        data.set('event_id', String(eventId));
        data.set('note', note.trim());
        data.set('file', file);
        await apiRequest(`/secretary/forms/${form.id}/external-result`, { method: 'POST', body: data });
      } else {
        await apiRequest(`/forms/${form.id}/external`, { method: 'POST', body: JSON.stringify({
          event_id: eventId, stage, note: note.trim(), recipient: recipient.trim(), reference: reference.trim(),
        }) });
      }
      setNote(''); setReference(''); setRecipient(''); setFile(undefined); refresh();
    } catch (e) { fail((e as Error).message); }
    finally { setBusy(false); }
  }

  return <section className="request-card">
    <h2>Дополнительная экспертиза</h2>
    <p>Согласование служебной записки фиксируется вручную. Письма автоматически не отправляются.</p>
    {!current && secretary && <>
      <label className="form-row">Основание для внешней экспертизы *
        <textarea value={note} maxLength={4000} onChange={e => setNote(e.target.value)} />
      </label>
      <label className="form-row">Ответственный адресат *
        <input value={recipient} maxLength={255} onChange={e => setRecipient(e.target.value)} />
      </label>
      <button className="new-request-button" disabled={busy || note.trim().length < 3 || !recipient.trim()}
        onClick={() => act('waiting')}>Начать согласование СЗ</button>
    </>}
    {events.map((item, index) => <p key={index}><strong>{labels[item.stage] ?? item.stage}</strong>
      {' · '}{new Date(item.created_at).toLocaleString('ru')}{item.reference && ' · ' + item.reference}
      {item.note && ' · ' + item.note}</p>)}
    {secretary && next && next !== 'po' && <>
      {next === 'feu' || next === 'cispt' || next === 'approved' || next === 'sent' ? <label className="form-row">Комментарий *
        <textarea value={note} maxLength={4000} onChange={e => setNote(e.target.value)} />
      </label> : null}
      <button className="new-request-button" disabled={busy || (next === 'sent' && note.trim().length < 3)} onClick={() => act(next)}>
        {next === 'feu' ? 'Зафиксировать согласование ПО' : next === 'cispt' ? 'Зафиксировать согласование ФЭУ' :
          next === 'approved' ? 'Зафиксировать согласование ЦИСПТ' : 'Зафиксировать внешнюю отправку'}
      </button>
      {['po', 'feu', 'cispt'].includes(current?.stage ?? '') && <>
        <label className="form-row">Причина возврата записки *
          <textarea value={note} maxLength={4000} onChange={e => setNote(e.target.value)} />
        </label>
        <button className="save-draft-button" disabled={busy || note.trim().length < 3}
          onClick={() => act('returned')}>Вернуть СЗ автору на исправление</button>
      </>}
    </>}
    {secretary && current?.stage === 'sent' && <>
      <label className="form-row">Результат внешнего рассмотрения *
        <textarea value={note} maxLength={4000} onChange={e => setNote(e.target.value)} />
      </label>
      <label className="form-row">PDF внешнего ответа *
        <input type="file" accept="application/pdf,.pdf" onChange={e => setFile(e.target.files?.[0])} />
      </label>
      <button className="new-request-button" disabled={busy || !file || note.trim().length < 3}
        onClick={() => act('result')}>Передать ответ комиссии</button>
    </>}
    {!secretary && (current?.stage === 'waiting' || current?.stage === 'returned') && <>
      <p>Подготовьте и загрузите СЗ в Тессу. После этого отметьте передачу записки в ПО.</p>
      <label className="form-row">Номер служебной записки *
        <input value={reference} maxLength={500} onChange={e => setReference(e.target.value)} />
      </label>
      <label className="form-row">Комментарий
        <textarea value={note} maxLength={4000} onChange={e => setNote(e.target.value)} />
      </label>
      <button className="new-request-button" disabled={busy || !reference.trim()} onClick={() => act('po')}>
        Отметить передачу СЗ в ПО
      </button>
    </>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}
