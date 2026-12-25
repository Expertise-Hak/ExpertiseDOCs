import { DateField } from './DateField';
import { dateError, emailError } from '../api/validation';
import { useFieldError, useFieldGroup } from './useFieldError';
import { useEffect, useState } from 'react';
import { formsApi, createForm, updateForm, submitForm, uploadFile, getAuthorCard, downloadFile } from '../api/forms';
import { AFFILIATION_EN, allStudents, authorIssues, detailsError, disclosureError, earliestDisclosure, draftOf, editable, initials, materialTypes,
  packageError, submissionError, workingDays, currentCertificate } from '../api/authorRules';
import { USE_MOCK } from '../api/client';
import { attachDocument, detachFile, patchDraft } from '../api/forms.real';
import { fileLabels } from '../api/download';
import { DocumentActions } from './DocumentPreview';
import { FileUpload } from './FileUpload';
import { useAuth } from '../auth/AuthContext';
import { CertificatePanel } from './AuthorCertificatePage';
import type { WizardData, Coauthor, Field, Form, FormReturn } from '../types';

const STEPS = ['Данные', 'Файлы и справка', 'Проверка', 'Отправка'];

type Directions = { status: 'loading' | 'error' } | { status: 'ready'; items: Field[] };

interface Props {
  formId: number | null;
  onDone: (id: number) => void;
  onCancel: () => void;
  onSaved: (id: number) => void;
}

