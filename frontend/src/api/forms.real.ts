import { draftError, allStudents, checkFile, editable } from './authorRules';
import { ApiError, apiRequest } from './client';
import { downloadDocument, fileRequest, PendingAttachment, uploadDocument, uploadScan, validFileId } from './files.real';
import type { DocumentKind } from './files.real';
import type { FormsApi } from './forms.interface';
import type { Certificate, Field, Form, FormDraft, FormFile, FormReturn } from '../types';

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
  audit: { created_at: string; event: string; details?: string }[];
}

function scanName(c: WireCertificate): string {
  const entry = c.audit?.find(a => a.event === 'scan_uploaded');
  if (entry?.details) {
    try {
      const details: unknown = JSON.parse(entry.details);
      if (details && typeof details === 'object' && 'file_id' in details && details.file_id === c.scan_file_id &&
          'file_name' in details && typeof details.file_name === 'string') return details.file_name;
    } catch { /* Older versions may not include structured audit details. */ }
  }
  return 'Скан справки v' + c.version;
}

const wireType = (type: string | null) => type === 'thesis' ? 'theses' : type || null;

export function adaptForm(form: Form): Form {
  if (!Number.isInteger(form.id) || !Array.isArray(form.files) || form.files.some(f => !validFileId(f?.id)) || !Array.isArray(form.coauthors) ||
      typeof form.status !== 'string') throw Error('Сервер вернул неполные данные заявки');
  return {
    ...form, type: form.type === 'theses' ? 'thesis' : form.type,
    print_sheets: form.print_sheets == null ? null : String(form.print_sheets),
    author_organization: form.author_organization ?? undefined,
    history: form.history?.map(event => ({ ...event, actor_id: event.actor_id ?? undefined, comment: event.comment ?? undefined })),
  };
}

async function withCertificates(form: Form): Promise<Form> {
  const versions = await apiRequest<WireCertificate[]>(`/forms/${form.id}/certificate`, { cache: 'no-store' });
  const certificates = versions.sort((a, b) => a.version - b.version).map((c, i): Certificate => ({
    id: c.id, version: c.version, created_at: c.audit?.[0]?.created_at, generation_ms: c.generation_ms,
    pdf: c.pdf_file_id, docx: c.docx_file_id, signed_by: c.signed_by_name ?? undefined,
    signed_at: c.signed_at ?? undefined,
    scan: c.scan_file_id ? { id: c.scan_file_id, name: scanName(c) } : undefined,
    valid: c.version > (form.invalidated_through ?? 0) && i === versions.length - 1 && c.title.trim() === form.title?.trim() &&
      c.material_type === wireType(form.type) && Number(c.print_sheets) === Number(form.print_sheets),
  }));
  return { ...adaptForm(form), certificates, russian_title: form.russian_title ?? versions[versions.length - 1]?.russian_title ?? '' };
}

function wireDraft(d: FormDraft) {
  const issue = draftError(d);
  if (issue) throw Error(issue);
  if (d.title.length > 1000 || d.publication_place.length > 500 || d.author_organization.length > 500 ||
      d.field.length > 255 || d.editor.length > 255 || d.language.length > 50)
    throw Error('Проверьте длину названия (до 1000), места публикации и организации (до 500), направления и редактора (до 255), языка (до 50).');
  if (d.print_sheets && (!/^\d{1,6}(\.\d{1,2})?$/.test(d.print_sheets) || Number(d.print_sheets) <= 0))
    throw Error('Укажите положительный объём до 999999,99 печатного листа');
  if (d.coauthors.some(c => c.full_name.trim().length < 2 || c.full_name.length > 255 ||
      c.organization.length > 255 || c.work_position.length > 255))
    throw Error('Проверьте данные соавторов. ФИО от 2 символов, каждое поле до 255 символов.');
  return {
    original_id: d.original_id, changes: d.changes.trim(),
    title: d.title, type: wireType(d.type), field: d.field || null,
    author_organization: d.author_organization, language: d.language,
    print_sheets: d.print_sheets || null, editor: d.editor || null,
    publication_date: d.publication_date || null, publication_place: d.publication_place,
    first_disclosure_date: d.first_disclosure_date || null,
    contact: d.contact.trim() || null, student: d.student,
    supervisor: allStudents(d) ? d.supervisor.trim() : '',
    russian_title: d.language === 'ru' ? '' : d.russian_title.trim(),
    coauthors: d.coauthors.map(({ full_name, organization, work_position, student }) =>
      ({ full_name, organization, work_position, student: !!student })),
  };
}

