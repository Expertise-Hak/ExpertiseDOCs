import { adaptForm } from './forms.real';
import { downloadDocument } from './files.real';
import { apiRequest } from './client';
import type { Form, FormReturn } from '../types';
import type { SecretaryApi } from './secretary.interface';

function adapt(form: Form): Form {
  if (['draft','rejected','withdrawn'].includes(form.status)) throw Error('Текущая редакция недоступна секретарю');
  return adaptForm(form);
}

export async function createConclusionDraft(id: number, content: string) {
  if (!content.trim()) throw Error('Введите текст заключения');
  const draft = await apiRequest<{ id: number; form_id: number; version: number; status: string }>(
    `/secretary/forms/${id}/conclusion`, { method: 'POST', body: JSON.stringify({ content }) });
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
    const f = adapt(await apiRequest<Form>('/secretary/forms/' + id, { cache: 'no-store' }));
    f.returns = await apiRequest<FormReturn[]>('/secretary/forms/' + id + '/returns');
    return f;
  },
  async execute(id, _revision, cmd) {
    if (cmd.kind === 'return') {
      const reason = [cmd.reason.trim(), cmd.note.trim()].filter(Boolean).join(' — ');
      if (reason.trim().length < 3 || reason.length > 4000) throw Error('Причина должна содержать от 3 до 4000 символов');
      const current = await secretaryReal.get(id);
      if (!['submitted','values_check','accepted'].includes(current.status)) throw Error('Недопустимый статус возврата');
      const result = await apiRequest<Form>('/secretary/forms/' + id + '/return', {
        method: 'POST', body: JSON.stringify({ reason }),
      });
      if (result.id !== id || result.status !== 'rejected') throw Error('Сервер не подтвердил возврат');
      return adaptForm(result);
    }
    throw Error('Нет полного контракта для этой операции');
  },
  async download(id, fileId) {
    const f = adapt(await apiRequest<Form>('/secretary/forms/' + id, { cache: 'no-store' }));
    if (f.id !== id || !f.files.some(x => x.id === fileId)) throw Error('Нет доступа к файлу');
    return downloadDocument(fileId);
  },
  async exportRegistry() { throw Error('Контракт экспорта пока не согласован'); },
};
