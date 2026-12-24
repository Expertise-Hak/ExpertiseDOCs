import { reasons } from './secretaryRules';
import { apiRequest } from './client';
import type { Form, FormReturn } from '../types';
import type { SecretaryApi } from './secretary.interface';

function adapt(form: Form): Form {
  if (['draft','rejected','withdrawn'].includes(form.status)) throw Error('Текущая редакция недоступна секретарю');
  return { ...form, type: form.type === 'theses' ? 'thesis' : form.type };
}

export const secretaryReal: SecretaryApi = {
  async list() {
    const items = await apiRequest<Form[]>('/secretary/forms');
    return items.filter(f => !['draft','rejected','withdrawn'].includes(f.status)).map(adapt);
  },
  async get(id) {
    const f = adapt(await apiRequest<Form>('/secretary/forms/' + id));
    f.returns = await apiRequest<FormReturn[]>('/secretary/forms/' + id + '/returns');
    return f;
  },
  async execute(id, _revision, cmd) {
    if (cmd.kind === 'return' && reasons.includes(cmd.reason)) {
      const reason = [cmd.reason, cmd.note.trim()].filter(Boolean).join(' — ');
      const current = await secretaryReal.get(id);
      if (!['submitted','values_check'].includes(current.status)) throw Error('Недопустимый статус возврата');
      return apiRequest<Form>('/secretary/forms/' + id + '/return', {
        method: 'POST', body: JSON.stringify({ reason }),
      });
    }
    throw Error('Нет полного контракта для этой операции');
  },
  async download(id, fileId) {
    const f = await secretaryReal.get(id);
    if (!f.files.some(x => x.id === fileId)) throw Error('Нет доступа к файлу');
    return apiRequest<Blob>('/files/' + fileId, { headers: { Accept: 'application/octet-stream' } });
  },
  async exportRegistry() { throw Error('Контракт экспорта пока не согласован'); },
};
