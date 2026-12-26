import type { Form } from '../types';

export function PreviousOpinions({ rows }: { rows: Form['previous_opinions'] }) {
  if (!rows?.length) return null;
  return <details className="request-card">
    <summary>Прежние мнения · {rows.length} · в текущем рассмотрении не учитываются</summary>
    {rows.map(({ submission_version, recorded_at, opinion }, index) => <section key={index}>
      <h3>Подача {submission_version ?? 'без номера'} · {opinion.author}</h3>
      <p>{new Date(recorded_at).toLocaleString('ru')} · Решение {opinion.decision}</p>
      {Object.entries(opinion.wording).map(([code, value]) => <p key={code}>{code} — {value}</p>)}
      <p className="opinion-text">{opinion.reason}</p>
      {opinion.missing && <p>{opinion.missing}</p>}
    </section>)}
  </details>;
}
