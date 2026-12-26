import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { apiRequest } from '../api/client';

export function useAdminRows<T>(path: string) {
  const [rows, setRows] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, fail] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    fail('');
    apiRequest<T[]>(path, { signal, cache: 'no-store' }).then(items => {
      if (!signal.aborted) setRows(items);
    }).catch(e => {
      if (!signal.aborted) fail(e.message);
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [path, revision]);
  const reload = () => setRevision(n => n + 1);
  const status = loading ? <p role="status">Загрузка…</p> : error ?
    <div role="alert" className="error">{error} <button type="button" className="back-button" onClick={reload}>Повторить</button></div> : null;
  return { rows, status, reload };
}

export function AdminDialog({ title, children, close, save, submit = 'Сохранить', disabled }: {
  title: string; children: ReactNode; close: () => void;
  save: (values: FormData) => Promise<void>; submit?: string; disabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  useLayoutEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={ref} className="account-editor admin-dialog" aria-label={title}
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <h2>{title}</h2>
    <form onSubmit={async e => {
      e.preventDefault();
      if (busy || disabled) return;
      const values = new FormData(e.currentTarget);
      setBusy(true);
      fail('');
      try { await save(values); }
      catch (e) { fail((e as Error).message); }
      finally { setBusy(false); }
    }}>
      <fieldset disabled={busy}>{children}</fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="request-actions">
        <button className="new-request-button" disabled={busy || disabled}>{busy ? 'Сохранение…' : submit}</button>
        <button type="button" className="back-button" disabled={busy} onClick={close}>Отмена</button>
      </div>
    </form>
  </dialog>;
}

export async function allAccounts<T extends { id: number }>(signal?: AbortSignal) {
  const accounts = new Map<number, T>();
  for (;;) {
    const params = accounts.size ? '?skip=' + accounts.size : '';
    const batch = await apiRequest<T[]>('/admin/users' + params, { signal, cache: 'no-store' });
    const previous = accounts.size;
    for (const account of batch) accounts.set(account.id, account);
    if (batch.length < 50) return [...accounts.values()];
    if (accounts.size === previous) throw Error('Список пользователей изменился. Обновите страницу.');
  }
}
