import { apiRequest, ApiError } from './client';
import type { Form } from '../types';
import type { ExpertApi } from './expert.interface';
import { formDocuments } from './expertRules';
import { adaptForm } from './forms.real';

export interface ReviewOption {
  id: number;
  code: string;
  label: string;
  description: string | null;
}

export function reviewOptions(signal: AbortSignal) {
  return apiRequest<ReviewOption[]>('/expert/review-options', { signal });
}

export async function saveReview(id: number, option_ids: number[], reason: string, submit: boolean) {
  if (submit && !option_ids.length) throw Error('Выберите хотя бы один пункт');
  if (Array.from(reason).length > 4000) throw Error('Обоснование не должно превышать 4000 символов');
  const result = await apiRequest<{ id: number; assignment_id: number; status: string }>(
    `/expert/assignments/${id}/review`, {
      method: 'PUT', body: JSON.stringify({ option_ids, reason: reason.trim() || null, submit }),
    });
  if (result.assignment_id !== id || !Number.isInteger(result.id) || result.status !== (submit ? 'submitted' : 'draft'))
    throw Error('Сервер не подтвердил операцию. Обновите список назначений.');
}

export const expertReal: ExpertApi = {
  async list() {
    const rows = await apiRequest<{ assignment_id: number; review_status: string | null }[]>('/expert/assignments');
    // The list DTO contains no title or disclosure date.
    return Promise.all(rows.map(async row => ({
      ...await expertReal.get(row.assignment_id),
      notice: row.review_status === 'draft' ? 'Есть сохранённый черновик' : undefined,
    })));
  },
  async get(id) {
    const data = await apiRequest<{ assignment_id: number; form: Form }>('/expert/assignments/' + id);
    if (data.assignment_id !== id) throw Error('Получено другое назначение. Обновите список.');
    const form = adaptForm(data.form);
    return { id, form, documents: formDocuments(form) };
  },
  async preview(id, fileId) {
    const card = await expertReal.get(id);
    if (!card.documents.some(d => d.id === fileId)) throw new ApiError(403, 'FORBIDDEN', 'Нет доступа к документу');
    return apiRequest<Blob>('/files/' + fileId + '?preview=true', { headers: { Accept: 'application/octet-stream' } });
  },
  async approve() {
    throw Error('Нет серверного контракта проверки полномочий и утверждения версии ЭЗ');
  },
  async execute() {
    throw Error('Сервер пока не поддерживает полную запись решения и подписи версии');
  },
};
