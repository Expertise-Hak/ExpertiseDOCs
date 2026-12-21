import { useEffect, useState } from 'react';
import { createForm, updateForm, submitForm, uploadFile, getForm, getReturns } from '../api/forms';
import { MOCK_FIELDS, MOCK_MATERIAL_TYPES, MOCK_LANGUAGES } from '../api/mock';
import type { WizardData, Coauthor, FileType, FormReturn } from '../types';

const STEPS = ['Данные', 'Файлы', 'Проверка', 'Отправка'];

const EMPTY: WizardData = {
  type: '',
  coauthors: [],
  editor: '',
  publication_place: '',
  publication_date: '',
  language: 'ru',
  field: '',
  direction: '',
  title: '',
  printed_sheets: '',
  files: [],
  author_certificate_uploaded: false,
  abstract_uploaded: false,
};

interface Props {
  formId?: number | null;
  onDone: () => void;
  onCancel: () => void;
}

export function RequestWizardPage({ formId = null, onDone, onCancel }: Props) {
  const [step, setStep] = useState(0);
  const [data, setData] = useState<WizardData>(EMPTY);
  const [currentFormId, setCurrentFormId] = useState<number | null>(formId);
  const [returns, setReturns] = useState<FormReturn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(!!formId);

  useEffect(() => {
    if (!formId) return;
    setInitialLoading(true);
    Promise.all([getForm(formId), getReturns(formId)])
      .then(([form, formReturns]) => {
        setData({
          type: form.type ?? '',
          coauthors: form.coauthors ?? [],
          editor: '',
          publication_place: form.publication_place ?? '',
          publication_date: form.publication_date ?? '',
          language: form.language ?? 'ru',
          field: form.field_name ?? '',
          direction: form.direction ?? '',
          title: form.field_name ?? '',
          printed_sheets: '1.0',
          files: form.files.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size })),
          author_certificate_uploaded: form.files.some((f) => f.type === 'material'),
          abstract_uploaded: form.files.some((f) => f.type === 'research' || f.type === 'theses'),
        });
        setReturns(formReturns);
      })
      .catch((e) => setError(e.message))
      .finally(() => setInitialLoading(false));
  }, [formId]);

  function set<K extends keyof WizardData>(key: K, value: WizardData[K]) {
    setData((d) => ({ ...d, [key]: value }));
  }

  function addCoauthor() {
    set('coauthors', [...data.coauthors, { full_name: '', organization: '', work_position: '' }]);
  }

  function updateCoauthor(i: number, key: keyof Coauthor, value: string) {
    const next = data.coauthors.map((c, idx) => (idx === i ? { ...c, [key]: value } : c));
    set('coauthors', next);
  }

  function removeCoauthor(i: number) {
    set('coauthors', data.coauthors.filter((_, idx) => idx !== i));
  }

  async function handleFile(file: File, type: FileType) {
    setError(null);
    try {
      const uploaded = await uploadFile(file, type);
      set('files', [...data.files, { id: uploaded.id, name: uploaded.name, type: uploaded.type as FileType, size: uploaded.size }]);
      if (type === 'research' || type === 'theses') set('abstract_uploaded', true);
      if (type === 'material') set('author_certificate_uploaded', true);
    } catch (e: any) {
      setError(e.message);
    }
  }

  function validateStep1(): string | null {
    if (!data.type) return 'Выберите вид материала';
    if (!data.field) return 'Выберите направление';
    if (!data.publication_place.trim()) return 'Укажите место публикации';
    if (!data.publication_date) return 'Укажите дату публикации';
    if (!data.title.trim()) return 'Укажите заголовок';
    return null;
  }

  function validateStep2(): string | null {
    if (data.files.length === 0) return 'Загрузите хотя бы один файл материала';
    if (!data.author_certificate_uploaded) return 'Загрузите скан авторской справки';
    if (data.language !== 'ru' && !data.abstract_uploaded) return 'Для иностранного материала нужен реферат или тезисы на русском языке';
    return null;
  }

  function daysLeft(): number {
    if (!data.publication_date) return 0;
    const today = new Date();
    const target = new Date(data.publication_date);
    const diff = Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    return Math.max(0, diff);
  }

  async function saveDraft() {
    setError(null);
    setLoading(true);
    try {
      const payload = {
        type: data.type || null,
        coauthors: data.coauthors,
        publication_place: data.publication_place || null,
        publication_date: data.publication_date || null,
        language: data.language,
        direction: data.direction || null,
        field: data.field || null,
        file_ids: data.files.map((f) => f.id),
      };
      if (currentFormId === null) {
        const created = await createForm(payload);
        setCurrentFormId(created.id);
      } else {
        await updateForm(currentFormId, payload);
      }
      onDone();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit() {
    const err1 = validateStep1();
    if (err1) { setError(err1); return; }
    const err2 = validateStep2();
    if (err2) { setError(err2); return; }
    if (daysLeft() < 15) { setError('До даты публикации должно оставаться не менее 15 рабочих дней'); return; }

    setError(null);
    setLoading(true);
    try {
      const payload = {
        type: data.type,
        coauthors: data.coauthors,
        publication_place: data.publication_place,
        publication_date: data.publication_date,
        language: data.language,
        direction: data.direction || null,
        field: data.field,
        file_ids: data.files.map((f) => f.id),
      };
      let id = currentFormId;
      if (id === null) {
        const created = await createForm(payload);
        id = created.id;
      } else {
        await updateForm(id, payload);
      }
      await submitForm(id);
      onDone();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  function next() {
    setError(null);
    if (step === 0) {
      const err = validateStep1();
      if (err) { setError(err); return; }
    }
    if (step === 1) {
      const err = validateStep2();
      if (err) { setError(err); return; }
    }
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  }

  function prev() {
    setError(null);
    setStep((s) => Math.max(0, s - 1));
  }

  if (initialLoading) {
    return <div className="loader">Загрузка заявки…</div>;
  }

  return (
    <div className="wizard-page">
      <div className="wizard-header">
        <button className="back-button" onClick={onCancel}>← Назад к заявкам</button>
        <h1>{currentFormId ? `Редактирование заявки №${currentFormId}` : 'Новая заявка'}</h1>
      </div>

      {returns.length > 0 && (
        <div className="error-banner" role="alert">
          <strong>Причина возврата:</strong>
          <p>{returns[0].reason}</p>
        </div>
      )}

      <div className="wizard-steps">
        {STEPS.map((label, i) => (
          <div key={i} className={`wizard-step ${i === step ? 'active' : ''} ${i < step ? 'done' : ''}`}>
            <span className="wizard-step-number">{i + 1}</span>
            <span className="wizard-step-label">{label}</span>
          </div>
        ))}
      </div>

      {error && <div className="error" role="alert">{error}</div>}

      <div className="wizard-content">
        {step === 0 && (
          <div className="wizard-panel">
            <div className="form-row">
              <label>Вид материала *</label>
              <select value={data.type} onChange={(e) => set('type', e.target.value)}>
                <option value="">Выберите…</option>
                {MOCK_MATERIAL_TYPES.map((m) => (
                  <option key={m.code} value={m.code}>{m.name}</option>
                ))}
              </select>
            </div>

            <div className="form-row">
              <label>Заголовок *</label>
              <input value={data.title} onChange={(e) => set('title', e.target.value)} placeholder="Название материала" />
            </div>

            <div className="form-row">
              <label>Направление *</label>
              <select value={data.field} onChange={(e) => set('field', e.target.value)}>
                <option value="">Выберите…</option>
                {MOCK_FIELDS.map((f) => (
                  <option key={f.id} value={f.name}>{f.name}</option>
                ))}
              </select>
            </div>

            <div className="form-row">
              <label>Язык</label>
              <select value={data.language} onChange={(e) => set('language', e.target.value)}>
                {MOCK_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>{l.name}</option>
                ))}
              </select>
            </div>

            <div className="form-row">
              <label>Место публикации *</label>
              <input value={data.publication_place} onChange={(e) => set('publication_place', e.target.value)} placeholder="Журнал, конференция, город" />
            </div>

            <div className="form-row">
              <label>Дата раскрытия / публикации *</label>
              <input type="date" value={data.publication_date} onChange={(e) => set('publication_date', e.target.value)} />
            </div>

            <div className="form-row">
              <label>Печатные листы</label>
              <input value={data.printed_sheets} onChange={(e) => set('printed_sheets', e.target.value)} placeholder="Например, 1.5" />
            </div>

            <div className="form-row">
              <label>Редактор (если есть)</label>
              <input value={data.editor} onChange={(e) => set('editor', e.target.value)} placeholder="ФИО редактора" />
            </div>

            <div className="form-row">
              <label>Соавторы</label>
              {data.coauthors.map((c, i) => (
                <div key={i} className="coauthor-row">
                  <input value={c.full_name} onChange={(e) => updateCoauthor(i, 'full_name', e.target.value)} placeholder="ФИО" />
                  <input value={c.organization} onChange={(e) => updateCoauthor(i, 'organization', e.target.value)} placeholder="Организация" />
                  <input value={c.work_position} onChange={(e) => updateCoauthor(i, 'work_position', e.target.value)} placeholder="Должность" />
                  <button type="button" className="remove-button" onClick={() => removeCoauthor(i)}>×</button>
                </div>
              ))}
              <button type="button" className="add-button" onClick={addCoauthor}>+ Добавить соавтора</button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="wizard-panel">
            <div className="form-row">
              <label>Файл материала *</label>
              <input type="file" onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0], 'material')} />
              {data.files.filter((f) => f.type === 'material').map((f) => (
                <div key={f.id} className="file-item">✓ {f.name} ({Math.round(f.size / 1024)} КБ)</div>
              ))}
            </div>

            <div className="form-row">
              <label>Скан авторской справки *</label>
              <input type="file" onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFile(file, 'material');
              }} />
              {data.author_certificate_uploaded && <div className="file-item">✓ Справка загружена</div>}
            </div>

            {data.language !== 'ru' && (
              <div className="form-row">
                <label>Реферат или тезисы на русском языке *</label>
                <input type="file" onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0], 'research')} />
                {data.abstract_uploaded && <div className="file-item">✓ Реферат загружен</div>}
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="wizard-panel">
            <h2>Проверка данных</h2>
            <div className="summary">
              <p><strong>Вид:</strong> {MOCK_MATERIAL_TYPES.find((m) => m.code === data.type)?.name ?? '—'}</p>
              <p><strong>Заголовок:</strong> {data.title || '—'}</p>
              <p><strong>Направление:</strong> {data.field || '—'}</p>
              <p><strong>Язык:</strong> {data.language === 'ru' ? 'Русский' : 'Английский'}</p>
              <p><strong>Место:</strong> {data.publication_place || '—'}</p>
              <p><strong>Дата:</strong> {data.publication_date || '—'}</p>
              <p><strong>Соавторов:</strong> {data.coauthors.length}</p>
              <p><strong>Файлов:</strong> {data.files.length}</p>
              {daysLeft() < 15 && (
                <p className="critical">⚠️ До даты публикации менее 15 рабочих дней — отправка будет заблокирована</p>
              )}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="wizard-panel">
            <h2>Отправка</h2>
            <p>Проверьте данные и подтвердите отправку.</p>
            <div className="summary">
              <p><strong>Заголовок:</strong> {data.title}</p>
              <p><strong>Направление:</strong> {data.field}</p>
              <p><strong>Файлов:</strong> {data.files.length}</p>
            </div>
          </div>
        )}
      </div>

      <div className="wizard-footer">
        {step > 0 && (
          <button className="back-button" onClick={prev} disabled={loading}>← Назад</button>
        )}
        <div className="spacer" />
        {step < STEPS.length - 1 && (
          <button className="new-request-button" onClick={next} disabled={loading}>Далее →</button>
        )}
        {step === STEPS.length - 1 && (
          <button className="new-request-button" onClick={handleSubmit} disabled={loading}>
            {loading ? 'Отправляем…' : 'Отправить заявку'}
          </button>
        )}
        <button className="save-draft-button" onClick={saveDraft} disabled={loading}>
          Сохранить черновик
        </button>
      </div>
    </div>
  );
}