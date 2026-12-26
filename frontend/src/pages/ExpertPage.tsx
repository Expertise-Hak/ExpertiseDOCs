import { apiRequest } from '../api/client';
import { PreviousOpinions } from './PreviousOpinions';
import { EditionPanel, type InboxItem } from './EditionPanel';
import { ChairPanel } from './ChairPanel';
import { ServerReview } from './ServerReview';
import { useEffect, useRef, useState } from 'react';
import { ApiError, USE_MOCK } from '../api/client';
import { expertApi } from '../api/expert';
import type { Assignment, AssignmentRow, ExpertCommand, ReviewInput } from '../api/expert.interface';
import { clauses, decisions, opinionText, reviewErrors } from '../api/expertRules';
import { ExpertAvailability } from './ExpertAvailability';
import { DashboardPage } from './DashboardPage';
import { DocumentPreview } from './DocumentPreview';
import { Deadline, RecordInfo, Status } from './RequestInfo';
import { useFieldError } from './useFieldError';

interface ActionProps {
  item: Assignment;
  run: (cmd: ExpertCommand, confirmation?: string) => void;
}

function OpinionEditor({ item, run }: ActionProps) {
  const [documentConfirmed, confirmDocument] = useState(false);
  const [values, set] = useState<ReviewInput>(item.draft ?? { codes: [], decision: '', reason: '', missing: '' });
  const inactive = values.codes.filter(code => !clauses[code]);
  const errors = reviewErrors(values);
  if (inactive.length) errors.codes = 'Снимите отметки с деактивированных пунктов';
  const codes = useFieldError(errors.codes);
  const reason = useFieldError(errors.reason);
  const decision = useFieldError(errors.decision);
  const missing = useFieldError(errors.missing);
  function sign() {
    if (!documentConfirmed || ![codes.check(), reason.check(), decision.check(), missing.check()].every(Boolean)) return;
    run({ kind: 'sign', input: values, preview: opinionText(values) }, 'Подписать мнение по заявке №' + item.form.id + ' v' +
      item.form.version + ' в раунде ' + item.round + '? После подписания мнение нельзя редактировать.');
  }
  return <section className="request-card">
    <h2>Мотивированное мнение · раунд {item.round}</h2>
    {item.draft && <small>Черновик сохранён {new Date(item.draft.updated).toLocaleString('ru')}</small>}
    <fieldset {...codes.props} onBlur={e => {
      if (!e.currentTarget.contains(e.relatedTarget)) codes.props.onBlur();
    }}>
      <legend>Применимые пункты приложения А *</legend>
      {inactive.map(code => <label key={code} className="sec-check">
        <input type="checkbox" checked onChange={() => set({...values,codes:values.codes.filter(c => c !== code)})} />
        {code} · пункт деактивирован
      </label>)}
      {Object.entries(clauses).map(([key, text]) => <label key={key} className="sec-check">
        <input type="checkbox" checked={values.codes.includes(key)}
          onChange={e => set({ ...values, codes: e.target.checked ?
            [...values.codes, key] : values.codes.filter(code => code !== key) })} />
        <span><strong>{key}</strong> — {text}</span>
      </label>)}
      {codes.hint}
    </fieldset>
    <label className="form-row">Решение эксперта *
      <select {...decision.props} required value={values.decision} onChange={e => set({...values, decision:e.target.value})}>
        <option value="">Выберите решение</option>
        {Object.entries(decisions).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
      {decision.hint}
    </label>
    <label className="form-row">Обоснование *
      <textarea required {...reason.props} value={values.reason} onChange={e => set({...values, reason:e.target.value})} />
      {reason.hint}
    </label>
    {values.codes.includes('Ж') && <label className="form-row">Какие сведения отсутствуют? *
      <textarea required {...missing.props} value={values.missing} onChange={e => set({...values, missing:e.target.value})} />
      {missing.hint}
    </label>}
    <h3>Текст мнения</h3>
    <p className="opinion-text">{opinionText(values) || 'Отметьте пункты и укажите ваше решение.'}</p>
    <div className="request-actions">
      <button className="save-draft-button" onClick={() => run({kind:'draft',input:values})}>Сохранить черновик</button>
      <label className="sec-check"><input type="checkbox" checked={documentConfirmed}
        onChange={event => confirmDocument(event.target.checked)} />Я проверил разметку документа</label>
      <button className="new-request-button" disabled={!documentConfirmed} onClick={sign}>Подписать мнение</button>
    </div>
  </section>;
}

function FinalDecision({ item, run }: ActionProps) {
  const [comment, setComment] = useState('');
  const [disagree, choose] = useState(false);
  const reason = useFieldError(comment.trim() ? '' : 'Укажите причину несогласия');
  const final = item.final!;
  const label = 'ЭЗ №' + final.number + ' от ' + final.date + ' · v' + final.version;
  function submit() {
    if (disagree && !reason.check()) return;
    run({kind:'final', version:final.version, agree:!disagree, reason:comment},
      (disagree ? 'Зафиксировать несогласие с ' : 'Подтвердить подписание ') + label + '?');
  }
  return <section className="request-card">
    <h2>{label}</h2>
    <p className="opinion-text">{final.text}</p>
    {final.mark && <p>{final.mark.agree ? 'Ваша подпись' : 'Ваше несогласие — ' + final.mark.reason}
      {' · '}{new Date(final.mark.at).toLocaleString('ru')}</p>}
    {final.disputed && <p className="critical">Подписание остановлено до обработки несогласия секретарём.</p>}
    {!final.disputed && !final.mark && item.signed && <>
      <label className="sec-check"><input type="checkbox" checked={disagree} onChange={e => choose(e.target.checked)} />
        Не согласен с этой версией ЭЗ</label>
      {disagree && <label className="form-row">Причина несогласия *
        <textarea required {...reason.props} value={comment} onChange={e => setComment(e.target.value)} />
        {reason.hint}
      </label>}
      <button className={disagree ? 'withdraw-button' : 'new-request-button'} onClick={submit}>
        {disagree ? 'Зафиксировать несогласие' : 'Подписать ЭЗ v' + final.version}
      </button>
    </>}
  </section>;
}

export function ExpertPage() {
  const [editions, setEditions] = useState<InboxItem[]>([]);
  const [rows, setRows] = useState<AssignmentRow[]>([]);
  const [dirty, setDirty] = useState(false);
  const [query, setQuery] = useState('');
  const search = query.trim().toLocaleLowerCase('ru');
  const visible = rows.filter(({ form }) =>
    [String(form.id), form.title, form.author_name].some(value => value?.toLocaleLowerCase('ru').includes(search)));
  const [selected, select] = useState<Assignment>();
  const [documentVersions, setDocumentVersions] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState(true);
  const [error, fail] = useState('');
  const [notice, notify] = useState('');
  const [retry, setRetry] = useState<number>();
  const request = useRef(0);

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function navigate(id?: number) {
    if (!dirty || confirm('Изменения мнения не сохранены. Продолжить без сохранения?')) void load(id);
  }

  async function load(id?: number) {
    const current = ++request.current;
    setDirty(false);
    setBusy(true);
    setRetry(id);
    notify('');
    fail('');
    select(undefined);
    setDocumentVersions({});
    setRows([]);
    setEditions([]);
    try {
      if (id !== undefined) {
        const card = await expertApi.get(id);
        if (current === request.current) {
          select(card);
          setDocumentVersions(card.documentVersions ?? {});
        }
      } else {
        const [items, inbox] = await Promise.allSettled([
          expertApi.list(),
          USE_MOCK ? Promise.resolve([]) : apiRequest<InboxItem[]>('/expert/conclusions', { cache: 'no-store' }),
        ]);
        if (current !== request.current) return;
        if (items.status === 'fulfilled') setRows(items.value);
        if (inbox.status === 'fulfilled') setEditions(inbox.value);
        if (items.status === 'rejected') throw items.reason;
        if (inbox.status === 'rejected') throw inbox.reason;
      }
    } catch (e) {
      if (current === request.current) fail(e instanceof Error ? e.message : 'Ошибка загрузки назначений');
    } finally {
      if (current === request.current) setBusy(false);
    }
  }

  useEffect(() => {
    load();
    return () => { request.current++; };
  }, []);

  // A secretary may replace a member while this card is open in another tab.
  useEffect(() => {
    if (!selected) return;
    const { id, form } = selected;
    let active = true;
    async function recheck() {
      try {
        const fresh = await expertApi.get(id);
        if (active && !USE_MOCK) setDocumentVersions(current => {
          const next = { ...current };
          for (const [file, version] of Object.entries(fresh.documentVersions ?? {}))
            next[Number(file)] = Math.max(next[Number(file)] ?? 0, version);
          return next;
        });
        if (active && fresh.form.revision !== form.revision) {
          fail('Данные изменились. Обновите карточку перед продолжением.');
        }
      } catch (e) {
        if (!active) return;
        if (e instanceof ApiError && [403,404].includes(e.status)) {
          select(undefined);
          setDirty(false);
        }
        fail(e instanceof Error ? e.message : 'Не удалось проверить назначение');
      }
    }
    window.addEventListener('focus', recheck);
    return () => { active = false; window.removeEventListener('focus', recheck); };
  }, [selected]);

  async function approve(version: number) {
    if (!selected?.final || busy || selected.commission?.problems.length) return;
    if (!confirm('Утвердить ЭЗ №' + selected.final.number + ' v' + version + '?\n' +
      selected.commission?.result + '\nАвтор получит доступ к этому экземпляру.')) return;
    setBusy(true);
    fail('');
    notify('');
    try {
      const message = await expertApi.approve(selected.id, selected.form.revision, version);
      await load();
      notify(message);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) select(undefined);
      fail(e instanceof Error ? e.message : 'Не удалось утвердить ЭЗ');
    } finally { setBusy(false); window.scrollTo(0, 0); }
  }

  async function run(cmd: ExpertCommand, confirmation?: string) {
    if (!selected || busy || (confirmation && !confirm(confirmation))) return;
    setBusy(true);
    notify('');
    fail('');
    try {
      const updated = await expertApi.execute(selected.id, selected.form.revision, cmd);
      setDirty(false);
      select(updated);
      notify(cmd.kind === 'draft' ? 'Черновик сохранён' : cmd.kind === 'sign' ?
        'Мнение подписано и доступно секретарю' : 'Отметка по ЭЗ передана секретарю');
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) select(undefined);
      fail(e instanceof Error ? e.message : 'Не удалось сохранить данные');
    } finally { setBusy(false); }
  }

  return <>
    <DashboardPage chair={selected?.isChair} busy={busy}
      canLogout={() => !dirty || confirm('Выйти без сохранения изменений мнения?')} />
    <main className="requests-page secretary expert">
      <div className="requests-header">
        <h1>{selected ? 'Заявка №' + selected.form.id : 'Мои назначения'}</h1>
        <div className="certificate-actions">
          {retry !== undefined && <button className="back-button" disabled={busy} onClick={() => navigate()}>← К назначениям</button>}
          <button className="save-draft-button" disabled={busy} onClick={() => navigate(retry)}>Обновить</button>
        </div>
      </div>
      <p className="hint-text">{USE_MOCK ? 'Демо · подписи фиксируются вручную и не имеют юридической силы.' :
        'Сначала подтвердите личное мнение. После регистрации здесь появится общее заключение комиссии.'}</p>
      {busy && <p role="status">Обработка…</p>}
      {notice && <p className="sec-notice" role="status">{notice}</p>}
      {error && <div className="error" role="alert">{error}
        <button className="back-button" disabled={busy} onClick={() => navigate(retry)}>Обновить данные</button></div>}
      {!USE_MOCK && !selected && retry === undefined && <ExpertAvailability />}
      {editions.map(item => <EditionPanel key={item.form_id + '-' + item.version}
        edition={item} item={item} refresh={() => load()} />)}
      <fieldset disabled={busy}>
        {selected ? <div key={selected.id}>
          <div className="sec-tabs"><Status f={selected.form} />{selected.notice}</div>
          {selected.commission && <a className="back-button" href="#chair-title">К проверке председателя КВЭК</a>}
          <RecordInfo f={selected.form} hideContact />
          <PreviousOpinions rows={selected.form.previous_opinions} />
          <DocumentPreview item={selected} documentVersions={documentVersions}
            onSaved={(id, version) => setDocumentVersions(current => ({ ...current, [id]: version }))} />
          {!USE_MOCK && selected.form.status === 'under_review' &&
            <ServerReview id={selected.id} draft={selected.serverDraft} lock={setBusy} onDirty={setDirty}
              materialIds={selected.documents.filter(doc => doc.type === 'material').map(doc => doc.id)}
              documentVersions={documentVersions} onSubmitted={async () => {
              await load();
              notify('Мнение отправлено. Назначение завершено.');
            }} />}
          {selected.signed && <section className="request-card">
            <h2>Ваше подписанное мнение · v{selected.signed.version} · раунд {selected.signed.round}</h2>
            <small>{new Date(selected.signed.signed).toLocaleString('ru')}</small>
            <p className="opinion-text">{selected.signed.text}</p>
          </section>}
          {USE_MOCK && selected.form.status === 'under_review' && !selected.signed &&
            <div onChange={() => setDirty(true)}><OpinionEditor item={selected} run={run} /></div>}
          {USE_MOCK && selected.final && <FinalDecision item={selected} run={run} />}
          {selected.commission && <ChairPanel item={selected} approve={approve} />}
        </div> : <div className="requests-list">
          {!busy && !error && !rows.length && !editions.length && <p className="empty-state">Нет действующих назначений</p>}
          {(rows.length > 1 || query) && <label className="form-row">Поиск по назначениям
            <input type="search" placeholder="Номер, название или автор" value={query} onChange={e => setQuery(e.target.value)} />
          </label>}
          {!busy && rows.length > 0 && !visible.length && <p role="status">По вашему запросу назначений нет.</p>}
          {visible.map(item => <button key={item.id} className="request-row" onClick={() => load(item.id)}>
            <span className="request-row-main">
              <span className="request-id">№{item.form.id} · {item.form.author_name}
                {(item.form.version ?? 0) > 1 && ' · Повторная экспертиза · подача ' + item.form.version}</span>
              <span className="request-title">{item.form.title || 'Без названия'}</span>
              <Deadline f={item.form} />
              {item.isChair && <span className="role-badge role-chair">Председатель КВЭК</span>}
              <small>{item.notice}</small>
            </span>
            <Status f={item.form} />
          </button>)}
        </div>}
      </fieldset>
    </main>
  </>;
}
