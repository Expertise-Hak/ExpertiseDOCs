import type { FormsApi } from './forms.interface';
import { formsApiReal } from './forms.real';
import { formsApiMock } from './forms.mock';

import { USE_MOCK } from './client';

export const formsApi: FormsApi = USE_MOCK ? formsApiMock : formsApiReal;

export const {
  listFields,
  listMyForms,
  getForm,
  createForm,
  updateForm,
  submitForm,
  withdrawForm,
  uploadFile,
  getReturns,
  downloadFile,
  generateCertificate,
  signCertificate,
  updateMemo,
} = formsApi;

// Mock cards already include returns. Only the server keeps them at a separate endpoint.
export async function getAuthorCard(id: number) {
  const item = await getForm(id);
  if (!USE_MOCK && item.status === 'rejected' && !item.returns) item.returns = await getReturns(id);
  return item;
}
