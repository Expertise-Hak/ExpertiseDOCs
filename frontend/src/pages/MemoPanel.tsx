import { useState } from 'react';
import { secretaryApi } from '../api/secretary';
import { updateMemo } from '../api/forms';
import { memoStages } from '../api/authorRules';
import type { Form, Memo } from '../types';

const steps: Memo['stage'][] = ['waiting', 'po', 'feu', 'cispt', 'approved'];

export function MemoPanel({ form, onChange, secretary = false }: { form: Form; onChange: (form: Form) => void; secretary?: boolean }) {
  const memo = form.memo!;
  const [reference, setReference] = useState(memo.reference ?? '');
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const index = Math.max(0, steps.indexOf(memo.stage));
  const next = steps[index + 1];

  async function record(stage: Memo['stage']) {
    setBusy(true);
    setError('');
    try {
      const change: Memo = {
        reference: reference.trim(), stage, comment: stage === 'returned' ? comment.trim() : undefined,
      };
      const updated = secretary
        ? await secretaryApi.execute(form.id, form.revision, { kind: 'memo', memo: change })
        : await updateMemo(form.id, form.revision, change);
      setComment('');
      onChange(updated);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="request-card">
    <h2>Служебная записка</h2>
    <strong>{memoStages[memo.stage]}</strong>
    {secretary ? <p>Зафиксируйте фактические этапы по сведениям ответственного автора. Согласующие по порядку — ПО, ФЭУ, ЦИСПТ.</p> : <p>После письма ЦИСПТ подготовьте бумажную СЗ, подпишите её у руководителя проекта или НЦ и загрузите в Тессу в раздел «Прочие СЗ».</p>}
    <p>Порядок согласования • ПО → ФЭУ → ЦИСПТ. Внешняя отправка возможна только после получения согласованной СЗ.</p>
    <p>Демо • отмечайте только уже состоявшиеся этапы вручную. Связи с Тессой и отправки писем нет.</p>
    {memo.comment && <p role="alert">Исправьте записку. Причина возврата: {memo.comment}</p>}
    {index === 0 ? <label className="form-row">Номер или ссылка на СЗ
      <input value={reference} disabled={busy} onChange={e => setReference(e.target.value)} />
    </label> : <p>СЗ • {memo.reference}</p>}
    {next ? <>
      <button className="new-request-button" disabled={busy || !reference.trim()} onClick={() => record(next)}>
        {['Отметить передачу в ПО', 'ПО согласовало • передано в ФЭУ', 'ФЭУ согласовало • передано в ЦИСПТ', 'Отметить получение согласованной СЗ в ЦИСПТ'][index]}
      </button>
      {index > 0 && <details>
        <summary>Записку вернули на исправление</summary>
        <label className="form-row">Причина возврата<input value={comment} disabled={busy} onChange={e => setComment(e.target.value)} /></label>
        <button className="save-draft-button" disabled={busy || !comment.trim()} onClick={() => record('returned')}>Зафиксировать возврат</button>
      </details>}
    </> : !secretary && <p>Ожидайте дальнейшего уведомления о внешней экспертизе.</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