async function unsupported(): Promise<never> {
  throw Error('Операция пока доступна только в демонстрационном режиме');
}

export function patchDraft(id: number, data: FormDraft, keepField = false, revision?: number) {
  const draft = wireDraft(data);
  // PATCH distinguishes a missing field (unchanged) from null (clear).
  const body = JSON.stringify({ ...draft, field: keepField ? undefined : draft.field, revision });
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
  getForm: (id) => currentForm(id).then(withCertificates),
  createForm: (data) =>
    apiRequest<Form>('/forms', { method: 'POST', body: JSON.stringify(wireDraft(data)) }).then(adaptForm),
  updateForm: (id, data, revision) => patchDraft(id, data, false, revision),
  submitForm: (id, _revision, confirmed) =>
    apiRequest<Form>(`/forms/${id}/submit`, {
      method: 'POST', body: JSON.stringify({ confirm_completeness: confirmed, revision: _revision }),
    }).then(adaptForm),
  async uploadFile(id, file, type, _revision, certificateId) {
    if (type !== 'certificate_scan') return attachDocument(id, file, type, undefined, _revision);
    if (!certificateId) throw Error('Выберите подписанную версию');
    await checkFile(file, type);
    const scanId = await uploadScan(id, certificateId, file);
    return refreshAfterChange(id, f => !!f.certificates?.some(c => c.id === certificateId && c.scan?.id === scanId));
  },
  downloadFile: (_id, fileId) => downloadDocument(fileId),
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
  withdrawForm: (id, revision) =>
    apiRequest<Form>(`/forms/${id}/withdraw`, {
      method: 'POST', body: JSON.stringify({ revision }),
    }).then(adaptForm),
  updateMemo: unsupported,
};

async function refreshAfterChange(id: number, confirmed: (form: Form) => boolean, updated?: Form): Promise<Form> {
  try {
    const fresh = updated ? await withCertificates(updated) : await formsApiReal.getForm(id);
    if (fresh.id === id && confirmed(fresh)) return fresh;
  } catch { /* Only retry the read, never repeat a confirmed mutation. */ }
  throw new PendingAttachment('Изменение принято сервером. Не удалось обновить данные заявки.',
    'Обновить заявку', () => refreshAfterChange(id, confirmed));
}

async function currentForm(id: number) {
  const form = adaptForm(await apiRequest<Form>('/forms/' + id, { cache: 'no-store' }));
  if (form.id !== id) throw Error('Проверьте данные заявки.');
  return form;
}

function setAttachments(id: number, file_ids: number[], revision?: number) {
  return fileRequest<Form>('/forms/' + id, { method: 'PATCH', body: JSON.stringify({ file_ids, revision }) }).then(adaptForm);
}

interface MaterialUploadTask {
  id: string;
  form_id: number;
  state: 'queued' | 'processing' | 'succeeded' | 'failed';
  file: FormFile | null;
}

function materialUploadPath(id: number) {
  return `/forms/${id}/material-uploads`;
}

function materialError() {
  return new Error('Попробуйте изменить расширение файла');
}

async function finishMaterialUpload(id: number, task: MaterialUploadTask): Promise<Form> {
  const taskId = task.id;
  const path = `${materialUploadPath(id)}/${taskId}`;
  let retry = 0;
  while (task.form_id === id && (task.state === 'queued' || task.state === 'processing')) {
    await new Promise(resolve => setTimeout(resolve, 750));
    try {
      task = await apiRequest<MaterialUploadTask>(path, { cache: 'no-store' });
      retry = 0;
    } catch (error) {
      if (!(error instanceof ApiError) || ![0, 502, 503, 504].includes(error.status) || ++retry >= 4) {
        throw new PendingAttachment('Не удалось проверить статус загрузки.', 'Проверить статус',
          () => finishMaterialUpload(id, task));
      }
    }
    if (task.id !== taskId) throw materialError();
  }
  if (task.form_id !== id || task.state !== 'succeeded' || !task.file || !validFileId(task.file.id)) throw materialError();
  const fileId = task.file.id;
  return refreshAfterChange(id, form => form.files.some(file => file.id === fileId && file.type === 'material'));
}

export async function resumeMaterialUpload(id: number) {
  const task = await apiRequest<MaterialUploadTask | null>(materialUploadPath(id), { cache: 'no-store' });
  return task ? () => finishMaterialUpload(id, task) : null;
}

