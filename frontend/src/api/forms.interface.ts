import type { Field, Form, FormDraft, FormReturn, FileType, Memo } from '../types';

export type UploadKind = Extract<FileType, 'material' | 'abstract' | 'certificate_scan'>;
export type Revision = number | undefined;

export interface FormsApi {
  listFields(): Promise<Field[]>;
  listMyForms(): Promise<Form[]>;
  getForm(id: number): Promise<Form>;
  createForm(data: FormDraft): Promise<Form>;
  updateForm(id: number, data: FormDraft, revision: Revision): Promise<Form>;
  submitForm(id: number, revision: Revision, confirmed: boolean): Promise<Form>;
  withdrawForm(id: number, revision: Revision): Promise<Form>;
  uploadFile(id: number, file: File, type: UploadKind, revision: Revision, certificateId?: number): Promise<Form>;
  getReturns(id: number): Promise<FormReturn[]>;
  downloadFile(id: number, fileId: number): Promise<Blob>;
  generateCertificate(id: number, revision: Revision, data: FormDraft): Promise<Form>;
  signCertificate(id: number, revision: Revision, confirmed: boolean, certificateId?: number): Promise<Form>;
  updateMemo(id: number, revision: Revision, memo: Memo): Promise<Form>;
}
