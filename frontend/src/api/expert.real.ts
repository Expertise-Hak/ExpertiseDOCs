import { apiRequest, ApiError } from './client';
import type { Form } from '../types';
import type { ExpertApi } from './expert.interface';
import { formDocuments } from './expertRules';

export const expertReal: ExpertApi = {
  async list() {
    const rows = await apiRequest<{ assignment_id: number }[]>('/expert/assignments');
    // The list DTO contains no title or disclosure date.
    return Promise.all(rows.map(row => expertReal.get(row.assignment_id)));
  },
  async get(id) {
    const { form } = await apiRequest<{ form: Form }>('/expert/assignments/' + id);
    return { id, form, documents: formDocuments(form) };
  },
  async preview(id, fileId) {
    const card = await expertReal.get(id);
    if (!card.documents.some(d => d.id === fileId)) throw new ApiError(403, 'FORBIDDEN', 'Нет доступа к документу');
    return apiRequest<Blob>('/files/' + fileId, { headers: { Accept: 'application/octet-stream' } });
  },
  async approve() {
    throw Error('Нет серверного контракта проверки полномочий и утверждения версии ЭЗ');
  },
  async execute() {
    throw Error('Сервер пока не поддерживает полную запись решения и подписи версии');
  },
};
