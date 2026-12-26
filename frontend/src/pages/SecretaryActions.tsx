import { apiRequest } from '../api/client';
import { DateField } from './DateField';
import { dateError, emailError } from '../api/validation';
import { useFieldError } from './useFieldError';
import { lazy, Suspense, useId, useRef, useState } from 'react';
import { createConclusionDraft } from '../api/secretary.real';
import { acceptanceError, checks, demoLimits, exclusion, expertName, experts, last, opinions,
  reasons, registered, routeFor, suggest, teamError } from '../api/secretaryRules';
import { USE_MOCK } from '../api/client';
import { templates } from '../api/directory';
import { MOCK_FIELDS } from '../api/mock';
import type { Form } from '../types';
import type { CheckInput, Command } from '../api/secretary.interface';

export interface ActionProps {
  f: Form;
  run: (cmd: Command, confirmation?: string) => void;
}

export function ConclusionDraft({ form, reload }: { form: Form; reload: () => void }) {
  const id = form.id;
  const proposal = form.conclusion_proposal;
  const [text, setText] = useState(form.conclusion_drafts?.[0]?.content ?? proposal?.text ?? '');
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
    try { setVersion(await createConclusionDraft(id, text, form.event_id)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Не удалось сохранить черновик'); }
    finally { pending.current = false; setBusy(false); }
  }
  return <section className="request-card">
    <h2>Черновик заключения</h2>
    {proposal?.issue && <p className="critical" role="alert">{proposal.issue}</p>}
    <p className="hint-text">Проверьте текст перед сохранением. Каждое сохранение создаёт новую версию.</p>
    {proposal?.text && (proposal.text === text ? <p className="sec-notice">Текст сформирован по согласованным мнениям комиссии.</p> :
      <button type="button" className="back-button" disabled={busy} onClick={() => {
        if (text.trim() && !confirm('Заменить текущий текст формулировками из мнений комиссии?')) return;
        setText(proposal.text!);
        setVersion(undefined);
      }}>Сформировать по мнениям комиссии</button>)}
    {form.conclusion_drafts?.map(d => <details key={d.version}>
      <summary>Черновик №{d.version}</summary><p style={{whiteSpace:'pre-wrap'}}>{d.content}</p>
    </details>)}
    <label className="form-row">Текст заключения *
      <textarea required rows={8} maxLength={20000} value={text} disabled={busy} onChange={e => { setText(e.target.value); setVersion(undefined); }} />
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
      <button className="new-request-button" disabled={busy || !!proposal?.issue || !number.trim() || !day} onClick={register}>
        Подтвердить комплект и зарегистрировать ЭЗ
      </button>
    </>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}

export function Inspection({ f, run, documents }: ActionProps & { documents?: React.ReactNode }) {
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
  const preview = !USE_MOCK && !f.repeat_group && f.status !== 'accepted' && f.group_preview;
  const repeat = f.repeat_group;
  const [panel, setPanel] = useState<'team' | 'documents' | 'return'>('team');
  function openPanel(next: typeof panel) {
    setPanel(next);
    const target = next === 'team' ? 'commission-title' : next === 'documents' ? 'intake-check' : 'return-title';
    requestAnimationFrame(() => document.getElementById(target)?.focus());
  }
  return <>
    {preview && <div role="group" aria-label="Работа с заявкой" className="intake-tabs">
      <button aria-pressed={panel === 'team'} onClick={() => openPanel('team')}>Экспертная группа</button>
      <button aria-pressed={panel === 'documents'} onClick={() => openPanel('documents')}>
        Документы и проверка · {items.filter(([key]) => marks[key]).length}/{items.length}
      </button>
      <button aria-pressed={panel === 'return'} onClick={() => openPanel('return')}>Вернуть автору</button>
    </div>}
    {preview && <div hidden={panel !== 'team'}>
      <CommissionSelection onCheck={() => openPanel('documents')} f={f} run={run} inspection={inspection}
      blocked={!f.revision || !cert ? 'Нет актуальной подачи со справкой' : issue} />
    </div>}
    <div className="inspection-documents" hidden={!!preview && panel !== 'documents'}>
      {documents}
      {(USE_MOCK || (f.revision && cert && f.status !== 'accepted')) && <section className="request-card" id="intake-check" tabIndex={-1}>
        <h2>Проверка комплекта · v{f.version}</h2>
      {repeat && <section>
        <h3>Повторная экспертиза той же комиссией</h3>
        {repeat.members.map(m => <p key={m.id}>{m.name || 'Профиль недоступен'} · {m.chair ? 'Председатель' : 'Эксперт'}</p>)}
        {repeat.issue && <p role="alert" className="error">{repeat.issue}. Обратитесь к администратору и обновите карточку после устранения причины.</p>}
      </section>}
        {!USE_MOCK && <div className="intake-progress">
          <progress aria-label="Проверено пунктов" max={items.length} value={items.filter(([key]) => marks[key]).length} />
          <span>{items.filter(([key]) => marks[key]).length} из {items.length}</span>
        </div>}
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
          {preview && <button className="new-request-button" disabled={!!issue}
            onClick={() => openPanel('team')}>К назначению группы</button>}
        <button className={preview ? 'back-button' : 'new-request-button'} disabled={!!issue || !!repeat?.issue} aria-describedby={issue ? issueId : undefined}
          onClick={() => run({ kind: 'accept', inspection: dirty || !USE_MOCK ? inspection : undefined },
            repeat ? 'Принять исправления и передать той же комиссии?' : 'Принять проверенную заявку №' + f.id + '?')}>
          {repeat ? 'Принять и передать той же комиссии' : preview ? 'Принять без назначения' : 'Принять заявку'}</button>
        </div>
        {issue && <small id={issueId} role="status" className="hint-text">{issue}</small>}
      </section>}
    </div>
    <section hidden={!!preview && panel !== 'return'} className="request-card intake-return">
      <h2 id="return-title" tabIndex={-1}>Возврат автору</h2>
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
        onClick={() => run({ kind: 'return', reason, note: comment, eventId: f.event_id }, 'Вернуть автору с причиной «' + reason + '»?')}>Вернуть на доработку</button>
    </section>
  </>;
}

const ReturnedReviewPdf = lazy(() => import('./ReturnedReviewPdf'));

export function ReturnAfterReview({ f, run }: ActionProps) {
  const [reason, setReason] = useState('');
  const [shareDocuments, setShare] = useState(false);
  const field = useFieldError(reason.trim().length < 3 ? 'Укажите не менее трёх символов' : '');
  return <section className="request-card">
    <h2>Возврат с замечаниями экспертов</h2>
    <p>Передайте автору только разрешённые рекомендации без имён экспертов и служебных сведений.</p>
    <label className="form-row">Причина возврата и рекомендации автору *
      <textarea required {...field.props} minLength={3} maxLength={4000} value={reason} onChange={event => setReason(event.target.value)} />
    </label>
    {field.hint}
    {!USE_MOCK && !!f.review_documents?.length && <>
      <p>Перед отправкой проверьте все файлы. Содержимое и метаданные PDF передаются без изменений.</p>
      <Suspense fallback={<p>Загрузка просмотра…</p>}>
        {f.review_documents.map(document => <ReturnedReviewPdf key={document.id} formId={f.id} document={document} preview />)}
      </Suspense>
      <label className="sec-check"><input type="checkbox" checked={shareDocuments}
        onChange={event => setShare(event.target.checked)} />Разрешаю передачу всех проверенных PDF с замечаниями автору</label>
    </>}
    <button className="withdraw-button" disabled={reason.trim().length < 3}
      onClick={() => run({ kind: 'return', reason: reason.trim(), note: '', eventId: f.event_id, shareDocuments },
        'Вернуть заявку №' + f.id + (shareDocuments ? ' с PDF замечаний?' : ' только с указанной причиной?'))}>Вернуть на доработку</button>
  </section>;
}

function CommissionSelection({ f, run, inspection, blocked, onCheck }: ActionProps & { onCheck?: () => void; inspection?: CheckInput; blocked?: string }) {
  const { minimum, quorum, candidates } = (f.selection ?? f.group_preview)!;
  const start = f.group_preview && f.field_id ? { fieldId: f.field_id, inspection } : undefined;
  const [chair, setChair] = useState(0);
  const chairInputId = useId();
  const [members, setMembers] = useState<number[]>([]);
  const [search, setSearch] = useState('');
  const chosen = candidates.filter(c => members.includes(c.id));
  const chairs = chosen.filter(c => c.chair);
  const visible = candidates.filter(c => c.name.toLocaleLowerCase('ru').includes(search.trim().toLocaleLowerCase('ru')));
  const issue = !candidates.length ? 'Нет подходящих экспертов. Попросите администратора проверить раздел «Направления → Эксперты».' :
    !candidates.some(c => c.chair) ? 'Нет эксперта с полномочиями председателя. Администратор может выдать полномочия в разделе «Председатели».' :
    candidates.length < minimum ? 'Недостаточно доступных экспертов по направлению. Обратитесь к администратору.' :
    chosen.length !== members.length || (chair && !chairs.some(c => c.id === chair)) ? 'Состав изменился. Обновите заявку и выберите группу заново.' :
    members.length < minimum ? 'Добавьте ещё экспертов: ' + (minimum - members.length) :
    !chairs.length ? 'Добавьте эксперта с правом председательства.' :
    !chair ? 'Выберите председателя экспертной группы.' :
    !f.event_id ? 'Обновите заявку перед назначением.' : '';
  const confirmation = [
    inspection && 'Принять заявку №' + f.id,
    start && 'Подтвердить направление «' + f.field_name + '»',
    'Назначить группу — ' + chosen.map(c => c.name).join(', '),
    'Председатель — ' + chosen.find(c => c.id === chair)?.name,
    'Экспертам откроется доступ к материалам. Продолжить?',
  ].filter(Boolean).join('\n');
  function toggle(id: number) {
    setMembers(old => old.includes(id) ? old.filter(member => member !== id) : [...old, id]);
    if (chair === id) setChair(0);
  }
  return <section className="request-card commission-card" aria-labelledby="commission-title">
    <div className="workspace-section-heading">
      <h2 id="commission-title" tabIndex={-1}>Назначение экспертной группы</h2>
      {f.group_preview && <span className="status-badge tone-info">{f.field_name} · маршрут {f.group_preview.route}</span>}
    </div>
    <p className="hint-text">Выберите экспертов, затем назначьте одного из них председателем.</p>
    <div className="commission-layout">
      <div className="commission-candidates">
        <label className="form-row">Поиск эксперта
          <input type="search" placeholder="Фамилия или имя" value={search} onChange={e => setSearch(e.target.value)} />
        </label>
        <p className="hint-text">Найдено {visible.length} из {candidates.length}</p>
        <div className="commission-options">{visible.map(c => <label key={c.id} className={'commission-option' + (members.includes(c.id) ? ' is-selected' : '')}>
          <input type="checkbox" checked={members.includes(c.id)} onChange={() => toggle(c.id)} />
          <span className="candidate-name"><span aria-hidden="true" className="candidate-avatar">{c.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('')}</span>
            <strong>{c.rank ? `№${c.rank} · ` : ''}{c.name}</strong><small>{c.chair ? 'Может быть председателем' : 'Эксперт'}{c.substitute ? ' · замещающий эксперт' : ''}
              {c.load != null && <> · Активных назначений: {c.load}</>}
              {c.accepts_urgent && ' · Принимает срочные'}{c.reserve_only && ' · Резерв'}
            </small>
          </span>
        </label>)}</div>
        {!visible.length && <p className="empty-state">{search ? 'Эксперты не найдены. Измените поисковый запрос.' : 'Доступных экспертов пока нет.'}</p>}
        <p className="hint-text">Кандидаты подходят по направлению и доступны. Сначала основной список, затем резерв. Для критических заявок приоритет у принимающих срочные, далее учитываются замещение и нагрузка.</p>
      </div>
      <aside className="commission-summary" aria-label="Выбранный состав">
        <h3>Состав группы <span>{members.length}</span></h3>
        <p className="hint-text">Минимум {minimum} · кворум {quorum}</p>
        {!chosen.length ? <p className="commission-placeholder">Отметьте экспертов в списке.</p> :
          <ul>{chosen.map(c => <li key={c.id}><span>{c.name}{chair === c.id && <small>Председатель группы</small>}</span>
            <button type="button" className="back-button" aria-label={'Убрать из группы: ' + c.name} onClick={() => toggle(c.id)}>×</button></li>)}</ul>}
        <div className="form-row"><label htmlFor={chairInputId}>Председатель группы</label>
          <select id={chairInputId} value={chair} disabled={!chairs.length} onChange={e => setChair(Number(e.target.value))}>
            <option value={0}>{chairs.length ? 'Выберите председателя' : 'Нет кандидатов'}</option>
            {chairs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        {inspection && <button className="check-link" disabled={!f.revision || !f.certificates?.length}
          onClick={onCheck}>
          {blocked ? 'Проверить документы' : '✓ Комплект проверен'}
        </button>}
        <p className="hint-text" role="status">{issue || blocked || 'Группа готова к назначению. Эксперты получат доступ к материалам заявки.'}</p>
        <button className="new-request-button" disabled={!!issue || !!blocked || !f.event_id}
          onClick={() => run({ kind: 'team', start, members, chair, limits: { minimum, quorum }, eventId: f.event_id },
            confirmation)}>{inspection ? 'Принять и назначить группу' : 'Назначить экспертную группу'}</button>
      </aside>
    </div>
  </section>;
}

export function RouteSelection({ f, run }: ActionProps) {
  const fields = f.active_fields ?? [];
  const [id, setId] = useState(f.field_id ?? 0);
  const selected = fields.find(field => field.id === id);
  const route = f.office?.route;
  const confirmed = !!route && !!selected && id === f.field_id;
  const [editing, setEditing] = useState(false);
  return <div className="secretary-assignment">
    {confirmed && !editing ? <div className="route-saved">
      <span className="status-badge tone-success">Маршрут {route}</span>
      <strong>{selected.name}</strong>
      <button className="back-button" onClick={() => setEditing(true)}>Изменить направление</button>
    </div> : <section className="request-card route-card">
      <div className="workspace-section-heading"><div><p className="workspace-eyebrow">Шаг 1</p><h2>Направление экспертизы</h2></div>
        {confirmed && <span className="status-badge tone-success">Маршрут {route} подтверждён</span>}</div>
      <div className="route-controls"><label className="form-row">Направление
        <select value={selected ? id : 0} onChange={e => setId(Number(e.target.value))}>
          {!selected && <option value={0}>Выберите действующее направление</option>}
          {fields.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
        </select>
      </label>
      {editing && <button className="back-button" onClick={() => { setId(f.field_id ?? 0); setEditing(false); }}>Отмена</button>}
      <button className="new-request-button" disabled={!selected || !f.event_id || confirmed}
        onClick={() => run({ kind: 'route', fieldId: id, eventId: f.event_id },
          'Подтвердить направление «' + selected?.name + '»?')}>Подтвердить направление</button></div>
      <p className="hint-text">Маршрут определяется направлением: А — математическая робототехника, Б — остальные направления.</p>
      {!fields.length && <p role="status">Нет действующих направлений. Администратору нужно добавить или восстановить направление.</p>}
    </section>}
    {route && f.selection && <div hidden={!confirmed || editing}><CommissionSelection key={f.field_id + '-' + f.event_id} f={f} run={run} /></div>}
    {f.group_preview && id === f.field_id
      ? <CommissionSelection f={f} run={run} />
      : (!confirmed || !f.selection) && <section className="request-card commission-locked"><p className="workspace-eyebrow">Шаг 2</p><h2>Назначение экспертной группы</h2>
        <p className="hint-text">{confirmed ? 'Список кандидатов недоступен. Обновите карточку заявки.' : 'Подтвердите направление, чтобы увидеть подходящих экспертов и выбрать председателя.'}</p></section>}
  </div>;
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
