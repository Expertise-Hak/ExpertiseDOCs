import type { FormsApi } from './forms.interface';
import { formsApiReal } from './forms.real';
import { formsApiMock } from './forms.mock';

const USE_MOCK = true;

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
} = formsApi;