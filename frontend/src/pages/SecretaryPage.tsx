import { clearFilters, filterRegistry, RegistryFilters } from './RegistryFilters';
import { EditionPanel } from './EditionPanel';
import { ConclusionRegistry, IssueConclusion } from './ConclusionRegistry';
import { PreviousOpinions } from './PreviousOpinions';
import { decisions } from '../api/expertRules';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { currentCertificate } from '../api/authorRules';
import { USE_MOCK } from '../api/client';
import { downloadSecretaryReviewDocument } from '../api/reviewDocuments';
import { previewPreparedMaterial } from '../api/files.real';
import { downloadBlob, fileLabels } from '../api/download';
import { DocumentActions } from './DocumentPreview';
import type { Attachment } from '../api/expert.interface';
import { secretaryApi } from '../api/secretary';
import type { Command } from '../api/secretary.interface';
import { checks, disputed, expertName, last, registered } from '../api/secretaryRules';
import type { Form } from '../types';
import { DashboardPage } from './DashboardPage';
import { Status, Deadline, RecordInfo } from './RequestInfo';
import { MemoPanel } from './MemoPanel';
import { ExternalReviewReal } from './ExternalReviewReal';
import { Assignment, ConclusionDraft, ExternalReview, Inspection, Issue, ReturnAfterReview, Review, RouteSelection } from './SecretaryActions';
import './secretaryWorkspace.css';

const ReviewPdf = lazy(() => import('./ReturnedReviewPdf'));

function needsDecision(f: Form) {
  return disputed(f) || !!f.edition?.marks.some(mark => mark.action === 'disagree');
}

function nextStep(f: Form) {
  if (needsDecision(f)) return 'Есть несогласие: утверждение этой версии остановлено. Требуется дополнительное решение по заявке.';
  if (f.repeat_group) return 'Проверьте исправления перед повторной передачей той же комиссии.';
  if (f.status === 'submitted' || f.status === 'values_check') return 'Проверьте комплект и примите заявку или верните её автору. Группу можно подобрать сразу. Доступ откроется после назначения.';
  if (f.status === 'accepted') return 'Выберите экспертов и председателя группы.';
  if (f.status === 'under_review') return 'Комиссия работает с материалом. Следите за мнениями и сроком.';
  if (f.status === 'external') return 'Согласуйте служебную записку и зафиксируйте ответ внешней экспертизы.';
  if (f.status === 'awaiting_approvement') return f.edition || f.office?.registration
    ? 'ЭЗ зарегистрировано. Дождитесь согласия комиссии и утверждения председателем.'
    : 'Проверьте мнения. Верните материал автору с замечаниями или подготовьте и зарегистрируйте ЭЗ.';
  if (f.status === 'approved') return 'ЭЗ утверждено. Автор может получить свой экземпляр.';
  if (f.status === 'archived') return 'Заявка завершена и находится в архиве.';
  return '';
}

function FileList({ f }: { f: Form }) {
  const cert = currentCertificate(f);
  const files: Attachment[] = f.files.map(x => ({ ...x, label: fileLabels[x.type] || 'Документ' }));
  if (cert) {
    files.push({ id: cert.pdf, name: 'certificate-v' + cert.version + '.pdf', label: 'Справка' },
      { id: cert.docx, name: 'certificate-v' + cert.version + '.docx', label: 'Справка' });
    if (cert.scan) files.push({ ...cert.scan, label: 'Скан' });
  }
  const copy = f.conclusion?.approvedCopy;
  if (copy && registered(f)) {
    for (const ext of ['pdf','docx'] as const) {
      files.push({ label: 'Утверждённое ЭЗ ' + copy.registration, id: copy[ext],
        name: 'approved-v' + f.conclusion!.version + '.' + ext });
    }
  }
  for (const edition of f.office?.editions ?? []) {
    const label = 'Проект ЭЗ №' + edition.number + ' от ' + edition.date + ' · ' + edition.generationMs + ' мс';
    for (const ext of ['pdf','docx'] as const) {
      files.push({ label, id: edition[ext], name: 'conclusion-v' + edition.version + '.' + ext });
    }
  }
  for (const item of f.office?.external ?? []) {
    if (item.result) files.push({ id: item.result.file, label: 'Внешний ответ v' + item.result.version, name: item.result.name });
  }
  return <section className="request-card">
    <h2>Документы</h2>
    {!files.length && <p>Документов пока нет.</p>}
    {cert && <p>Справка v{cert.version} · {cert.signed_at ? 'Подписание отмечено: ' + cert.signed_by + ' ' + new Date(cert.signed_at).toLocaleString('ru') : 'Нет подписи'}</p>}
    {files.map(file => <DocumentActions key={file.id} id={f.id} doc={file} load={secretaryApi.download}
      previewLoad={!USE_MOCK && file.type === 'material' ? previewPreparedMaterial : undefined} />)}
  </section>;
}

