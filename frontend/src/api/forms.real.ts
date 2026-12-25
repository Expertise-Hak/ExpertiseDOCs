import { draftError, allStudents, checkFile, editable } from './authorRules';
import { apiRequest } from './client';
import type { FormsApi } from './forms.interface';
import type { Certificate, Field, Form, FormDraft, FormReturn } from '../types';

// AuthorCertificateResponse in backend/app/schemes.py.
interface WireCertificate {
  id: number;
  version: number;
  material_type: string;
  title: string;
  print_sheets: string | number;
  russian_title: string | null;
  pdf_file_id: number;
  docx_file_id: number;
  scan_file_id: number | null;
  generation_ms: number;
  signed_by_name: string | null;
  signed_at: string | null;
  audit: { created_at: string }[];
}

const wireType = (type: string | null) => type === 'thesis' ? 'theses' : type || null;

export function adaptForm(form: Form): Form {
  if (!Number.isInteger(form.id) || !Array.isArray(form.files) || !Array.isArray(form.coauthors) ||
      typeof form.status !== 'string') throw Error('Сервер вернул неполные данные заявки');
  return {
    ...form, type: form.type === 'theses' ? 'thesis' : form.type,
    print_sheets: form.print_sheets == null ? null : String(form.print_sheets),
    author_organization: form.author_organization ?? undefined,
    history: form.history?.map(event => ({ ...event, actor_id: event.actor_id ?? undefined, comment: event.comment ?? undefined })),
  };
}

async function withCertificates(form: Form): Promise<Form> {
  const versions = await apiRequest<WireCertificate[]>(`/forms/${form.id}/certificate`);
  const certificates = versions.sort((a, b) => a.version - b.version).map((c, i): Certificate => ({
    id: c.id, version: c.version, created_at: c.audit?.[0]?.created_at, generation_ms: c.generation_ms,
    pdf: c.pdf_file_id, docx: c.docx_file_id, signed_by: c.signed_by_name ?? undefined,
    signed_at: c.signed_at ?? undefined,
    scan: c.scan_file_id ? { id: c.scan_file_id, name: 'Скан справки v' + c.version } : undefined,
    valid: i === versions.length - 1 && c.title.trim() === form.title?.trim() &&
      c.material_type === wireType(form.type) && Number(c.print_sheets) === Number(form.print_sheets),
  }));
  return { ...adaptForm(form), certificates, russian_title: versions[versions.length - 1]?.russian_title ?? '' };
}

function wireDraft(d: FormDraft) {
  const issue = draftError(d);
  if (issue) throw Error(issue);
  if (d.original_id) throw Error('API повторной экспертизы не согласован');
  if (d.title.length > 1000 || d.publication_place.length > 500 || d.author_organization.length > 500 ||
      d.field.length > 255 || d.editor.length > 255 || d.language.length > 50)
    throw Error('Проверьте длину названия (до 1000), места публикации и организации (до 500), направления и редактора (до 255), языка (до 50).');
  if (d.print_sheets && (!/^\d{1,6}(\.\d{1,2})?$/.test(d.print_sheets) || Number(d.print_sheets) <= 0))
    throw Error('Укажите положительный объём до 999999,99 печатного листа');
  if (d.coauthors.some(c => c.full_name.trim().length < 2 || c.full_name.length > 255 ||
      c.organization.length > 255 || c.work_position.length > 255))
    throw Error('Проверьте данные соавторов. ФИО от 2 символов, каждое поле до 255 символов.');
  return {
    title: d.title, type: wireType(d.type), field: d.field || null,
    author_organization: d.author_organization, language: d.language,
    print_sheets: d.print_sheets || null, editor: d.editor || null,
    publication_date: d.publication_date || null, publication_place: d.publication_place,
    first_disclosure_date: d.first_disclosure_date || null,
    coauthors: d.coauthors.map(({ full_name, organization, work_position }) =>
      ({ full_name, organization, work_position })),
  };
}

async function unsupported(): Promise<never> {
  throw Error('Операция пока доступна только в демонстрационном режиме');
}

export function patchDraft(id: number, data: FormDraft, keepField = false) {
  const draft = wireDraft(data);
  // PATCH distinguishes a missing field (unchanged) from null (clear).
  const body = JSON.stringify(keepField ? { ...draft, field: undefined } : draft);
  return apiRequest<Form>(`/forms/${id}`, { method: 'PATCH', body }).then(withCertificates);
}

