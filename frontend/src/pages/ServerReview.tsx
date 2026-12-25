import { useEffect, useRef, useState } from 'react';
import { reviewOptions, saveReview, type ReviewOption } from '../api/expert.real';

interface Props {
  id: number;
  lock: (busy: boolean) => void;
  onSubmitted: () => Promise<void>;
}

export function ServerReview({ id, lock, onSubmitted }: Props) {
  const [options, setOptions] = useState<ReviewOption[]>();
  const [ids, setIds] = useState<number[]>([]);
  const [reason, setReason] = useState('');
  const [error, fail] = useState('');
  const [saved, setSaved] = useState(false);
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
    if (pending.current || !confirm(submit
      ? 'Отправить мнение и завершить назначение? Изменить мнение после отправки нельзя.'
      : 'Сохранить текущие данные вместо предыдущего черновика?')) return;
    pending.current = true;
    lock(true);
    fail('');
    try {
      await saveReview(id, ids, reason, submit);
      if (submit) await onSubmitted();
      else setSaved(true);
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
      <p className="hint-text">Для отправки выберите хотя бы один пункт. Сервер сохраняет черновик, но не возвращает его содержимое при повторном открытии.</p>
      {options.map(option => <label key={option.id} className="sec-check">
        <input type="checkbox" checked={ids.includes(option.id)} onChange={event => {
          setIds(event.target.checked ? [...ids, option.id] : ids.filter(value => value !== option.id));
          setSaved(false);
        }} />
        <span>{option.code} · {option.label}{option.description && <small className="hint-text"> — {option.description}</small>}</span>
      </label>)}
      <label className="form-row">Обоснование
        <textarea maxLength={4000} value={reason} onChange={event => { setReason(event.target.value); setSaved(false); }} />
      </label>
      <div className="request-actions">
        <button disabled={saved || (!ids.length && !reason.trim())} onClick={() => save(false)}>Сохранить черновик</button>
        <button className="new-request-button" disabled={!ids.length} onClick={() => save(true)}>Отправить мнение</button>
      </div>
      {saved && <p role="status">Черновик сохранён</p>}
    </>}
  </section>;
}
