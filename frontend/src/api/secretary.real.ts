import { adaptForm } from './forms.real';
import { downloadDocument } from './files.real';
import { apiRequest } from './client';
import type { Form, FormReturn } from '../types';
import type { Check, Route, SecretaryApi } from './secretary.interface';

function adapt(form: Form): Form {
  if (['draft','rejected','withdrawn'].includes(form.status)) throw Error('Текущая редакция недоступна секретарю');
  return adaptForm(form);
}

interface SecretaryCard extends Form {
  submission_id?: number;
  route?: Route | null;
  inspections?: Check[];
  certificate?: {
    id: number; version: number; pdf_file_id: number; docx_file_id: number;
    signed_at?: string; signed_by_name?: string; scan_file_id?: number;
    generation_ms: number; all_authors_are_students: boolean;
  };
}

function card(row: SecretaryCard) {
  const form = adapt(row);
  const c = row.certificate;
  if (c) {
    form.certificates = [{
      id: c.id, version: c.version, valid: true, pdf: c.pdf_file_id, docx: c.docx_file_id,
      signed_at: c.signed_at, signed_by: c.signed_by_name, generation_ms: c.generation_ms,
      scan: c.scan_file_id ? { id: c.scan_file_id, name: 'Скан справки' } : undefined,
    }];
    form.all_authors_are_students = c.all_authors_are_students;
  }
  form.revision = row.submission_id;
  form.office = { checks: row.inspections, route: row.route ?? undefined };
  return form;
}

export async function createConclusionDraft(id: number, content: string, eventId: number | undefined) {
  if (!eventId) throw Error('Обновите заявку и проверьте мнения');
  if (!content.trim()) throw Error('Введите текст заключения');
  const draft = await apiRequest<{ id: number; form_id: number; version: number; status: string }>(
    `/secretary/forms/${id}/conclusion`, { method: 'POST', body: JSON.stringify({ content, event_id: eventId }) });
  if (draft.form_id !== id || draft.status !== 'draft' || !Number.isInteger(draft.version))
    throw Error('Не удалось подтвердить сохранение черновика. Уточните результат перед повтором.');
  return draft.version;
}

export const secretaryReal: SecretaryApi = {
  async list() {
    const items = await apiRequest<Form[]>('/secretary/forms', { cache: 'no-store' });
    return items.filter(f => !['draft','rejected','withdrawn'].includes(f.status)).map(adapt);
  },
  async get(id) {
    const f = card(await apiRequest<SecretaryCard>('/secretary/forms/' + id, { cache: 'no-store' }));
    f.returns = await apiRequest<FormReturn[]>('/secretary/forms/' + id + '/returns');
    return f;
  },
  async execute(id, _revision, cmd) {
    if (cmd.kind === 'team') {
      if (!cmd.eventId) throw Error('Обновите карточку заявки');
      if (cmd.start) {
        const { inspection, fieldId } = cmd.start;
        if (inspection && (!_revision || !inspection.certificateId)) throw Error('Обновите карточку заявки');
        const result = await apiRequest<SecretaryCard>('/secretary/forms/' + id + '/start', {
          method: 'POST', body: JSON.stringify({
            field_id: fieldId, event_id: cmd.eventId, expert_ids: cmd.members, chair_id: cmd.chair,
            inspection: inspection && { submission_id: _revision, certificate_id: inspection.certificateId,
              marks: inspection.marks, note: inspection.note, originals: inspection.originals },
          }),
        });
        if (result.id !== id || result.status !== 'under_review') throw Error('Обновите заявку и проверьте состав группы');
        return card(result);
      }
      await apiRequest('/secretary/forms/' + id + '/assign', {
        method: 'POST', body: JSON.stringify({
          expert_ids: cmd.members, chair_id: cmd.chair, event_id: cmd.eventId,
        }),
      });
      return secretaryReal.get(id);
    }
    if (cmd.kind === 'route') {
      if (!cmd.eventId) throw Error('Обновите карточку заявки');
      const result = await apiRequest<SecretaryCard>(`/secretary/forms/${id}/route`, {
        method: 'POST', body: JSON.stringify({ field_id: cmd.fieldId, event_id: cmd.eventId }),
      });
      if (result.id !== id || result.field_id !== cmd.fieldId || !result.route)
        throw Error('Сервер не подтвердил маршрут');
      return card(result);
    }
    if (cmd.kind === 'check' || cmd.kind === 'accept') {
      const inspection = cmd.kind === 'check' ? cmd : cmd.inspection;
      if (!_revision || !inspection?.certificateId) throw Error('Обновите карточку заявки');
      const endpoint = cmd.kind === 'check' ? 'inspection' : 'accept';
      const result = await apiRequest<SecretaryCard>(`/secretary/forms/${id}/${endpoint}`, {
        method: 'POST', body: JSON.stringify({
          submission_id: _revision, certificate_id: inspection.certificateId,
          marks: inspection.marks, originals: inspection.originals, note: inspection.note,
        }),
      });
      return card(result);
    }
    if (cmd.kind === 'return') {
      const reason = [cmd.reason.trim(), cmd.note.trim()].filter(Boolean).join(' — ');
      if (reason.trim().length < 3 || reason.length > 4000) throw Error('Причина должна содержать от 3 до 4000 символов');
      if (!cmd.eventId) throw Error('Обновите карточку перед возвратом');
      const result = await apiRequest<Form>('/secretary/forms/' + id + '/return', {
        method: 'POST', body: JSON.stringify({ reason, event_id: cmd.eventId, share_documents: !!cmd.shareDocuments }),
      });
      if (result.id !== id || result.status !== 'rejected') throw Error('Сервер не подтвердил возврат');
      return adaptForm(result);
    }
    throw Error('Нет полного контракта для этой операции');
  },
  async download(id, fileId) {
    const f = card(await apiRequest<SecretaryCard>('/secretary/forms/' + id, { cache: 'no-store' }));
    const cert = f.certificates?.[0];
    const linked = f.files.some(x => x.id === fileId) || [cert?.pdf, cert?.docx, cert?.scan?.id].includes(fileId);
    if (f.id !== id || !linked) throw Error('Нет доступа к файлу');
    return downloadDocument(fileId);
  },
  async exportRegistry() { throw Error('Контракт экспорта пока не согласован'); },
};
