import { useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import { decisions } from '../api/expertRules';
import { PreviousOpinions } from './PreviousOpinions';
import type { Form } from '../types';

interface Mark {
  actor_id: number;
  actor_name: string;
  recorded_at: string;
  action: 'agree' | 'disagree' | 'approve';
  reason: string;
}

export interface Edition {
  version: number;
  number: string;
  registered_on: string;
  document: {
    submission_version?: number;
    title: string; content: string; result: string; chair: number; quorum: number;
    members: { user_id: number; author: string; wording: Record<string, string>; reason: string; version: number;
      decision: string; at: string }[];
  };
  marks: Mark[];
}

export interface InboxItem extends Edition { form_id: number; viewer: number; previous_opinions?: Form['previous_opinions'] }

const labels = { agree: 'Согласен', disagree: 'Не согласен', approve: 'Утверждено' };

export function EditionPanel({ edition, item, refresh }: {
  edition: Edition; item?: InboxItem; refresh?: () => Promise<void>;
}) {
  const { document: doc, marks, number, version } = edition;
  const [reason, setReason] = useState('');
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const agreed = marks.filter(m => m.action === 'agree');
  const stop = marks.some(m => m.action === 'disagree');
  const approved = marks.some(m => m.action === 'approve');
  const mine = agreed.some(m => m.actor_id === item?.viewer);
  const memberIds = new Set(doc.members.map(member => member.user_id));
  const votes = new Set(agreed.filter(mark => memberIds.has(mark.actor_id)).map(mark => mark.actor_id));
  const quorum = memberIds.size >= doc.quorum && memberIds.size === doc.members.length;
  const complete = quorum && votes.size === memberIds.size;

  async function act(action: Mark['action']) {
    if (!item || pending.current || !confirm((action === 'approve' ? 'Утвердить' :
        action === 'agree' ? 'Подтвердить согласие с' : 'Зафиксировать несогласие с') +
        ' ЭЗ №' + number + ' (версия ' + version + ')? Изменить решение нельзя.')) return;
    pending.current = true;
    setBusy(true);
    fail('');
    try {
      await apiRequest('/expert/conclusions/' + item.form_id, {
        method: 'POST', body: JSON.stringify({ version, action, reason: action === 'disagree' ? reason : '' }),
      });
      await refresh?.();
    } catch (e) { fail((e as Error).message); }
    finally { pending.current = false; setBusy(false); }
  }

  return <section className="request-card">
    <h2>ЭЗ №{number} · версия {version}</h2>
    {item && <p>Заявка №{item.form_id} {item.viewer === doc.chair &&
      <span className="role-badge role-chair">Председатель КВЭК</span>}</p>}
    {!!doc.submission_version && <p>Рассмотрена подача {doc.submission_version}</p>}
    <PreviousOpinions rows={item?.previous_opinions} />
    <p>{doc.title} · {edition.registered_on}</p>
    <strong>{doc.result}</strong>
    <p className="opinion-text">{doc.content}</p>
    <h3>Подтверждения комиссии · {votes.size} из {doc.members.length}</h3>
    <p className={quorum ? 'sec-notice' : 'critical'}>
      Кворум {quorum ? 'достигнут' : 'не достигнут'} при регистрации ЭЗ.
      {' '}Подписанных мнений — {memberIds.size}, для кворума нужно {doc.quorum}.
      {' '}Для утверждения требуется согласие всех членов комиссии с версией {version}.
    </p>
    {doc.members.map(m => <details key={m.user_id}>
      <summary>{m.author}{m.user_id === doc.chair && ' · Председатель'} · {
        marks.find(mark => mark.actor_id === m.user_id && mark.action !== 'approve')?.action === 'disagree' ?
          'Не согласен' : agreed.some(mark => mark.actor_id === m.user_id) ? 'Согласен' : 'Ожидается'}</summary>
      <p>Мнение · версия {m.version}{m.at && ' · ' + new Date(m.at).toLocaleString('ru')}</p>
      {m.decision && <strong>Решение — {decisions[m.decision] ?? m.decision}</strong>}
      {Object.entries(m.wording).map(([code, label]) => <p key={code}>{code} — {label}</p>)}
      <p className="opinion-text">Обоснование — {m.reason}</p>
    </details>)}
    {marks.map(m => <p key={m.actor_id + m.action}>{m.actor_name} · {labels[m.action]} · {
      new Date(m.recorded_at).toLocaleString('ru')} {m.reason}</p>)}
    {stop && <p role="alert">Зафиксировано несогласие. Утверждение остановлено.</p>}
    {item && !approved && !stop && <>
      <p>Решение фиксируется в аккаунте без юридически значимой электронной подписи.</p>
      {!mine ? <>
        <label className="form-row">Причина несогласия
          <textarea disabled={busy} maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} />
        </label>
        <div className="request-actions">
          <button className="new-request-button" disabled={busy || !!reason.trim()} onClick={() => act('agree')}>Подтвердить ЭЗ</button>
          <button disabled={busy || !reason.trim()} onClick={() => act('disagree')}>Зафиксировать несогласие</button>
        </div>
      </> : complete && doc.chair === item.viewer ?
        <button className="new-request-button" disabled={busy} onClick={() => act('approve')}>Утвердить ЭЗ как председатель</button>
        : <p>{complete ? 'Ожидается утверждение председателем' : 'Ожидаются остальные члены комиссии'}</p>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
