import { draftError } from './authorRules';
import { allStudents } from './authorRules';
import { apiRequest } from './client';
import type { FormsApi } from './forms.interface';
import type { Certificate, Field, Form, FormDraft, FormReturn } from '../types';

// DTOs observed in app/schemes.py (4d6a249). Keep wire names out of UI.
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

function adaptForm(form: Form): Form {
  return { ...form, type: form.type === 'theses' ? 'thesis' : form.type };
}

async function withCertificates(form: Form): Promise<Form> {
  const versions = await apiRequest<WireCertificate[]>(`/forms/${form.id}/certificate`);
  const certificates = versions.sort((a, b) => a.version - b.version).map((c, i): Certificate => ({
    id: c.id, version: c.version, created_at: c.audit[0]?.created_at, generation_ms: c.generation_ms,
    pdf: c.pdf_file_id, docx: c.docx_file_id, signed_by: c.signed_by_name ?? undefined,
    signed_at: c.signed_at ?? undefined,
    scan: c.scan_file_id ? { id: c.scan_file_id, name: 'Скан справки v' + c.version } : undefined,
    valid: i === versions.length - 1 && c.title === form.title &&
      c.material_type === wireType(form.type) && Number(c.print_sheets) === Number(form.print_sheets),
  }));
  return { ...adaptForm(form), certificates, russian_title: versions[versions.length - 1]?.russian_title ?? '' };
}

function wireDraft(d: FormDraft) {
  const issue = draftError(d);
  if (issue) throw Error(issue);
  if (d.original_id) throw Error('API повторной экспертизы не согласован');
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

export const formsApiReal: FormsApi = {
  listFields: () => apiRequest<Field[]>('/fields'),
  listMyForms: () => apiRequest<Form[]>('/forms').then(rows => rows.map(adaptForm)),
  getForm: (id) => apiRequest<Form>(`/forms/${id}`).then(withCertificates),
  createForm: (data) =>
    apiRequest<Form>('/forms', { method: 'POST', body: JSON.stringify(wireDraft(data)) }).then(adaptForm),
  updateForm: (id, data) =>
    apiRequest<Form>(`/forms/${id}`, { method: 'PATCH', body: JSON.stringify(wireDraft(data)) }).then(withCertificates),
  submitForm: (id, _revision, confirmed) =>
    apiRequest<Form>(`/forms/${id}/submit`, {
      method: 'POST', body: JSON.stringify({ confirm_completeness: confirmed }),
    }),
  async uploadFile(id, file, type, _revision, certificateId) {
    const fd = new FormData();
    fd.append('file', file);
    if (type === 'certificate_scan') {
      if (!certificateId) throw Error('Выберите подписанную версию');
      await apiRequest(`/forms/${id}/certificate/${certificateId}/scan`, { method: 'POST', body: fd });
      return formsApiReal.getForm(id);
    }
    const form = await formsApiReal.getForm(id);
    const stored = await apiRequest<{ id: number }>(`/files?type=${type}`, { method: 'POST', body: fd });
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