async function startMaterialUpload(form: Form, file: File, replaceId?: number) {
  if (!form.revision) throw Error('Обновите карточку заявки.');
  const requestId = crypto.randomUUID();
  const path = materialUploadPath(form.id);
  const data = new FormData();
  data.set('file', file);
  data.set('request_id', requestId);
  data.set('revision', String(form.revision));
  if (replaceId !== undefined) data.set('replace_file_id', String(replaceId));

  async function checkAccepted() {
    try {
      return await apiRequest<MaterialUploadTask>(path + '/' + requestId, { cache: 'no-store' });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) throw materialError();
      throw new PendingAttachment('Не удалось подтвердить приём файла.', 'Проверить статус',
        async () => finishMaterialUpload(form.id, await checkAccepted()));
    }
  }

  let task: MaterialUploadTask;
  try {
    task = await apiRequest<MaterialUploadTask>(path, { method: 'POST', body: data }, 202);
  } catch (error) {
    if (!(error instanceof ApiError) || ![0, 502, 503, 504].includes(error.status)) throw materialError();
    task = await checkAccepted();
  }
  if (task.id !== requestId) throw materialError();
  return finishMaterialUpload(form.id, task);
}

export async function deleteDraft(id: number, revision?: number) {
  if (!revision) throw Error('Обновите карточку заявки.');
  await apiRequest<void>(`/forms/${id}?revision=${revision}`, { method: 'DELETE' }, 204);
}

export async function attachDocument(id: number, file: File, type: DocumentKind, replaceId?: number, revision?: number) {
  try {
    await checkFile(file, type);
  } catch (error) {
    if (type === 'material') throw materialError();
    throw error;
  }
  const theses = type === 'theses';
  function checkTarget(form: Form) {
    if (theses ? form.status !== 'approved' || !form.available_actions?.includes('upload_theses') : !editable(form))
      throw Error('Заявка больше не доступна для этого действия.');
    if (replaceId !== undefined && !form.files.some(x => x.type === type && x.id === replaceId))
      throw Error('Вложение изменилось. Обновите заявку.');
  }
  const before = await currentForm(id);
  checkTarget(before);
  const target = replaceId ?? (type === 'research' ? undefined : before.files.find(x => x.type === type)?.id);
  if (type === 'material') {
    if (revision !== before.revision) throw Error('Заявка изменилась в другой вкладке. Обновите карточку.');
    return startMaterialUpload(before, file, target);
  }
  const stored = await uploadDocument(file, type);
  const linked = (f: Form) => f.files.some(x => x.id === stored.id && x.type === type);
  async function link(): Promise<Form> {
    try {
      // Re-read after the upload and on retries: PATCH replaces the entire list.
      const current = await currentForm(id);
      if (linked(current)) return refreshAfterChange(id, linked, current);
      checkTarget(current);
      if (!theses && type !== 'research' && current.files.find(x => x.type === type)?.id !== target)
        throw Error('Вложение изменилось. Обновите заявку.');
      const ids = current.files.filter(x => x.id !== target).map(x => x.id);
      const updated = theses
        ? adaptForm(await fileRequest<Form>('/forms/' + id + '/files/' + stored.id, { method: 'POST' }))
        : await setAttachments(id, [...ids, stored.id], current.revision);
      if (updated.id !== id || !linked(updated)) throw Error('Файл отсутствует в ответе сервера.');
      return refreshAfterChange(id, linked, updated);
    } catch (e) {
      const reason = e instanceof Error ? e.message : 'Повторите попытку.';
      throw new PendingAttachment('Файл загружен. Привязка к заявке не подтверждена. ' + reason,
        'Повторить привязку', link);
    }
  }
  return link();
}

// PATCH changes the attachment list. It does not delete the file from storage.
export async function detachFile(id: number, fileId: number) {
  const form = await currentForm(id);
  if (!editable(form) || !form.files.some(f => f.id === fileId && ['material','abstract','research'].includes(f.type)))
    throw Error('Вложение недоступно для удаления. Обновите заявку.');
  const file_ids = form.files.filter(f => f.id !== fileId).map(f => f.id);
  const updated = await setAttachments(id, file_ids, form.revision);
  if (updated.id !== id || updated.files.some(f => f.id === fileId)) throw Error('Снятие вложения не подтверждено.');
  return refreshAfterChange(id, f => !f.files.some(x => x.id === fileId), updated);
}

export function attachTheses(id: number, file: File) {
  return attachDocument(id, file, 'theses');
}
