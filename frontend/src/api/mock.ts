import { draftOf } from './authorRules';
import type { Form, Field, FormReturn } from '../types';

export const MOCK_FIELDS: Field[] = [
  { id: 1, name: 'Математическая робототехника', code: 'robotics' },
  { id: 2, name: 'Искусственный интеллект', code: 'ai' },
  { id: 3, name: 'Биотехнологии', code: 'biotech' },
  { id: 4, name: 'Квантовые технологии', code: 'quantum' },
];

export const MOCK_FORMS: Form[] = [
  {
    id: 1,
    author_id: 1,
    status: 'submitted',
    type: 'article',
    language: 'ru',
    direction: null,
    publication_place: 'Москва, журнал «Робототехника»',
    publication_date: '2026-12-31',
    field_id: 1,
    field_name: 'Математическая робототехника',
    coauthors: [
      { id: 1, full_name: 'Петров Пётр Петрович', organization: 'Университет «Сириус»', work_position: 'доцент' },
    ],
    files: [],
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:30:00Z',
    submitted_at: '2026-12-01T10:30:00Z',
    is_critical: false,
  },
  {
    id: 2,
    author_id: 1,
    status: 'rejected',
    type: 'thesis',
    language: 'en',
    direction: null,
    publication_place: 'Санкт-Петербург, конференция ICML',
    publication_date: '2027-01-15',
    field_id: 2,
    field_name: 'Искусственный интеллект',
    coauthors: [],
    files: [],
    created_at: '2026-12-02T12:00:00Z',
    updated_at: '2026-12-03T09:00:00Z',
    submitted_at: null,
    is_critical: true,
  },
  {
    id: 3,
    author_id: 1,
    status: 'draft',
    type: null,
    language: 'ru',
    direction: null,
    publication_place: null,
    publication_date: null,
    field_id: null,
    field_name: null,
    coauthors: [],
    files: [],
    created_at: '2026-12-04T15:00:00Z',
    updated_at: '2026-12-04T15:00:00Z',
    submitted_at: null,
    is_critical: false,
  },
  {
    id: 4,
    author_id: 1,
    status: 'under_review',
    type: 'presentation',
    language: 'ru',
    direction: null,
    publication_place: 'Сириус, конференция',
    publication_date: '2027-02-01',
    field_id: 3,
    field_name: 'Биотехнологии',
    coauthors: [
      { id: 2, full_name: 'Иванова Анна Сергеевна', organization: 'МГУ', work_position: 'студент' },
      { id: 3, full_name: 'Сидоров Иван Иванович', organization: 'Сириус', work_position: 'профессор' },
    ],
    files: [],
    created_at: '2026-12-05T09:00:00Z',
    updated_at: '2026-12-06T11:00:00Z',
    submitted_at: '2026-12-05T09:30:00Z',
    is_critical: false,
  },
  {
    id: 5,
    author_id: 1,
    status: 'approved',
    type: 'article',
    language: 'ru',
    direction: null,
    publication_place: 'Москва, журнал «Квант»',
    publication_date: '2026-11-01',
    field_id: 4,
    field_name: 'Квантовые технологии',
    coauthors: [],
    files: [],
    created_at: '2026-10-01T10:00:00Z',
    updated_at: '2026-10-15T12:00:00Z',
    submitted_at: '2026-10-01T10:30:00Z',
    is_critical: false,
    conclusion: {
      id: 1,
      version: 1,
      content: 'Материал не содержит сведений, составляющих государственную тайну. Публикация разрешена.',
      status: 'confirmed',
      confirmed_by: 'Петрова П.П. (председатель)',
      confirmed_at: '2026-10-15T12:00:00Z',
      created_at: '2026-10-14T09:00:00Z',
    },
  },
];

export const MOCK_RETURNS: FormReturn[] = [
  { reason: 'Неполный комплект документов: отсутствует реферат на русском языке', created_at: '2026-12-03T09:00:00Z' },
  { reason: 'До даты публикации менее 15 рабочих дней', created_at: '2026-12-02T14:00:00Z' },
];

export function initialForms(): Form[] {
  const forms = structuredClone(MOCK_FORMS);
  const titles = ['Управление движением робота', 'Machine learning in education', '', 'Модели роста', 'Квантовый сенсор'];
  forms.forEach((f, index) => {
    f.title = titles[index];
    f.author_name = 'Иванов Иван Иванович';
    f.revision = 1;
    f.print_sheets = f.type ? '1.5' : '';
    f.version = f.status === 'draft' ? 0 : 1;
    f.history = [{ action: 'Заявка создана', created_at: f.created_at }];
    if (f.submitted_at) f.history.push({ action: 'На проверке', created_at: f.submitted_at });
    if (f.conclusion?.confirmed_at) f.history.push({ action: 'ЭЗ утверждено', created_at: f.conclusion.confirmed_at });
  });
  forms[3].history!.push({ action: 'На экспертизе', created_at: forms[3].updated_at });
  const returned = forms[1];
  returned.russian_title = 'Машинное обучение в образовании';
  returned.returns = structuredClone(MOCK_RETURNS);
  returned.version = 2;
  returned.submitted_at = '2026-12-03T08:30:00Z';
  returned.versions = [
    { version: 1, submitted_at: '2026-12-02T13:00:00Z', data: { ...draftOf(returned), publication_date: '2026-12-10' }, files: [] },
    { version: 2, submitted_at: returned.submitted_at, data: draftOf(returned), files: [] },
  ];
  returned.history!.push(
    { action: 'Подана версия 1', created_at: '2026-12-02T13:00:00Z' },
    { action: 'Возвращена', ...eventFor(MOCK_RETURNS[1]) },
    { action: 'Подана версия 2', created_at: returned.submitted_at },
    { action: 'Возвращена', ...eventFor(MOCK_RETURNS[0]) },
  );
  forms.push({
    ...structuredClone(forms[3]), id: 6, status: 'external', title: 'Динамика популяций',
    memo: { stage: 'waiting' },
    history: [...forms[3].history!, { action: 'Письмо ЦИСПТ • требуется служебная записка', created_at: forms[3].updated_at }],
  });
  const archived = structuredClone(forms[4]);
  archived.id = 7;
  archived.status = 'archived';
  archived.title = 'Применение оптических датчиков';
  archived.conclusion = { ...archived.conclusion!, id: 2, content: 'Публикация запрещена. Решение комиссии • демонстрационный пример.' };
  archived.delivery = 'Передача скана отмечена в демо. Реальное письмо не отправлялось.';
  archived.history!.push({ action: 'Передана в архив', created_at: '2026-10-16T12:00:00Z' });
  forms.push(archived);
  return forms;
}

function eventFor(item: FormReturn) {
  return { comment: item.reason, created_at: item.created_at };
}
