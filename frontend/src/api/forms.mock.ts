import { draftError, materialTypes } from './authorRules';
import type { FormsApi, Revision } from './forms.interface';
import type { Form, FormDraft, User } from '../types';
import { MOCK_FIELDS } from './mock';
import { store } from './mockStore';
import { ApiError } from './client';
import { mockAuthor } from './auth';
import { approved, checkFile, currentCertificate, detailsError, draftOf, editable,
  memoError, memoStages, submissionError, workingDays } from './authorRules';

function owned(forms: Form[], id: number, user: User) {
  const form = forms.find(f => f.id === id && f.author_id === user.id);
  if (!form) throw new ApiError(403, 'FORBIDDEN', 'Нет доступа к заявке');
  return form;
}

function view(f: Form) {
  const date = f.first_disclosure_date || f.publication_date;
  const { office, ...publicForm } = f;
  return { ...publicForm, conclusion: approved(f) ? f.conclusion : null,
    is_critical: !!date && workingDays(date) <= 15 };
}

function applyDraft(f: Form, d: FormDraft) {
  const issue = draftError(d);
  if (issue) throw Error(issue);
  const field = MOCK_FIELDS.find(item => item.name === d.field);
  const unchanged = !!d.field && d.field === f.field_name && f.field_id != null;
  if (d.field && !field && !unchanged) throw Error('Выберите действующее направление');
  if (f.original_id !== d.original_id) throw Error('Нельзя изменить исходную экспертизу');
  const normalized = draftOf({ ...f, ...d, field_name: d.field });
  if (normalized.language === 'ru') normalized.russian_title = '';
  if (JSON.stringify(draftOf(f)) !== JSON.stringify(normalized)) {
    const cert = currentCertificate(f);
    if (cert) cert.valid = false;
  }
  // Whitelist form fields. Never take status, owner, files or signatures from a draft.
  const { field: name, ...values } = normalized;
  if (values.language === 'ru') {
    f.files = f.files.filter(x => x.type !== 'abstract');
  }
  Object.assign(f, values, { field_id: field?.id ?? (unchanged ? f.field_id : null), field_name: name });
}

type Attachment = (blob: Blob) => number;
function change(id: number, revision: Revision, action: string,
  update: (f: Form, user: User, attach: Attachment, now: string) => void,
  status?: Form['status'], actor = mockAuthor().id) {
  return store(true, (state, files) => {
    const user = mockAuthor();
    if (actor !== user.id) throw Error('Пользователь изменился. Откройте заявку заново');
    const f = owned(state.forms, id, user);
    if (status ? f.status !== status : !editable(f)) throw Error('Действие недоступно в текущем статусе');
    if (revision !== f.revision) throw Error('Заявка уже изменена. Откройте её заново');
    const now = new Date().toISOString();
    update(f, user, blob => {
      const fileId = state.nextFile++;
      files.add(blob, fileId);
      return fileId;
    }, now);
    f.revision = (f.revision ?? 0) + 1;
    f.updated_at = now;
    (f.history ??= []).push({ actor_id: user.id, action, created_at: now });
    state.audit.push({ actor: user.id, action, at: now, form: id });
    return view(f);
  });
}

