import { apiRequest, ApiError } from './client';
import type { Form } from '../types';
import type { AssignmentRow, ExpertApi, ServerDraft } from './expert.interface';
import { formDocuments } from './expertRules';
import { adaptForm } from './forms.real';
import { downloadDocument } from './files.real';

export interface ReviewOption {
  id: number;
  code: string;
  label: string;
  description: string | null;
}

export function reviewOptions(signal: AbortSignal) {
  return apiRequest<ReviewOption[]>('/expert/review-options', { signal });
}

export async function saveReview(id: number, option_ids: number[], reason: string, submit: boolean, expected_updated_at: string | null,
  details: { decision: string; missing: string; wording: Record<string, string>;
    document_confirmed?: boolean; document_versions?: Record<number, number> }) {
  if (submit && !option_ids.length) throw Error('Выберите хотя бы один пункт');
  if (Array.from(reason).length > 4000) throw Error('Обоснование не должно превышать 4000 символов');
  const result = await apiRequest<{ id: number; assignment_id: number; status: string; updated_at: string }>(
    `/expert/assignments/${id}/review`, {
      method: 'PUT', body: JSON.stringify({ ...details, confirmed: submit, expected_updated_at, option_ids, reason: reason.trim() || null, submit }),
    });
  if (!result.updated_at || result.assignment_id !== id || !Number.isInteger(result.id) || result.status !== (submit ? 'submitted' : 'draft'))
    throw Error('Сервер не подтвердил операцию. Обновите список назначений.');
  return result.updated_at;
}

export const expertReal: ExpertApi = {
  async list() {
    const rows = await apiRequest<(Omit<AssignmentRow['form'], 'id' | 'status'> & {
      assignment_id: number; form_id: number; review_status: string | null; is_chair: boolean; submission_version?: number;
    })[]>('/expert/assignments', { cache: 'no-store' });
    return Promise.all(rows.map(async row => {
      const notice = row.review_status === 'draft' ? 'Есть сохранённый черновик' : undefined;
      // Older API deployments only return assignment identifiers.
      if (!('title' in row)) return { ...await expertReal.get(row.assignment_id), notice };
      return { id: row.assignment_id, notice, isChair: row.is_chair,
        form: { id: row.form_id, title: row.title, author_name: row.author_name, status: 'under_review' as const, version: row.submission_version,
          first_disclosure_date: row.first_disclosure_date, publication_date: row.publication_date } };
    }));
  },
  async get(id) {
    const data = await apiRequest<{ assignment_id: number; form: Form; is_chair?: boolean; review_draft?: ServerDraft | null;
      previous_opinions?: Form['previous_opinions']; document_versions?: Record<number, number> }>('/expert/assignments/' + id, { cache: 'no-store' });
    if (data.assignment_id !== id) throw Error('Получено другое назначение. Обновите список.');
    const form = adaptForm(data.form);
    form.previous_opinions = data.previous_opinions;
    return { id, form, isChair: data.is_chair, serverDraft: data.review_draft, documentVersions: data.document_versions, documents: formDocuments(form) };
  },
  async preview(id, fileId) {
    const card = await expertReal.get(id);
    if (!card.documents.some(d => d.id === fileId)) throw new ApiError(403, 'FORBIDDEN', 'Нет доступа к документу');
    return downloadDocument(fileId, true);
  },
  async approve() {
    throw Error('Нет серверного контракта проверки полномочий и утверждения версии ЭЗ');
  },
  async execute() {
    throw Error('Сервер пока не поддерживает полную запись решения и подписи версии');
  },
};
