import type { FormsApi } from './forms.interface';
import { MOCK_FIELDS, MOCK_FORMS, MOCK_RETURNS } from './mock';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

let nextId = Math.max(0, ...MOCK_FORMS.map((f) => f.id)) + 1;

export const formsApiMock: FormsApi = {
  async listFields() {
    await delay(200);
    return MOCK_FIELDS;
  },
  async listMyForms() {
    await delay(300);
    return MOCK_FORMS;
  },
  async getForm(id) {
    await delay(200);
    const found = MOCK_FORMS.find((f) => f.id === id);
    if (!found) throw new Error(`Заявка №${id} не найдена`);
    return found;
  },
  async createForm(data) {
    await delay(400);
    const newForm = {
      id: nextId++,
      author_id: 1,
      status: 'draft' as const,
      type: data.type ?? null,
      language: data.language ?? 'ru',
      direction: data.direction ?? null,
      publication_place: data.publication_place ?? null,
      publication_date: data.publication_date ?? null,
      field_id: null,
      field_name: data.field ?? null,
      coauthors: data.coauthors ?? [],
      files: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      submitted_at: null,
      is_critical: false,
    };
    MOCK_FORMS.push(newForm);
    return newForm;
  },
  async updateForm(id, data) {
    await delay(300);
    const idx = MOCK_FORMS.findIndex((f) => f.id === id);
    if (idx === -1) throw new Error(`Заявка №${id} не найдена`);
    const updated = {
      ...MOCK_FORMS[idx],
      ...data,
      status: 'draft' as const,
      updated_at: new Date().toISOString(),
    };
    MOCK_FORMS[idx] = updated;
    return updated;
  },
  async submitForm(id) {
    await delay(400);
    const idx = MOCK_FORMS.findIndex((f) => f.id === id);
    if (idx === -1) throw new Error(`Заявка №${id} не найдена`);
    const submitted = {
      ...MOCK_FORMS[idx],
      status: 'submitted' as const,
      submitted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    MOCK_FORMS[idx] = submitted;
    return submitted;
  },
  async withdrawForm(id) {
    await delay(300);
    const idx = MOCK_FORMS.findIndex((f) => f.id === id);
    if (idx === -1) throw new Error(`Заявка №${id} не найдена`);
    if (MOCK_FORMS[idx].status !== 'submitted') {
      throw new Error('Отзыв возможен только до приёма');
    }
    const withdrawn = {
      ...MOCK_FORMS[idx],
      status: 'withdrawn' as const,
      updated_at: new Date().toISOString(),
    };
    MOCK_FORMS[idx] = withdrawn;
    return withdrawn;
  },
  async uploadFile(file, type) {
    await delay(500);
    return {
      id: Math.floor(Math.random() * 1000000),
      name: file.name,
      type,
      size: file.size,
    };
  },
  async getReturns(formId) {
    await delay(200);
    return formId === 2 ? MOCK_RETURNS : [];
  },
};