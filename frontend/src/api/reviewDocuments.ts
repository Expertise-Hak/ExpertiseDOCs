import { apiRequest, USE_MOCK } from './client';
import { expertApi } from './expert';
import type { Assignment, Attachment } from './expert.interface';
import { readPdfDrafts, savePdfDraft } from './reviewDraftStore';
import type { User } from '../types';

export interface DraftVersion {
  version: number;
  saved_at: string;
}

export function reviewDocuments(item: Assignment, doc: Attachment, user: User) {
  const path = `/expert/assignments/${item.id}/documents/${doc.id}/review`;
  const key = JSON.stringify([user.id, item.id, item.draftAssignment, item.form.version, item.round, doc.id]);
  return {
    async list(): Promise<DraftVersion[]> {
      if (!USE_MOCK) return apiRequest<DraftVersion[]>(path, { cache: 'no-store' });
      return (await readPdfDrafts(key)).map(({ version, saved_at }) => ({ version, saved_at }));
    },
    async pdf(version?: number): Promise<Blob> {
      if (!USE_MOCK) {
        return apiRequest<Blob>(path + '/pdf' + (version === undefined ? '' : '?version=' + version),
          { headers: { Accept: 'application/octet-stream' }, cache: 'no-store' });
      }
      const drafts = await readPdfDrafts(key);
      const saved = version === undefined ? drafts[0] : drafts.find(row => row.version === version);
      if (saved) return saved.pdf;
      if (version) throw Error('Версия черновика не найдена.');
      return expertApi.preview(item.id, doc.id);
    },
    async save(pdf: Blob, expectedVersion: number) {
      if (USE_MOCK) return { version: await savePdfDraft(key, pdf, expectedVersion), previous_version: expectedVersion || null };
      const data = new FormData();
      data.set('file', pdf, 'review.pdf');
      data.set('expected_version', String(expectedVersion));
      const saved = await apiRequest<{ version: number; previous_version: number | null }>(path, { method: 'PUT', body: data });
      if (saved.version !== expectedVersion + 1) throw Error('Сервер не подтвердил версию PDF.');
      return saved;
    },
  };
}

export function downloadReturnedDocument(form: number, id: string, preview = false) {
  const path = preview ? `/secretary/forms/${form}/review-documents` : `/forms/${form}/returned-documents`;
  return apiRequest<Blob>(`${path}/${encodeURIComponent(id)}`,
    { headers: { Accept: 'application/octet-stream' }, cache: 'no-store' });
}

export function downloadSecretaryReviewDocument(formId: number, objectId: string) {
  return apiRequest<Blob>(`/secretary/forms/${formId}/review-documents/${encodeURIComponent(objectId)}`,
    { headers: { Accept: 'application/octet-stream' }, cache: 'no-store' });
}
