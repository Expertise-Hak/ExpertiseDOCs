import { decisions, opinionText, reviewErrors, originalClauses } from '../api/expertRules';
import type { ServerDraft } from '../api/expert.interface';
import { useEffect, useRef, useState } from 'react';
import { reviewOptions, saveReview, type ReviewOption } from '../api/expert.real';

interface Props {
  id: number;
  draft?: ServerDraft | null;
  materialIds: number[];
  documentVersions: Record<number, number>;
  lock: (busy: boolean) => void;
  onDirty: (dirty: boolean) => void;
  onSubmitted: () => Promise<void>;
}

export function ServerReview({ id, draft, materialIds, documentVersions, lock, onDirty, onSubmitted }: Props) {
  const [options, setOptions] = useState<ReviewOption[]>();
  const [ids, setIds] = useState<number[]>(draft?.option_ids ?? []);
  const [reason, setReason] = useState(draft?.reason ?? '');
  const [decision, setDecision] = useState(draft?.decision ?? '');
  const [missing, setMissing] = useState(draft?.missing ?? '');
  const chosen = options?.filter(item => ids.includes(item.id)) ?? [];
  const wording = Object.fromEntries(chosen.map(o => [o.code, o.label + (o.description ? ' — ' + o.description : '')]));
  const codes = Object.keys(wording);
  const input = { codes, decision, reason, missing };
  const supported = codes.every(code => Object.prototype.hasOwnProperty.call(originalClauses, code)) && chosen.length === ids.length &&
    (!decision || Object.prototype.hasOwnProperty.call(decisions, decision));
  const issue = supported ? Object.values(reviewErrors(input)).find(Boolean) : 'Проверьте действующие пункты А–Ж';
  const [confirmedVersion, confirmVersion] = useState<string>();
  const documentSnapshot = JSON.stringify(documentVersions);
  const readyToConfirm = materialIds.every(id => documentVersions[id] > 0);
  const confirmed = readyToConfirm && confirmedVersion === documentSnapshot;
  const revision = useRef(draft?.updated_at ?? null);
  const [error, fail] = useState('');
  const snapshot = JSON.stringify([ids, reason, decision, missing]);
  const [savedSnapshot, setSavedSnapshot] = useState(snapshot);
  const dirty = savedSnapshot !== snapshot;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const [retry, setRetry] = useState(0);
  const pending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    fail('');
    reviewOptions(controller.signal).then(items => {
      if (!controller.signal.aborted) setOptions(items);
    }).catch(() => {
      if (!controller.signal.aborted) fail('Не удалось загрузить пункты экспертизы');
    });
    return () => controller.abort();
  }, [retry]);

  async function save(submit: boolean) {
    if (pending.current || (submit && !confirmed) || !confirm(submit
      ? 'Подтвердить мнение от своего имени и завершить назначение? Изменить мнение после отправки нельзя.'
      : 'Сохранить текущие данные вместо предыдущего черновика?')) return;
    pending.current = true;
    lock(true);
    fail('');
    try {
      revision.current = await saveReview(id, ids, reason, submit, revision.current, {
        decision, missing: codes.includes('Ж') ? missing : '', wording,
        document_confirmed: submit && confirmed, document_versions: submit ? documentVersions : {},
      });
      if (submit) await onSubmitted();
      else setSavedSnapshot(snapshot);
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Не удалось сохранить мнение');
    } finally {
      pending.current = false;
      lock(false);
    }
  }

  return <section className="request-card">
    <h2>Экспертное мнение</h2>
    {error && <p role="alert" className="error">{error}</p>}
    {!options && !error && <p role="status">Загрузка пунктов экспертизы…</p>}
    {!options && error && <button onClick={() => setRetry(retry + 1)}>Повторить загрузку</button>}
    {options?.length === 0 && <p className="empty-state">Нет активных пунктов экспертизы. Обратитесь к секретарю.</p>}
    {!!options?.length && <>
      <p className="hint-text">Выберите применимые пункты. Черновик виден только вам. После подтверждения изменить мнение нельзя.</p>
      {ids.some(id => !options.some(o => o.id === id)) && <p role="alert">
        Часть критериев больше не действует. Пересмотрите выбор.
        <button onClick={() => {
          setIds(ids.filter(id => options.some(o => o.id === id)));
        }}>Убрать недействующие критерии</button>
      </p>}
      {options.map(option => <label key={option.id} className="sec-check">
        <input type="checkbox" checked={ids.includes(option.id)} onChange={event => {
          setIds(event.target.checked ? [...ids, option.id] : ids.filter(value => value !== option.id));
        }} />
        <span>{option.code} · {option.label}{option.description && <small className="hint-text"> — {option.description}</small>}</span>
      </label>)}
      <label className="form-row">Обоснование
        <textarea maxLength={4000} value={reason} onChange={event => setReason(event.target.value)} />
      </label>
      {codes.includes('Ж') && <label className="form-row">Каких сведений не хватает?
        <textarea maxLength={4000} value={missing} onChange={event => setMissing(event.target.value)} />
      </label>}
      <label className="form-row">Итоговое решение
        <select value={decision} onChange={event => setDecision(event.target.value)}>
          <option value="">Выберите решение</option>
          {Object.entries(decisions).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select>
      </label>
      {supported && codes.length > 0 && <section>
        <h3>Текст мнения</h3>
        <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{opinionText(input, wording)}</p>
      </section>}
      {issue && <p role="status">{issue}</p>}
      <p className="hint-text">Подтверждение в аккаунте фиксирует ваше имя, время и версию мнения. Оно не заменяет юридически значимую электронную подпись.</p>
      {!readyToConfirm && <p role="status">Откройте редактор и сохраните PDF каждого материала перед подписанием.</p>}
      <label className="sec-check"><input type="checkbox" checked={confirmed} disabled={!readyToConfirm}
        onChange={event => confirmVersion(event.target.checked ? documentSnapshot : undefined)} />
        Я проверил разметку всех материалов и подтверждаю сохранённые версии PDF.
      </label>
      <div className="request-actions">
        <button className="save-draft-button" disabled={!dirty} onClick={() => save(false)}>Сохранить черновик</button>
        <button className="new-request-button" disabled={!!issue || !confirmed} onClick={() => save(true)}>Отправить мнение</button>
      </div>
      {dirty ? <p role="status">Есть несохранённые изменения</p> :
        revision.current && <p role="status">Черновик сохранён · {new Date(revision.current).toLocaleString('ru')}</p>}
    </>}
  </section>;
}
