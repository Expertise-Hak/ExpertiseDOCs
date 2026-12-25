import { apiRequest } from '../api/client';
import { DateField } from './DateField';
import { dateError, emailError } from '../api/validation';
import { useFieldError } from './useFieldError';
import { useId, useRef, useState } from 'react';
import { createConclusionDraft } from '../api/secretary.real';
import { acceptanceError, checks, demoLimits, exclusion, expertName, experts, last, opinions,
  reasons, registered, routeFor, suggest, teamError } from '../api/secretaryRules';
import { USE_MOCK } from '../api/client';
import { templates } from '../api/directory';
import { MOCK_FIELDS } from '../api/mock';
import type { Form } from '../types';
import type { Command } from '../api/secretary.interface';

export interface ActionProps {
  f: Form;
  run: (cmd: Command, confirmation?: string) => void;
}

export function ConclusionDraft({ form, reload }: { form: Form; reload: () => void }) {
  const id = form.id;
  const [text, setText] = useState(form.conclusion_drafts?.[0]?.content ?? '');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState<number | undefined>(form.conclusion_drafts?.[0]?.version);
  const [number, setNumber] = useState('');
  const [day, setDay] = useState('');
  async function register() {
    if (pending.current || !version || !number.trim() || !day ||
      !confirm('Подтвердить комплект мнений и зарегистрировать ЭЗ №' + number.trim() + ', версия ' + version +
        '? Текст будет зафиксирован и передан всем членам комиссии.')) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await apiRequest('/secretary/forms/' + id + '/registration', {
        method: 'POST', body: JSON.stringify({ version, number: number.trim(), registered_on: day }),
      });
      reload();
    } catch (e) { setError((e as Error).message); }
    finally { pending.current = false; setBusy(false); }
  }
  const [error, setError] = useState('');
  const pending = useRef(false);
  async function save() {
    if (pending.current || !text.trim() || !confirm('Создать новую версию черновика заключения?')) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try { setVersion(await createConclusionDraft(id, text)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Не удалось сохранить черновик'); }
    finally { pending.current = false; setBusy(false); }
  }
  return <section className="request-card">
    <h2>Черновик заключения</h2>
    <p className="hint-text">Сохранение создаёт новую версию. Черновик не является утверждённым заключением.</p>
    {form.conclusion_drafts?.map(d => <details key={d.version}>
      <summary>Черновик №{d.version}</summary><p style={{whiteSpace:'pre-wrap'}}>{d.content}</p>
    </details>)}
    <label className="form-row">Текст заключения *
      <textarea required value={text} disabled={busy} onChange={e => { setText(e.target.value); setVersion(undefined); }} />
    </label>
    <button className="save-draft-button" disabled={busy || !text.trim() || version !== undefined} onClick={save}>
      {busy ? 'Сохранение…' : 'Создать черновик'}</button>
    {version !== undefined && <>
      <p role="status">Сохранён черновик версии {version}</p>
      <label className="form-row">Регистрационный номер ЭЗ
        <input value={number} maxLength={100} disabled={busy} onChange={e => setNumber(e.target.value)} />
      </label>
      <label className="form-row">Дата регистрации
        <input type="date" value={day} disabled={busy} onChange={e => setDay(e.target.value)} />
      </label>
      <button className="new-request-button" disabled={busy || !number.trim() || !day} onClick={register}>
        Подтвердить комплект и зарегистрировать ЭЗ
      </button>
    </>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}

export function Inspection({ f, run }: ActionProps) {
  const prior = last(f.office?.checks);
  const saved = prior?.version === f.version ? prior : undefined;
  const [marks, setMarks] = useState(saved?.marks ?? {});
  const [paper, setPaper] = useState(saved?.originals ?? false);
  const [note, setNote] = useState(saved?.note ?? '');
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  const items = checks(f);
  const cert = f.certificates?.[0];
  const inspection = { marks, originals: paper, note, certificateId: cert?.id };
  const dirty = !saved || saved.note !== note || paper !== saved.originals ||
    items.some(([key]) => !!marks[key] !== !!saved.marks[key]);
  const issueId = useId();
  const reasonField = useFieldError(reason.trim().length < 3 ? 'Укажите не менее трёх символов' : '');
  const issue = USE_MOCK ? acceptanceError(f, { marks, version: f.version ?? 0 })
    : !cert?.signed_at || !cert.scan ? 'Нужны подписанная справка и скан'
    : items.some(([key]) => !marks[key]) ? 'Завершите проверку комплекта' : '';
  return <>
    {(USE_MOCK || (f.revision && cert && f.status !== 'accepted')) && <section className="request-card">
      <h2>Проверка комплекта · v{f.version}</h2>
      <p className="hint-text">Отметьте все обязательные пункты. При приёме проверка сохранится автоматически.</p>
      {items.map(([key, label]) => <label key={key} className="sec-check">
        <input type="checkbox" checked={!!marks[key]} onChange={e => setMarks({ ...marks, [key]: e.target.checked })} />
        {label}
      </label>)}
      <label className="sec-check sec-divider"><input type="checkbox" checked={paper}
        onChange={e => setPaper(e.target.checked)} /> Бумажные оригиналы получены (отдельная отметка)</label>
      <label className="form-row">Внутреннее замечание
        <textarea maxLength={4000} value={note} onChange={e => setNote(e.target.value)} />
      </label>
      <div className="request-actions">
        <button className="save-draft-button" disabled={!dirty}
          onClick={() => run({ kind: 'check', ...inspection })}>Сохранить проверку</button>
        <button className="new-request-button" disabled={!!issue} aria-describedby={issue ? issueId : undefined}
          onClick={() => run({ kind: 'accept', inspection: dirty || !USE_MOCK ? inspection : undefined }, 'Принять проверенную заявку №' + f.id + '?')}>Принять заявку</button>
      </div>
      {issue && <small id={issueId} role="status" className="hint-text">{issue}</small>}
    </section>}
    <section className="request-card">
      <h2>Возврат автору</h2>
      <label className="form-row">Причина возврата *
        {!USE_MOCK ? <textarea required {...reasonField.props} minLength={3} maxLength={4000} value={reason} onChange={e => setReason(e.target.value)} /> :
        <select required value={reason} onChange={e => setReason(e.target.value)}>
          <option value="">Выберите причину…</option>
          {reasons.map(r => <option key={r}>{r}</option>)}
        </select>}
      </label>
      {USE_MOCK && <label className="form-row">Пояснение автору
        <textarea maxLength={3800} value={comment} onChange={e => setComment(e.target.value)} />
      </label>}
      {!USE_MOCK && reasonField.hint}
      <button className="withdraw-button" disabled={!reason || (!USE_MOCK && reason.trim().length < 3)}
        onClick={() => run({ kind: 'return', reason, note: comment }, 'Вернуть автору с причиной «' + reason + '»?')}>Вернуть на доработку</button>
    </section>
  </>;
}

export function ReturnAfterReview({ f, run }: ActionProps) {
  const [reason, setReason] = useState('');
  return <section className="request-card">
    <h2>Возврат с замечаниями экспертов</h2>
    <p>Автор получит подтверждённый PDF от каждого эксперта.</p>
    <label className="form-row">Причина возврата
      <textarea required minLength={3} maxLength={4000} value={reason} onChange={event => setReason(event.target.value)} />
    </label>
    <button className="withdraw-button" disabled={reason.trim().length < 3}
      onClick={() => run({ kind: 'return', reason: reason.trim(), note: '' },
        'Вернуть заявку №' + f.id + ' и передать автору PDF с замечаниями экспертов?')}>Вернуть на доработку</button>
  </section>;
}

function CommissionSelection({ f, run }: ActionProps) {
  const { minimum, quorum, candidates } = f.selection!;
  const chairs = candidates.filter(c => c.chair);
  const [chair, setChair] = useState(chairs[0]?.id ?? 0);
  const [members, setMembers] = useState(() => {
    const ids = candidates.map(c => c.id).slice(0, minimum);
    if (chair && !ids.includes(chair)) ids[ids.length - 1] = chair;
    return ids;
  });
  const issue = !chairs.length ? 'Нет доступного эксперта с полномочиями председателя.' :
    members.length < minimum ? 'Не хватает экспертов: ' + (minimum - members.length) : '';
  return <section className="request-card">
    <h2>Состав комиссии · маршрут {f.office?.route}</h2>
    <p>Выбрано {members.length} из {candidates.length}. Минимум {minimum}, кворум {quorum}.</p>
    <label className="form-row">Председатель
      <select value={chair} disabled={!chairs.length} onChange={event => {
        const id = Number(event.target.value);
        setChair(id);
        if (!members.includes(id)) setMembers(members.map(member => member === chair ? id : member));
      }}>
        {!chairs.length && <option value={0}>Нет кандидатов</option>}
        {chairs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </label>
    {candidates.map(c => <label key={c.id} className="sec-check">
      <input type="checkbox" checked={members.includes(c.id)} disabled={c.id === chair}
        onChange={e => setMembers(e.target.checked ? [...members, c.id] : members.filter(id => id !== c.id))} />
      {c.name}{c.id === chair ? ' · председатель' : ''}{c.substitute ? ' · замещение' : ''}
    </label>)}
    {issue && <p role="status">{issue}</p>}
    <button className="new-request-button" disabled={!!issue || !f.event_id}
      onClick={() => run({kind:'team', members, chair, limits:{minimum, quorum}, eventId:f.event_id},
        'Назначить комиссию и открыть экспертам доступ к материалам?')}>Начать экспертизу</button>
  </section>;
}

export function RouteSelection({ f, run }: ActionProps) {
  const fields = f.active_fields ?? [];
  const [id, setId] = useState(f.field_id ?? 0);
  const selected = fields.find(field => field.id === id);
  const route = f.office?.route;
  return <><section className="request-card">
    <h2>Направление и маршрут</h2>
    <label className="form-row">Направление экспертизы
      <select value={selected ? id : 0} onChange={event => setId(Number(event.target.value))}>
        {!selected && <option value={0}>Выберите действующее направление</option>}
        {fields.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
      </select>
    </label>
    <p className="hint-text">{route ? 'Сохранён маршрут ' + route + ' · ' + f.field_name :
      'Маршрут А для математической робототехники, Б для остальных направлений.'}</p>
    {!fields.length && <p role="status">В справочнике нет действующих направлений.</p>}
    <button className="save-draft-button" disabled={!selected || !f.event_id || (!!route && id === f.field_id)}
      onClick={() => run({ kind: 'route', fieldId: id, eventId: f.event_id },
        'Подтвердить направление «' + selected?.name + '»?')}>Подтвердить маршрут</button>
  </section>
    {selected && id === f.field_id && f.selection && <CommissionSelection f={f} run={run} />}
  </>;
}

export function Assignment({ f, run }: ActionProps) {
  const [fieldId, setField] = useState(f.field_id ?? 0);
  const field = MOCK_FIELDS.find(item => item.id === fieldId);
  const old = last(f.office?.teams);
  const route = f.office?.route;
  const confirmed = !!route && !!field && fieldId === f.field_id && field.name === f.field_name;
  const { minimum, quorum } = old ?? demoLimits[route ?? 'Б'];
  const limits = { minimum, quorum };
  const [selection, setSelection] = useState(() => old
    ? { members: old.members, chair: old.chair } : suggest(f, limits.minimum));
  const { members, chair } = selection;
  const issue = teamError(f, { ...selection, ...limits });
  return <>
    {f.status === 'accepted' && <section className="request-card">
      <h2>Направление и маршрут</h2>
      <label className="form-row">Уточните направление
        <select value={field ? fieldId : 0} onChange={e => setField(Number(e.target.value))}>
          {!field && <option value={0}>Выберите действующее направление…</option>}
          {MOCK_FIELDS.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
        </select>
      </label>
      <p>Маршрут {field && routeFor(field.name)} · А для математической робототехники, Б для остальных направлений</p>
      <button className="save-draft-button" disabled={!field || confirmed}
        onClick={() => run({ kind: 'route', fieldId })}>Подтвердить маршрут</button>
    </section>}
    {route && (old || confirmed) && <section className="request-card">
      <h2>{old ? 'Изменение состава' : 'Назначение комиссии'} · маршрут {route}</h2>
      {!old && <small>Параметры демо задаёт администратор отдельно для каждого маршрута.</small>}
      <p>Выбрано {members.length} из {limits.minimum} необходимых · кворум {limits.quorum}</p>
      <button className="save-draft-button" onClick={() => setSelection(suggest(f, limits.minimum))}>Подобрать автоматически</button>
      {experts.map(e => {
        const excluded = exclusion(f, e);
        return <label className="sec-check" key={e.id}>
          <input type="checkbox" disabled={!!excluded && !members.includes(e.id)} checked={members.includes(e.id)} onChange={event => {
            const add = event.target.checked;
            setSelection({ members: add ? [...members, e.id] : members.filter(x => x !== e.id),
              chair: !add && chair === e.id ? 0 : chair });
          }} />
          <span>{e.name} {excluded && <small> · {excluded}</small>}
            {e.substitute && <small> · замещает {expertName(e.substitute)}</small>}</span>
        </label>;
      })}
      <label className="form-row">Председатель *
        <select required value={chair} onChange={e => setSelection({ members, chair: Number(e.target.value) })}>
          <option value={0}>Выберите эксперта…</option>
          {experts.filter(e => e.chair && members.includes(e.id)).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
      </label>
      {issue && <small>{issue}</small>}
      <button className="new-request-button" disabled={!!issue}
        onClick={() => run({ kind: 'team', members, chair, limits }, old
          ? 'Изменить состав? Выбывшие эксперты потеряют доступ по назначению.' : 'Назначить комиссию и начать экспертизу?')}>
        {old ? 'Обновить состав' : 'Назначить комиссию'}
      </button>
    </section>}
  </>;
}

export function Review({ f, run }: ActionProps) {
  const summary = opinions(f);
  const team = last(f.office?.teams);
  const [text, setText] = useState('');
  const [number, setNumber] = useState('');
  const [date, setDate] = useState('');
  const registration = useFieldError(dateError(date));
  const [recipient, setRecipient] = useState(f.contact ?? '');
  const destination = useFieldError(emailError(recipient));
  const numberField = useFieldError(number.trim() ? '' : 'Укажите номер ЭЗ');
  const bodyField = useFieldError(text.trim() ? '' : summary.external ? 'Укажите основание' : 'Заполните текст заключения');
  const [notified, setNotified] = useState(false);
  return <>
    <section className="request-card">
      <h2>Мнения комиссии · раунд {f.office?.round ?? 1}</h2>
      <p>Действительных мнений {summary.rows.length} из {team?.members.length ?? 0} · кворум {team?.quorum ?? '—'}</p>
      {summary.rows.map(r => <p className="opinion-text" key={r.expert}><strong>{expertName(r.expert)} · v{r.version} · {new Date(r.signed).toLocaleString('ru')}</strong> — {r.text}</p>)}
      {summary.missing && <p>Ж · недостаточно сведений. Необходимо уточнение, регистрация заблокирована.</p>}
      {!summary.complete && <p>Ожидаются остальные подписанные мнения. Достижение кворума само по себе не означает согласие.</p>}
      {(!!summary.invalid.size || !!summary.duplicates.size) && <p className="critical">Некорректные или повторяющиеся мнения исключены из подсчёта.</p>}
      {summary.disagreement && <p className="critical">Нет единого мнения или выбран пункт Д. Обычная регистрация недоступна.</p>}
    </section>
    {summary.external ? <section className="request-card">
      <h2>Дополнительная экспертиза</h2>
      <label className="form-row">Основание *<textarea required {...bodyField.props} value={text} onChange={e => setText(e.target.value)} />{bodyField.hint}</label>
      <label className="form-row">Адресат письма ЦИСПТ *<input type="email" required {...destination.props} value={recipient} onChange={e => setRecipient(e.target.value)} />{destination.hint}</label>
      <label className="sec-check"><input type="checkbox" checked={notified} onChange={e => setNotified(e.target.checked)} />
        Отметить уведомление автора о порядке подготовки СЗ в демо. Реальное письмо не отправляется.</label>
      <button className="new-request-button" disabled={!notified}
        onClick={() => [destination.check(), bodyField.check()].every(Boolean) && run({ kind: 'external', reason: text, recipient, notified }, 'Начать дополнительную экспертизу?')}>
        Запросить служебную записку
      </button>
    </section> : <>
      {f.status === 'collected' && summary.ready && <section className="request-card">
        <h2>Регистрация экспертного заключения</h2>
        {f.office?.route && <p>Вводный текст · {templates[f.office.route] ??
          'Шаблон отключён. Обратитесь к администратору.'}</p>}
        <p>Проверьте формулировку по решению комиссии. Подписанные мнения войдут в документ вместе с текстом ниже. Регистрация не означает утверждение.</p>
        <div className="author-grid">
          <label className="form-row">Номер ЭЗ *<input required {...numberField.props} maxLength={50} value={number} onChange={e => setNumber(e.target.value)} />{numberField.hint}</label>
          <DateField label="Дата регистрации" required field={registration} value={date} onChange={setDate} />
        </div>
        <label className="form-row">Текст заключения *<textarea required {...bodyField.props} value={text} onChange={e => setText(e.target.value)} />{bodyField.hint}</label>
        <button className="new-request-button"
          onClick={() => [registration.check(), numberField.check(), bodyField.check()].every(Boolean) && run({ kind: 'register', number, date, text, heading: f.office?.route && templates[f.office.route] }, 'Зарегистрировать ЭЗ №' + number + ' и передать его на подписание?')}>
          Сформировать PDF и DOCX и зарегистрировать
        </button>
      </section>}
      {!summary.missing && <Assignment f={f} run={run} />}
    </>}
  </>;
}

export function ExternalReview({ f, run }: ActionProps) {
  const current = last(f.office?.external);
  const [file, setFile] = useState<File>();
  const [text, setText] = useState('');
  if (!current) return null;
  return <section className="request-card">
    <h2>Внешняя экспертиза</h2>
    <p>{current.reason} · адресат {current.recipient} · уведомление {new Date(current.notified).toLocaleString('ru')}</p>
    {!current.sent ? <>
      {f.memo?.stage !== 'approved' && <p>Отправка заблокирована до получения согласованной СЗ.</p>}
      <button className="new-request-button" disabled={f.memo?.stage !== 'approved'}
        onClick={() => run({ kind: 'send' }, 'Зафиксировать внешнюю отправку в демо?')}>Зафиксировать внешнюю отправку</button>
    </> : <>
      <p>СЗ {current.reference} · отправка {new Date(current.sent).toLocaleString('ru')} · {current.sender}</p>
      {current.clarification && <p>Требуется уточнение: {current.clarification}</p>}
      <label className="form-row">Текст ответа или вопрос для уточнения<textarea value={text} onChange={e => setText(e.target.value)} /></label>
      <label className="form-row">Внешний документ (Word, PDF, PNG, JPEG до 30 МБ)
        <input type="file" accept=".doc,.docx,.pdf,.png,.jpg,.jpeg" onChange={e => setFile(e.target.files?.[0])} />
      </label>
      <div className="request-actions">
        <button className="save-draft-button" disabled={!text.trim()} onClick={() => run({ kind: 'clarify', note: text })}>Оставить на уточнении</button>
        <button className="new-request-button" disabled={!file || !text.trim()}
          onClick={() => file && run({ kind: 'result', text, file }, 'Передать ответ на повторное рассмотрение комиссии?')}>
          Приложить ответ и уведомить комиссию
        </button>
      </div>
    </>}
  </section>;
}

export function Issue({ f, run }: ActionProps) {
  const reg = f.office?.registration;
  const archive = f.office?.archive;
  if (!registered(f) || !reg) return <p>Для выдачи и архивирования нужны утверждённая версия, номер, дата и подписи.</p>;
  return <section className="request-card">
    <h2>ЭЗ №{reg.number} от {reg.date} · v{f.conclusion?.version}</h2>
    {f.conclusion?.approvedCopy && <p><strong>Решение комиссии</strong> · {f.conclusion.approvedCopy.result}</p>}
    <p className="opinion-text">{f.conclusion?.content}</p>
    {f.office?.issued && <p>Выдачу отметил(а) {f.office.issued.by}</p>}
    <p>Подписи: {reg.signatures.join(', ')}</p>
    <p>Утверждение: {f.conclusion?.confirmed_by} · {new Date(f.conclusion!.confirmed_at!).toLocaleString('ru')}</p>
    <p>Скан передают ответным письмом. Оригинал — ЦИСПТ, 2 этаж, зона 5.6, каб. 2.5.</p>
    {f.delivery ? <p>{f.delivery}</p> : <>
      <p>Ручная фиксация в демо. Реальные письма не отправляются.</p>
      <div className="request-actions">
        <button className="new-request-button" onClick={() => run({ kind: 'issue', method: 'scan' }, 'Подтвердить передачу скана в демо?')}>Подтвердить передачу скана</button>
        <button className="save-draft-button" onClick={() => run({ kind: 'issue', method: 'failed' })}>Отметить ошибку отправки</button>
        <button className="save-draft-button" onClick={() => run({ kind: 'issue', method: 'manual' }, 'Подтвердить ручную выдачу?')}>Ручная выдача</button>
      </div>
    </>}
    {archive ? <p>В архиве с {new Date(archive.at).toLocaleDateString('ru')} · хранить минимум до {new Date(archive.until).toLocaleDateString('ru')}</p>
      : <button className="save-draft-button" onClick={() => run({ kind: 'archive' }, 'Поместить утверждённое ЭЗ в архив?')}>Передать в архив</button>}
  </section>;
}