function History({ f }: { f: Form }) {
  return <section className="request-card">
    <h2>История заявки</h2>
    {f.office?.checks?.map((check,i) => <details key={'c' + i}>
      <summary>Проверка v{check.version} · {new Date(check.at).toLocaleString('ru')}</summary>
      <p>Пройдено {Object.values(check.marks).filter(Boolean).length} из {Object.keys(check.marks).length} · оригиналы {check.originals ? 'получены' : 'не отмечены'}</p>
      {Object.entries(check.marks).map(([key, passed]) => <p key={key}>
        {passed ? '✓' : '—'} {checks(f).find(([id]) => id === key)?.[1] ?? key}
      </p>)}
      <p>{check.note}</p>
    </details>)}
    {f.office?.teams?.map((team,i) => <details key={'t' + i}>
      <summary>Состав от {new Date(team.at).toLocaleString('ru')}</summary>
      <p>{team.members.map(expertName).join(', ')} · председатель {expertName(team.chair)}</p>
    </details>)}
    {!!f.office?.opinions?.length && <details><summary>Все зафиксированные мнения</summary>
      {f.office.opinions.map((r,i) => <p key={i}>{expertName(r.expert)} · v{r.version} · раунд {r.round} · {r.decision} · {r.text} · {new Date(r.signed).toLocaleString('ru')}</p>)}
    </details>}
    {f.office?.external?.map((event,i) => <details key={'external-' + i}>
      <summary>Уведомление о внешней экспертизе от {new Date(event.notified).toLocaleString('ru')}</summary>
      <p>Основание — {event.reason}</p>
      <p>Адресат — {event.recipient} · зафиксировано вручную, запрошена СЗ</p>
      {event.sent && <p>СЗ {event.reference} · отправка {new Date(event.sent).toLocaleString('ru')} · {event.sender}</p>}
    </details>)}
    {f.office?.editions?.map(e => <details key={e.version}>
      <summary>Отметки комиссии по ЭЗ №{e.number} · v{e.version}</summary>
      {!e.marks?.length && <p>Пока нет отметок</p>}
      {e.marks?.map(m => <p key={m.expert}>{expertName(m.expert)} · {new Date(m.at).toLocaleString('ru')} ·
        {m.agree ? ' Подписано' : ' Несогласие — ' + m.reason}</p>)}
    </details>)}
    <ol className="author-history">{f.history?.map((h,i) => <li key={i}>
      <small>{new Date(h.created_at).toLocaleString('ru')}</small> · {h.action}
      {h.comment && <p>{h.comment}</p>}
    </li>)}</ol>
    {!f.history?.length && <p>Событий пока нет</p>}
  </section>;
}

