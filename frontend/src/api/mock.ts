import type { Form, Field, FormReturn, MaterialType } from '../types';

export const MOCK_FIELDS: Field[] = [
  { id: 1, name: 'Математическая робототехника', code: 'robotics' },
  { id: 2, name: 'Искусственный интеллект', code: 'ai' },
  { id: 3, name: 'Биотехнологии', code: 'biotech' },
  { id: 4, name: 'Квантовые технологии', code: 'quantum' },
];

export const MOCK_MATERIAL_TYPES: MaterialType[] = [
  { code: 'article', name: 'Статья' },
  { code: 'thesis', name: 'Тезисы' },
  { code: 'presentation', name: 'Презентационный материал' },
];

export const MOCK_LANGUAGES = [
  { code: 'ru', name: 'Русский' },
  { code: 'en', name: 'Английский' },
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
    files: [
      { id: 1, name: 'article.pdf', type: 'material', size: 245000, checksum: 'abc123' },
      { id: 2, name: 'abstract.docx', type: 'research', size: 45000, checksum: 'def456' },
    ],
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
    files: [
      { id: 3, name: 'thesis.docx', type: 'material', size: 120000, checksum: 'ghi789' },
    ],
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
    files: [
      { id: 4, name: 'presentation.pdf', type: 'material', size: 500000, checksum: 'jkl012' },
    ],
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
    files: [
      { id: 5, name: 'article_final.pdf', type: 'material', size: 300000, checksum: 'xyz999' },
    ],
    created_at: '2026-10-01T10:00:00Z',
    updated_at: '2026-10-15T12:00:00Z',
    submitted_at: '2026-10-01T10:30:00Z',
    is_critical: false,
    conclusion: {
      id: 1,
      version: 1,
      content: 'Материал не содержит сведений, составляющих государственную тайну. Публикация разрешена.',
      status: 'confirmed',
      confirmed_by: 'Петрова П.П. (Секретарь КВЭК)',
      confirmed_at: '2026-10-15T12:00:00Z',
      created_at: '2026-10-14T09:00:00Z',
    },
    conclusion_version: 1,
    conclusion_confirmed_by: 'Петрова П.П.',
    conclusion_confirmed_at: '2026-10-15T12:00:00Z',
  },
];

export const MOCK_RETURNS: FormReturn[] = [
  { reason: 'Неполный комплект документов: отсутствует реферат на русском языке', created_at: '2026-12-03T09:00:00Z' },
  { reason: 'До даты публикации менее 15 рабочих дней', created_at: '2026-12-02T14:00:00Z' },
];