export const formsApiReal: FormsApi = {
  listFields: () => apiRequest<Field[]>('/fields'),
  async listMyForms() {
    const forms = new Map<number, Form>();
    const limit = 100;
    for (let skip = 0; ; skip += limit) {
      const page = await apiRequest<Form[]>(`/forms?skip=${skip}&limit=${limit}`);
      const before = forms.size;
      for (const row of page) forms.set(row.id, adaptForm(row));
      if (page.length < limit) return [...forms.values()];
      if (forms.size === before) throw Error('Не удалось получить следующую страницу заявок');
    }
  },
  getForm: (id) => apiRequest<Form>(`/forms/${id}`).then(withCertificates),
  createForm: (data) =>
    apiRequest<Form>('/forms', { method: 'POST', body: JSON.stringify(wireDraft(data)) }).then(adaptForm),
  updateForm: (id, data) => patchDraft(id, data),
  submitForm: (id, _revision, confirmed) =>
    apiRequest<Form>(`/forms/${id}/submit`, {
      method: 'POST', body: JSON.stringify({ confirm_completeness: confirmed }),
    }).then(adaptForm),
  async uploadFile(id, file, type, _revision, certificateId) {
    await checkFile(file, type);
    const fd = new FormData();
    fd.append('file', file);
    if (type === 'certificate_scan') {
      if (!certificateId) throw Error('Выберите подписанную версию');
      await apiRequest(`/forms/${id}/certificate/${certificateId}/scan`, { method: 'POST', body: fd });
      return formsApiReal.getForm(id);
    }
    const form = await apiRequest<Form>(`/forms/${id}`).then(adaptForm);
    if (!editable(form)) throw Error('Заявка больше не доступна для редактирования');
    const stored = await apiRequest<{ id: number }>(`/files?type=${type}`, { method: 'POST', body: fd }, 201);
    if (!Number.isInteger(stored.id)) throw Error('Сервер не подтвердил загрузку файла');
    const file_ids = [...form.files.filter(x => x.type !== type).map(x => x.id), stored.id];
    return apiRequest<Form>(`/forms/${id}`, { method: 'PATCH', body: JSON.stringify({ file_ids }) }).then(withCertificates);
  },
  downloadFile: (_id, fileId) => apiRequest<Blob>(`/files/${fileId}`, {
    headers: { Accept: 'application/octet-stream' },
  }),
  getReturns: (id) => apiRequest<FormReturn[]>(`/forms/${id}/returns`),
  async generateCertificate(id, _revision, data) {
    await apiRequest(`/forms/${id}/certificate`, {
      method: 'POST', body: JSON.stringify({
        material_type: wireType(data.type), title: data.title, print_sheets: data.print_sheets,
        russian_title: data.language === 'ru' ? null : data.russian_title,
        all_authors_are_students: allStudents(data),
        supervisor_full_name: allStudents(data) ? data.supervisor : null,
      }),
    });
    return formsApiReal.getForm(id);
  },
  async signCertificate(id, _revision, confirmed, certificateId) {
    if (!confirmed || !certificateId) throw Error('Подтвердите подписание выбранной версии');
    await apiRequest(`/forms/${id}/certificate/${certificateId}/sign`, { method: 'POST', body: '{}' });
    return formsApiReal.getForm(id);
  },
  withdrawForm: unsupported,
  updateMemo: unsupported,
};

// PATCH changes the attachment list. It does not delete the file from storage.
export async function detachFile(id: number, fileId: number) {
  const form = await apiRequest<Form>(`/forms/${id}`).then(adaptForm);
  if (!editable(form) || !form.files.some(f => f.id === fileId && ['material','abstract'].includes(f.type)))
    throw Error('Вложение недоступно для удаления. Обновите заявку.');
  const file_ids = form.files.filter(f => f.id !== fileId).map(f => f.id);
  return apiRequest<Form>(`/forms/${id}`, { method: 'PATCH', body: JSON.stringify({ file_ids }) }).then(withCertificates);
}

export async function attachTheses(id: number, file: File) {
  if (!/\.(docx?|pdf)$/i.test(file.name)) throw Error('Выберите DOC, DOCX или PDF');
  await checkFile(file, /\.pdf$/i.test(file.name) ? 'abstract' : 'material');
  const body = new FormData();
  body.append('file', file);
  const stored = await apiRequest<{ id: number }>('/files?type=theses', { method: 'POST', body }, 201);
  if (!Number.isInteger(stored.id)) throw Error('Сервер не подтвердил загрузку тезисов');
  return apiRequest<Form>(`/forms/${id}/files/${stored.id}`, { method: 'POST' }).then(withCertificates);
}