export function SecretaryPage() {
  const [registry, setRegistry] = useState(false);
  const [forms, setForms] = useState<Form[]>([]);
  const [selected, setSelected] = useState<Form>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState<number>();
  const [filters, setFilters] = useState(clearFilters);
  const [phase, setPhase] = useState('');
  const stages = [
    { key: '', name: 'Все заявки', states: [] },
    { key: 'team', name: 'Назначить группу', states: ['submitted', 'values_check', 'accepted'] },
    { key: 'review', name: 'На экспертизе', states: ['under_review'] },
    { key: 'external', name: 'Дополнительная экспертиза', states: ['external'] },
    { key: 'result', name: 'Заключения', states: ['awaiting_approvement', 'approved', 'archived'] },
    { key: 'registry', name: 'Реестр ЭЗ и архив', states: ['approved', 'archived'] },
  ];
  const registryList = !USE_MOCK && phase === 'registry' && !selected;
  const [critical, setCritical] = useState(false);
  const assigning = !USE_MOCK && selected?.status === 'accepted';
  const intake = !USE_MOCK && selected && ['submitted','values_check'].includes(selected.status);
  const prompt = selected && !assigning ? nextStep(selected) : '';
  const stageRows = forms.filter(f => !phase || stages.find(stage => stage.key === phase)?.states.includes(f.status));
  const rows = registry ? forms.filter(registered) : USE_MOCK ? forms :
    filterRegistry(stageRows, filters).filter(f => !critical || f.is_critical);

  function switchStage(key: string) {
    setPhase(key);
    setFilters(clearFilters);
    setCritical(false);
    if (selected) load();
  }

  const pending = useRef(false);
  async function perform(task: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try { await task(); }
    catch (e) { setError((e as Error).message); window.scrollTo(0, 0); }
    finally { pending.current = false; setBusy(false); }
  }
  function load(id?: number) {
    perform(async () => {
      setRetry(id);
      if (id) setSelected(await secretaryApi.get(id));
      else {
        setForms(await secretaryApi.list());
        setSelected(undefined);
      }
      window.scrollTo(0, 0);
    });
  }
  useEffect(() => { load(); }, []);

  function updated(form: Form) {
    setSelected(form);
    if (!USE_MOCK) setForms(rows => rows.map(row => row.id === form.id ? form : row));
    setError('');
    setNotice(USE_MOCK ? last(form.history)?.action ?? 'Сохранено' : form.status === 'under_review' ? 'Комиссия назначена' : form.office?.route ? '' : form.status === 'accepted' ? 'Заявка принята' : 'Проверка сохранена');
    window.scrollTo(0, 0);
  }
  function run(cmd: Command, confirmation?: string) {
    if (pending.current || !selected || (confirmation && !confirm(confirmation))) return;
    perform(async () => {
      const result = await secretaryApi.execute(selected.id, selected.revision, cmd);
      if (result.status === 'rejected') {
        setForms(USE_MOCK ? forms.map(f => f.id === result.id ? result : f) : forms.filter(f => f.id !== result.id));
        setSelected(undefined);
        setRetry(undefined);
        setNotice('Заявка №' + result.id + ' возвращена автору. Ожидается повторная подача.');
      } else updated(result);
    });
  }
  return <>
    <DashboardPage busy={busy} items={USE_MOCK ? [false,true].map(value => ({
      label: value ? 'Реестр ЭЗ и архив' : 'Заявки', active: registry === value,
      action: () => { setRegistry(value); if (selected) load(); },
    })) : stages.map(stage => ({
      label: stage.name, active: phase === stage.key,
      count: forms.filter(f => !stage.key || stage.states.includes(f.status)).length,
      action: () => switchStage(stage.key),
    }))} />
    <main className="requests-page secretary">
      <div className="requests-header">
        <div>
          <h1>{selected ? 'Заявка №' + selected.id : registry ? 'Реестр ЭЗ' : phase ? stages.find(stage => stage.key === phase)?.name : 'Очередь экспертизы'}</h1>
        </div>
        <div className="certificate-actions">
          {!selected && registry && USE_MOCK && <button className="save-draft-button" disabled={busy || !rows.length}
            onClick={() => perform(async () => downloadBlob(await secretaryApi.exportRegistry(), 'conclusions.csv'))}>Экспорт CSV</button>}
          {selected && <button className="back-button" disabled={busy} onClick={() => load()}>← К реестру</button>}
          {!registryList && <button className="save-draft-button" disabled={busy} onClick={() => load(selected?.id)}>Обновить</button>}
        </div>
      </div>
      {!selected && !registryList && <div className="registry-tools">
        {!USE_MOCK && <RegistryFilters rows={stageRows} filters={filters} change={setFilters} registry={false} />}
        <div className="registry-summary">
          {!USE_MOCK && <>
            <label className="sec-check"><input type="checkbox" checked={critical} onChange={e => setCritical(e.target.checked)} /> Только критические</label>
            {(Object.values(filters).some(Boolean) || critical || phase) &&
              <button className="back-button" onClick={() => switchStage('')}>Сбросить отбор</button>}
          </>}
          {!busy && <span role="status">{registry ? 'Заключений' : 'Заявок'}: {rows.length}</span>}
        </div>
      </div>}
      {busy && <p role="status">Обработка…</p>}
      {notice && <p role="status" className="sec-notice">{notice}</p>}
      {error && <div role="alert" className="error">{error} <button className="back-button" onClick={() => load(retry)}>Обновить данные</button></div>}
      <fieldset disabled={busy}>
        {registryList ? <ConclusionRegistry open={load} /> : !selected ? <>
          {!busy && !error && !rows.length && <p className="empty-state">{registry ? 'Утверждённых ЭЗ пока нет' :
            forms.length ? 'По выбранным условиям заявок нет. Сбросьте отбор или измените запрос.' : 'Новых заявок пока нет'}</p>}
          <div className="requests-list">{rows.map(f => <button key={f.id} className="request-row" onClick={() => load(f.id)}>
            <span className="request-row-main">
              <span className="request-id">№{f.id} · {f.author_name}{!!f.version && (f.version > 1 ? ' · Повторная подача v' + f.version : ' · Первичная подача')}</span>
              <span className="request-title">{f.title || 'Без названия'}</span>
              {needsDecision(f) && <span className="critical">Несогласие с ЭЗ</span>}
              {registry ? <small>ЭЗ №{f.office?.registration?.number} от {f.office?.registration?.date} · v{f.conclusion?.version}</small>
              : <><Deadline f={f} /><small className="queue-next-step">{!USE_MOCK && stages[1].states.includes(f.status) ? f.field_name : nextStep(f)}</small></>}
            </span>
            <span className="queue-action"><Status f={f} />
              {!USE_MOCK && <strong>{stages[1].states.includes(f.status) ? 'Назначить группу' : 'Открыть'} →</strong>}
            </span>
          </button>)}</div>
        </> : <div key={selected.id + '-' + selected.revision}>
          <div className="sec-tabs"><Status f={selected} />{assigning
            ? <strong>{selected.title} · {selected.author_name}</strong> : <small>{selected.group_preview ? selected.author_name : selected.field_name}</small>}</div>
          {prompt && (!selected.group_preview || selected.repeat_group) && <div className={'secretary-next-step' + (needsDecision(selected) ? ' is-blocked' : '')}>
            <strong>{needsDecision(selected) ? 'Требуется дополнительное решение' : 'Следующий шаг'}</strong><p>{prompt}</p>
          </div>}
          {selected.status === 'rejected' && <p className="sec-notice">Ожидается доработка автора. Показана последняя поданная версия.</p>}
          {assigning ? <>
            <RouteSelection key={selected.event_id} f={selected} run={run} />
            <details className="request-card secretary-materials">
              <summary>Сведения и документы заявки</summary>
              <RecordInfo f={selected} />
              <FileList f={selected} />
            </details>
            <details className="request-card secretary-materials">
              <summary>Вернуть заявку автору</summary>
              <Inspection f={selected} run={run} />
            </details>
          </> : <>
            {intake && selected.group_preview
              ? <details className="request-card secretary-materials"><summary>{selected.title} · Сведения о заявке</summary><RecordInfo f={selected} /></details>
              : <RecordInfo f={selected} />}
            {!!selected.assigned_group?.length && <section className="request-card">
              <h2>Экспертная группа</h2>
              {selected.assigned_group.map(member => <div key={member.id} className="group-member">
                <strong>{member.name}</strong>
                <span>{member.chair ? 'Председатель' : 'Эксперт'}</span>
                <span className={'status-badge ' + (member.completed ? 'tone-success' : 'tone-neutral')}>
                  {member.completed ? 'Мнение получено' : 'Ожидается мнение'}
                </span>
              </div>)}
            </section>}
            {intake ? <div className="intake-layout">
              <Inspection f={selected} run={run} documents={<div>
                <FileList f={selected} />
                {(!selected.revision || !selected.certificates?.length) &&
                  <p className="hint-text">Для проверки нужна зафиксированная подача со справкой. Обновите карточку или верните заявку автору.</p>}
              </div>} />
            </div> : <FileList key={selected.id} f={selected} />}
          </>}
          {selected.original_id && <section className="request-card">
            <h2>Повторная экспертиза по заявке №{selected.original_id}</h2>
            <p>{selected.changes}</p>
          </section>}
          <PreviousOpinions rows={selected.previous_opinions} />
          {!!selected.opinions?.length && <section className="request-card">
            <h2>Подтверждённые мнения</h2>
            {selected.opinions.map(({assignment_id, opinion, version, recorded_at, documents}, index) => <details key={assignment_id ?? index}>
              <summary>{opinion.author} · {decisions[opinion.decision]}</summary>
              <p>Версия {version} · {new Date(recorded_at).toLocaleString('ru')}</p>
              {Object.entries(opinion.wording).map(([code, label]) => <p key={code}>{code} — {label}</p>)}
              <p>Обоснование: {opinion.reason}</p>
              {opinion.missing && <p>Недостающие сведения: {opinion.missing}</p>}
              {!!documents?.length && <Suspense fallback={<p role="status">Загружаем просмотр PDF…</p>}>
                {documents.map(document => <ReviewPdf key={document.id} formId={selected.id}
                  document={{ ...document, expert: null }} loadPdf={downloadSecretaryReviewDocument} />)}
              </Suspense>}
            </details>)}
          </section>}
          {!USE_MOCK && selected.status === 'external' && <ExternalReviewReal form={selected} secretary refresh={() => load(selected.id)} />}
          {!USE_MOCK && ['approved','archived'].includes(selected.status) &&
            <IssueConclusion form={selected} reload={() => load(selected.id)} />}
          {selected.edition && <EditionPanel edition={selected.edition} />}
          {!USE_MOCK && !selected.edition && selected.status === 'awaiting_approvement' && <>
            <ConclusionDraft key={selected.id} form={selected} reload={() => load(selected.id)} />
            <ReturnAfterReview f={selected} run={run} />
          </>}
          {USE_MOCK && <>
            {['submitted','values_check'].includes(selected.status) && <Inspection f={selected} run={run} />}
            {selected.status === 'accepted' && <Assignment f={selected} run={run} />}
            {['under_review','collected'].includes(selected.status) && <Review f={selected} run={run} />}
            {selected.status === 'collected' && <ReturnAfterReview f={selected} run={run} />}
            {selected.status === 'external' && <>
              {selected.memo && <MemoPanel form={selected} secretary onChange={updated} />}
              <ExternalReview f={selected} run={run} />
            </>}
            {selected.status === 'awaiting_approvement' && <section className="request-card">
              <h2>Подписание ЭЗ · v{selected.conclusion?.version}</h2>
              <p>Подписи членов комиссии · {selected.office?.registration?.signatures.length ?? 0}</p>
              <p>{selected.office?.registration?.signatures.join(', ')}</p>
              {disputed(selected) ? <><p className="critical">Зафиксировано несогласие. Подписание остановлено.</p>
                {last(selected.office?.editions)?.marks?.filter(m => !m.agree).map(m =>
                  <p key={m.expert}>{expertName(m.expert)} — {m.reason}</p>)}
              </> : <p>Выдача и архивирование доступны только после утверждения.</p>}
            </section>}
            {disputed(selected) && <Review f={selected} run={run} />}
            {registered(selected) && <Issue f={selected} run={run} />}
          </>}
          <History f={selected} />
        </div>}
      </fieldset>
    </main>
  </>;
}