export function RequestWizardPage({ formId, onDone, onCancel, onSaved }: Props) {
  const { user } = useAuth();
  const [step, setStep] = useState(0);
  const [data, setData] = useState<WizardData>(draftOf());
  const [form, setForm] = useState<Form>();
  const [directions, setDirections] = useState<Directions>({ status: 'loading' });
  const [fieldAttempt, setFieldAttempt] = useState(0);
  const [returns, setReturns] = useState<FormReturn[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    setDirections({ status: 'loading' });
    formsApi.listFields().then(items => {
      if (!Array.isArray(items)) throw Error('Некорректный ответ справочника');
      if (active) setDirections({ status: 'ready', items });
    }).catch(() => {
      if (active) setDirections({ status: 'error' });
    });
    return () => { active = false; };
  }, [fieldAttempt]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const card = formId ? getAuthorCard(formId) : Promise.resolve(undefined);
    card
      .then(item => {
        if (!active) return;
        if (item && !editable(item)) throw Error('Эту заявку уже нельзя редактировать');
        setForm(item);
        setReturns(item?.returns ?? []);
        setData(item ? draftOf(item) : { ...draftOf(), student: USE_MOCK && user?.email === 'student@example.com' });
      }).catch(e => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [formId, retry, user]);

  function set<K extends keyof WizardData>(key: K, value: WizardData[K]) {
    setData(prev => ({ ...prev, [key]: value }));
    setError('');
    setNotice('');
  }
  function updateCoauthor(index: number, patch: Partial<Coauthor>) {
    set('coauthors', data.coauthors.map((c, i) => index === i ? { ...c, ...patch } : c));
  }
  function move(next: number) {
    setStep(next);
    setError('');
    setNotice('');
    setConfirmed(false);
    window.scrollTo(0, 0);
  }
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try { await task(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  // These author inputs have no draft fields on the main server yet.
  function applyResponse(item: Form) {
    if (USE_MOCK) { setForm(item); return; }
    setForm({ ...item, student: data.student, supervisor: data.supervisor, contact: data.contact,
      russian_title: data.russian_title, coauthors: data.coauthors });
  }
  const fields = directions.status === 'ready' ? directions.items : [];
  const selectedField = fields.some(f => f.name === data.field) ? data.field : '';
  const keepField = !!data.field && !selectedField && data.field === form?.field_name;
  async function save() {
    const saved = !form ? await createForm(data)
      : keepField && !USE_MOCK ? await patchDraft(form.id, data, true)
      : await updateForm(form.id, data, form.revision);
    applyResponse(saved);
    if (USE_MOCK) setData(draftOf(saved));
    onSaved(saved.id);
    return saved;
  }
  const required = authorIssues(data);
  if (data.field && !selectedField) required.field = 'Выберите действующее направление';
  const inputs = useFieldGroup(required);
  const min = earliestDisclosure();
  const tooSoon = 'До первого раскрытия должно оставаться не менее 15 рабочих дней';
  const publication = useFieldError(dateError(data.publication_date) ||
    (data.publication_date < min ? tooSoon : ''));
  const disclosure = useFieldError(disclosureError(data) ||
    (data.first_disclosure_date && data.first_disclosure_date < min ? tooSoon : ''));
  const address = useFieldError(emailError(data.contact, !data.student));
  function validFields(draft = false) {
    return [publication.check(draft && !data.publication_date), disclosure.check(),
      address.check(draft && !data.contact)].every(Boolean);
  }
  function next() {
    if (!step && ![validFields(), inputs.check()].every(Boolean)) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.wizard-page [aria-invalid=true]')?.focus());
      return;
    }
    run(async () => {
      if (step === 0) {
        const problem = detailsError(data);
        if (problem) throw Error(problem);
        await save();
      } else if (form) {
        const problem = step === 1 ? packageError(form) : submissionError(form);
        if (problem) throw Error(problem);
        if (step === 3) {
          const sent = await submitForm(form.id, form.revision, confirmed);
          onDone(sent.id);
          return;
        }
      }
      move(step + 1);
    });
  }
  function attachment(kind: 'material' | 'abstract' | 'research', label: string) {
    if (!form) return null;
    const existing = form.files.filter(f => f.type === kind);
    const multi = kind === 'research';
    const accept = multi ? '.doc,.docx,.pdf,.jpg,.jpeg,.png' : kind === 'material' ? '.doc,.docx' : '.pdf,.jpg,.jpeg,.png';
    const controls = { busy, setBusy, accept, onChange: applyResponse };
    return <div className="form-row">
      {existing.map(file => <div className="file-item" key={file.id}>
        <DocumentActions id={form.id} doc={{ ...file, label: fileLabels[kind] + ' · прикреплено' }} load={downloadFile} />
        {multi && <FileUpload {...controls} label="Заменить вложение"
          upload={next => attachDocument(form.id, next, kind, file.id)} />}
        {!USE_MOCK && <button type="button" className="remove-button" disabled={busy}
          onClick={() => {
            if (confirm('Убрать файл из заявки?')) run(async () => applyResponse(await detachFile(form.id, file.id)));
          }}>Убрать из заявки</button>}
      </div>)}
      <FileUpload {...controls} key={kind + existing.map(f => f.id).join(',')}
        label={label + (existing.length && !multi ? ' · выберите другой файл для замены' : '')}
        confirmReplace={!!existing.length && kind === 'material' && !!currentCertificate(form)}
        upload={file => multi ? attachDocument(form.id, file, kind) : uploadFile(form.id, file, kind, form.revision)} />
    </div>;
  }
  if (loading) return <div className="loader">Загрузка заявки…</div>;
  if (formId && !form) return <main className="wizard-page">
    <p role="alert">{error || 'Не удалось загрузить заявку'}</p>
    <button className="back-button" onClick={() => setRetry(retry + 1)}>Повторить</button>
    <button className="back-button" onClick={onCancel}>К списку</button>
  </main>;

  const date = data.first_disclosure_date || data.publication_date;
  const days = workingDays(date);
  const author = user?.full_name ?? user?.email ?? '';
  const foreign = data.language !== 'ru';
  return <main className="wizard-page">
    <div className="wizard-header">
      <button className="back-button" disabled={busy} onClick={onCancel}>← Назад к заявкам</button>
      <h1>{form ? 'Редактирование заявки №' + form.id : 'Новая заявка'}</h1>
    </div>
    {form?.status === 'rejected' && returns.length > 0 && <div className="error-banner">
      <strong>Причина возврата</strong><p>{returns[0].reason}</p>
    </div>}
    {data.original_id && <p>Повторная экспертиза по заявке №{data.original_id}. Приложите новый комплект.</p>}
    <div className="wizard-steps">
      {STEPS.map((label, i) => <div key={label} aria-current={i === step ? 'step' : undefined} className={'wizard-step ' + (i === step ? 'active' : i < step ? 'done' : '')}>
        <span className="wizard-step-number" aria-label={i < step ? "Завершено" : undefined}>{i < step ? "✓" : i + 1}</span><span>{label}</span>
      </div>)}
    </div>
    {!USE_MOCK && <p className="hint-text">Контакт, сведения об обучающихся и перевод названия не сохраняются сервером в черновике. При повторном открытии проверьте эти поля.</p>}
    <fieldset disabled={busy} className="wizard-content">
      {step === 0 && <div className="wizard-panel">
        <h2>Сведения о материале</h2>
        {!!data.original_id && <label className="form-row">Существенные изменения *
          <textarea required {...inputs.props('changes')} value={data.changes} onChange={e => set('changes', e.target.value)} />
          {inputs.hint('changes')}
        </label>}
        <div className="author-grid">
          <label className="form-row">Вид материала *
            <select required {...inputs.props('type')} value={data.type} onChange={e => set('type', e.target.value)}>
              <option value="">Выберите…</option>
              {materialTypes.map(m => <option key={m.code} value={m.code}>{m.name}</option>)}
            </select>
            {inputs.hint('type')}
          </label>
          <label className="form-row">Язык *
            <select required {...inputs.props('language')} value={data.language} onChange={e => set('language', e.target.value)}>
              <option value="ru">Русский</option><option value="en">Английский</option>
              <option value="other">Другой иностранный</option>
            </select>
            {inputs.hint('language')}
          </label>
        </div>
        <label className="form-row">Заголовок на языке материала *
          <input required {...inputs.props('title')} value={data.title} maxLength={1000} onChange={e => set('title', e.target.value)} placeholder="Название материала" />
          {inputs.hint('title')}
        </label>
        {foreign && <label className="form-row">Перевод названия на русский язык *
          <input required {...inputs.props('russian_title')} value={data.russian_title} maxLength={1000} onChange={e => set('russian_title', e.target.value)} />
          {inputs.hint('russian_title')}
        </label>}
        <div className="author-grid">
          <label className="form-row">Направление *
            <select name="field" required {...inputs.props('field')} value={selectedField} disabled={directions.status !== 'ready'}
              onChange={e => set('field', e.target.value)}>
              <option value="">Выберите</option>
              {fields.map(f => <option key={f.id} value={f.name}>{f.name}</option>)}
            </select>
            {inputs.hint('field')}
          </label>
          <label className="form-row">Печатные листы *
            <input required {...inputs.props('print_sheets')} inputMode="decimal" value={data.print_sheets} onChange={e => set('print_sheets', e.target.value.replace(',', '.'))} placeholder="Например, 1.5" />
            {inputs.hint('print_sheets')}
          </label>
        </div>
        {directions.status === 'loading' && <small className="hint-text" role="status">Загрузка направлений…</small>}
        {directions.status !== 'loading' && !fields.length && <div className="request-actions">
          {directions.status === 'error'
            ? <small role="alert" className="field-error">Не удалось загрузить направления. Можно продолжить заполнение и сохранить черновик.</small>
            : <small className="hint-text">Доступных направлений пока нет. Можно сохранить черновик и выбрать направление позже.</small>}
          <button type="button" className="back-button" onClick={() => setFieldAttempt(n => n + 1)}>
            {directions.status === 'error' ? 'Повторить загрузку' : 'Обновить направления'}
          </button>
        </div>}
        {keepField && <small className="hint-text">В черновике сохранено направление «{data.field}». Для продолжения выберите доступное направление.</small>}
        <label className="form-row">Место публикации *
          <input required {...inputs.props('publication_place')} maxLength={500} value={data.publication_place} onChange={e => set('publication_place', e.target.value)} placeholder="Журнал, конференция, город" />
          {inputs.hint('publication_place')}
        </label>
        <div className="author-grid">
          <DateField label="Дата публикации" required min={min} field={publication}
            value={data.publication_date} onChange={v => set('publication_date', v)} />
          <DateField label="Первое раскрытие, если раньше" min={min} max={data.publication_date}
            field={disclosure} value={data.first_disclosure_date} onChange={v => set('first_disclosure_date', v)} />
        </div>
        <small className="hint-text">
          {!dateError(date) && 'Осталось рабочих дней: ' + days + '. '}До первого раскрытия нужно не менее 15 рабочих дней. В демо считаются дни с понедельника по пятницу.
        </small>
        <h2>Автор и соавторы</h2>
        <div className="summary"><p>{author}</p><p>{data.author_organization}</p>{foreign && <p>{AFFILIATION_EN}</p>}</div>
        <label><input type="checkbox" checked={data.student} onChange={e => set('student', e.target.checked)} /> Я обучающийся</label>
        <label className="form-row">Контактный email {data.student ? '' : 'работника @sirius.ru'} *
          <input type="email" required {...address.props} autoComplete="off" value={data.contact} onChange={e => set('contact', e.target.value)} />
          {address.hint}
        </label>
        {data.coauthors.map((c, i) => <div className="author-grid" key={i}>
          <label className="form-row">ФИО соавтора {i + 1} *
            <input required maxLength={255} {...inputs.props('name'+i)} value={c.full_name} onChange={e => updateCoauthor(i, { full_name: e.target.value })} />
            {inputs.hint('name'+i)}
          </label>
          <label className="form-row">Организация *
            <input required maxLength={255} {...inputs.props('org'+i)} value={c.organization} onChange={e => updateCoauthor(i, { organization: e.target.value })} />
            {inputs.hint('org'+i)}
          </label>
          <label className="form-row">Должность
            <input maxLength={255} value={c.work_position} onChange={e => updateCoauthor(i, { work_position: e.target.value })} />
          </label>
          <div className="request-actions">
            <label><input type="checkbox" checked={!!c.student} onChange={e => updateCoauthor(i, { student: e.target.checked })} /> Обучающийся</label>
            <button className="remove-button" aria-label="Удалить соавтора" onClick={() => set('coauthors', data.coauthors.filter((_, n) => n !== i))}>×</button>
          </div>
        </div>)}
        <button className="add-button" onClick={() => set('coauthors', [...data.coauthors, { full_name: '', organization: '', work_position: '' }])}>+ Добавить соавтора</button>
        {allStudents(data) && <label className="form-row">ФИО научного руководителя *
          <input required {...inputs.props('supervisor')} value={data.supervisor} onChange={e => set('supervisor', e.target.value)} />
          {inputs.hint('supervisor')}
        </label>}
        <label className="form-row">Редактор (если есть)
          <input value={data.editor} maxLength={255} onChange={e => set('editor', e.target.value)} placeholder="ФИО редактора" />
        </label>
      </div>}
      {step === 1 && form && <div className="wizard-panel">
        <h2>Комплект документов</h2>
        <small>Только вымышленные материалы. До 30 МБ на файл. Загрузки сохраняются сразу.</small>
        {attachment('material', 'Материал Word (.doc, .docx) *')}
        {!USE_MOCK && attachment('research', 'Дополнительный материал (DOC, DOCX, PDF, PNG, JPEG)')}
        {foreign && <>
          <div className="summary">Включите в русский реферат перевод названия «{data.russian_title}» и всех авторов:
            {' '}{[author, ...data.coauthors.map(c => c.full_name)].map(initials).join(', ')}. Тезисы требуют отдельного согласования.</div>
          {attachment('abstract', 'Русский реферат (PDF, PNG, JPEG) *')}
        </>}
        <CertificatePanel form={form} onChange={applyResponse} busy={busy} setBusy={setBusy} />
      </div>}
      {step >= 2 && form && <div className="wizard-panel">
        <h2>{step === 2 ? 'Проверьте данные' : 'Подтверждение подачи'}</h2>
        <div className="summary">
          <p><strong>{data.title}</strong> {foreign && ' / ' + data.russian_title}</p>
          <p>{materialTypes.find(m => m.code === data.type)?.name} · {data.field} · {data.print_sheets} печ. л.</p>
          <p>Авторы: {[author, ...data.coauthors.map(c => c.full_name)].join(', ')} · {data.contact}</p>
          {data.editor && <p>Редактор: {data.editor}</p>}
          {allStudents(data) && <p>Научный руководитель: {data.supervisor}</p>}
          <p>{data.publication_place} · публикация {data.publication_date}</p>
          <p className={days < 15 ? 'critical' : ''}>Первое раскрытие {date} · рабочих дней до раскрытия: {days}</p>
          <p>Файлы: {form.files.map(f => f.name).join(', ')}</p>
          <p>Справка v{currentCertificate(form)?.version} · {currentCertificate(form)?.scan?.name}</p>
          {data.original_id && <p>Изменения: {data.changes}</p>}
        </div>
        {step === 3 && <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
          Подтверждаю комплектность, совпадение названий, аффилиации и наличие необходимых подписей.
          После подачи изменения возможны только при возврате.</label>}
      </div>}
    </fieldset>
    {error && <div className="error" role="alert">{error}</div>}
    {(notice || busy) && <p role="status">{busy ? 'Сохранение…' : notice}</p>}
    <div className="wizard-footer">
      {step > 0 && <button className="back-button" disabled={busy} onClick={() => move(step - 1)}>← Назад</button>}
      <div className="spacer" />
      {step === 0 && <button className="save-draft-button" disabled={busy} onClick={() => run(async () => {
        if (!validFields(true)) return;
        const saved = await save();
        setNotice('Изменения в заявке №' + saved.id + ' сохранены');
      })}>Сохранить черновик</button>}
      <button className="new-request-button" disabled={busy || (step === 3 && !confirmed)} onClick={next}>
        {step === 3 ? 'Отправить заявку' : 'Далее →'}
      </button>
    </div>
  </main>;
}
