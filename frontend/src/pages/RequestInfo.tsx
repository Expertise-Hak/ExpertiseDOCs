import type { Form } from '../types';
import { typeLabel, workingDays } from '../api/authorRules';
import { STATUS_TONES, STATUS_LABELS } from './formStatus';

export function Status({ f }: { f: Pick<Form, 'status' | 'status_label'> }) {
  return <span className={'status-badge tone-' + STATUS_TONES[f.status]}>{f.status_label || STATUS_LABELS[f.status] || f.status}</span>;
}

export function Deadline({ f }: { f: Pick<Form, 'first_disclosure_date' | 'publication_date' | 'status'> }) {
  const end = f.first_disclosure_date || f.publication_date;
  if (!end) return <span>Срок не указан</span>;
  if (f.status === 'approved' || f.status === 'archived') return <span>Раскрытие {end}</span>;
  const days = workingDays(end);
  const overdue = new Date(end + 'T23:59:59.999') < new Date();
  return <span className={days <= 15 ? 'critical' : ''}>
    {overdue ? 'Просрочена' : days <= 15 ? 'Критический срок' : 'Раскрытие'} · {end}
    {!overdue && <small> · рабочих дней: {days}</small>}
  </span>;
}

export function RecordInfo({ f, hideContact = false }: { f: Form; hideContact?: boolean }) {
  const o = f.office;
  return <section className="request-card">
    <h2>{f.title || 'Без названия'}</h2>
    <div className="record-columns">
      <div>
        <p>{typeLabel(f.type)} · {f.language} · {f.print_sheets || '—'} печ. л.</p>
        {f.russian_title && <p>Русское название: {f.russian_title}</p>}
        <p>Направление: {f.field_name} {o?.route && ' · маршрут ' + o.route}</p>
        <p>{f.publication_place} · публикация {f.publication_date}</p>
        <p><Deadline f={f} /></p>
        <p>Подача {f.version && 'v' + f.version} · {f.submitted_at ? new Date(f.submitted_at).toLocaleString('ru') : '—'}</p>
        {o?.accepted && <p>Принята №{o.accepted.number} · {new Date(o.accepted.at).toLocaleString('ru')}</p>}
      </div>
      <div>
        <p><strong>{f.author_name}</strong>{!hideContact && ' · ' + (f.contact || 'Контакт не указан')}{f.student && ' · обучающийся'}</p>
        {f.author_organization && <p>{f.author_organization}</p>}
        {!!f.returns?.length && <details>
          <summary>Возвраты · {f.returns.length}</summary>
          {f.returns.map((r,i) => <p key={i}>{new Date(r.created_at).toLocaleString('ru')} · {r.reason}</p>)}
        </details>}
        {f.coauthors.map((c,i) => <p key={i}>Соавтор: {c.full_name} · {c.organization} · {c.student ? 'обучающийся' : c.work_position}</p>)}
        <p>Редактор: {f.editor || 'Не указан'}</p>
        {f.supervisor && <p>Научный руководитель: {f.supervisor}</p>}
      </div>
    </div>
    {f.original_id && <p>Повторная экспертиза по №{f.original_id} · {f.changes}</p>}
    {o?.external?.map((e,i) => e.result && <p key={i}>Ответ от {new Date(e.result.at).toLocaleString('ru')} · {e.result.text}</p>)}
  </section>;
}