export const formsApiMock: FormsApi = {
  async listFields() {
    return store(false, () => { mockAuthor(); return structuredClone(MOCK_FIELDS); });
  },
  listMyForms() {
    return store(false, state => {
      const user = mockAuthor();
      return state.forms.filter(f => f.author_id === user.id).map(view)
        .sort((a,b) => b.updated_at.localeCompare(a.updated_at));
    });
  },
  getForm(id) {
    return store(false, state => view(owned(state.forms, id, mockAuthor())));
  },
  getReturns(id) {
    return store(false, state => owned(state.forms, id, mockAuthor()).returns ?? []);
  },
  createForm(data) {
    return store(true, state => {
      const user = mockAuthor();
      if (data.original_id !== undefined) {
        const original = owned(state.forms, data.original_id, user);
        if (!approved(original)) throw Error('Требуется исходное утверждённое ЭЗ');
        if (!data.changes.trim()) throw Error('Опишите существенные изменения');
      }
      const now = new Date().toISOString();
      const action = data.original_id ? 'Новая экспертиза по заявке №' + data.original_id : 'Создан черновик';
      const f: Form = {
        id: Math.max(0, ...state.forms.map(item => item.id)) + 1,
        author_id: user.id, author_name: user.full_name, original_id: data.original_id,
        status: 'draft', type: null, language: 'ru', direction: null, field_id: null, field_name: null,
        publication_place: null, publication_date: null, coauthors: [], files: [],
        created_at: now, updated_at: now, submitted_at: null, is_critical: false,
        version: 0, revision: 1, history: [{ actor_id: user.id, action, created_at: now }],
      };
      // A repeat may refer to a type or field retired since approval.
      applyDraft(f, data.original_id ? {
        ...data, field: MOCK_FIELDS.find(item => item.name === data.field)?.name ?? '',
        type: materialTypes.find(item => item.code === data.type)?.code ?? '',
      } : data);
      state.forms.push(f);
      state.audit.push({ actor: user.id, action, at: now, form: f.id });
      return view(f);
    });
  },
  updateForm(id, data, revision) {
    return change(id, revision, 'Изменения сохранены', f => applyDraft(f, data));
  },
  async submitForm(id, revision, confirmed) {
    const before = await formsApiMock.getForm(id);
    const version = (before.version ?? 0) + 1;
    return change(id, revision, (before.status === 'rejected' ? 'Повторная подача' : 'На проверке') +
      ' • версия ' + version, (f, _user, _attach, now) => {
      if (!MOCK_FIELDS.some(field => field.id === f.field_id && field.name === f.field_name))
        throw Error('Направление изменилось. Обновите заявку и выберите действующее направление.');
      const error = submissionError(f);
      if (error || !confirmed) throw Error(error || 'Подтвердите комплектность');
      f.version = version;
      f.submitted_at = now;
      f.status = 'submitted';
      (f.versions ??= []).push({ version, submitted_at: now, data: structuredClone(draftOf(f)),
        files: structuredClone(f.files), certificate_version: currentCertificate(f)?.version });
    });
  },
  async withdrawForm(id) {
    const f = await formsApiMock.getForm(id);
    return change(id, f.revision, 'Заявка отозвана', item => { item.status = 'withdrawn'; }, 'submitted');
  },
  async uploadFile(id, file, type, revision) {
    const actor = mockAuthor().id;
    if (!['material', 'abstract', 'certificate_scan'].includes(type)) throw Error('Недопустимый вид вложения');
    const labels = { material: 'Материал Word', abstract: 'Русский реферат', certificate_scan: 'Скан справки' };
    await checkFile(file, type);
    const before = await formsApiMock.getForm(id);
    const suffix = type === 'certificate_scan' ? ' v' + currentCertificate(before)?.version : '';
    return change(id, revision, labels[type] + suffix + ' • загрузка', (f, _user, attach) => {
      const cert = currentCertificate(f);
      if (f.language === 'ru' && type === 'abstract') throw Error('Реферат предусмотрен для иностранного материала');
      const item = { id: attach(file), name: file.name, size: file.size, type };
      if (type === 'certificate_scan') {
        if (!cert?.signed_at || cert.scan) throw Error('Нужна подписанная версия справки без скана');
        cert.scan = item;
      } else {
        if (type === 'material' && cert && f.files.some(x => x.type === 'material')) cert.valid = false;
        f.files = [...f.files.filter(x => x.type !== type), item];
      }
    }, undefined, actor);
  },
  async downloadFile(id, fileId) {
    const request = await store(false, (state, files) => {
      const f = owned(state.forms, id, mockAuthor());
      const copy = approved(f) ? f.conclusion?.approvedCopy : undefined;
      const allowed = (copy && (copy.pdf === fileId || copy.docx === fileId)) || f.files.some(x => x.id === fileId) ||
        f.certificates?.some(c => [c.pdf, c.docx, c.scan?.id].includes(fileId)) ||
        f.versions?.some(v => v.files.some(x => x.id === fileId));
      if (!allowed) throw new ApiError(403, 'FORBIDDEN', 'Нет доступа к вложению');
      return files.get(fileId);
    });
    if (!(request.result instanceof Blob)) throw Error('Файл недоступен');
    return request.result;
  },
  async generateCertificate(id, revision) {
    const user = mockAuthor();
    const f = await formsApiMock.getForm(id);
    const draft = draftOf(f);
    const error = detailsError(draft);
    if (!editable(f) || error) throw Error(error || 'Нельзя изменить справку после подачи');
    const version = (f.certificates?.length ?? 0) + 1;
    const start = performance.now();
    const { buildCertificateData, generateDOCX, generatePDFAsync } = await import('./certificate');
    const data = buildCertificateData(draft, user.full_name!, version);
    const [pdf, docx] = await Promise.all([generatePDFAsync(data), generateDOCX(data)]);
    const generation_ms = Math.round(performance.now() - start);
    return change(id, revision, 'Сформирована справка v' + version, (item, _actor, attach, now) => {
      const old = currentCertificate(item);
      if (old) old.valid = false;
      (item.certificates ??= []).push({ version, created_at: now, generation_ms, valid: true,
        pdf: attach(pdf), docx: attach(docx) });
    }, undefined, user.id);
  },
  async signCertificate(id, revision, confirmed) {
    const before = await formsApiMock.getForm(id);
    return change(id, revision, 'Зафиксировано подписание справки v' + currentCertificate(before)?.version,
      (f, user, _attach, now) => {
        const cert = currentCertificate(f);
        if (!cert || cert.signed_at || !confirmed) throw Error('Проверьте версию и подтвердите подписи');
        cert.signed_at = now;
        cert.signed_by = user.full_name;
      });
  },
  async updateMemo(id, revision, memo) {
    return change(id, revision, 'СЗ • ' + memoStages[memo.stage], (f, user, _attach, now) => {
      if (!f.memo) throw Error('Нет запроса на служебную записку');
      const error = memoError(f.memo, memo);
      if (error) throw Error(error);
      if (memo.stage === 'returned') (f.history ??= []).push({
        actor_id: user.id, created_at: now, action: 'Пояснение по возврату СЗ', comment: memo.comment,
      });
      f.memo = memo;
    }, 'external');
  },
};
