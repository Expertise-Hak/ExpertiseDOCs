import { apiRequest } from './client';
import type { FormsApi } from './forms.interface';
import type { Field, Form, FormDraft, FormReturn } from '../types';

export const formsApiReal: FormsApi = {
  listFields: () => apiRequest<Field[]>('/fields'),
  listMyForms: () => apiRequest<Form[]>('/forms'),
  getForm: (id) => apiRequest<Form>(`/forms/${id}`),
  createForm: (data) =>
    apiRequest<Form>('/forms', { method: 'POST', body: JSON.stringify(data) }),
  updateForm: (id, data) =>
    apiRequest<Form>(`/forms/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  submitForm: (id) =>
    apiRequest<Form>(`/forms/${id}/submit`, {
      method: 'POST',
      body: JSON.stringify({ confirm_completeness: true }),
    }),
  uploadFile: (file, type) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiRequest(`/files?type=${type}`, { method: 'POST', body: fd });
  },
  getReturns: (formId) => apiRequest<FormReturn[]>(`/forms/${formId}/returns`),
};