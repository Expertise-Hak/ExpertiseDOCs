import type { FormStatus } from '../types';

export const STATUS_LABELS: Record<FormStatus, string> = {
  draft: 'Черновик',
  submitted: 'На проверке',
  accepted: 'Принята',
  values_check: 'Проверка оформления',
  external: 'Дополнительная экспертиза',
  collected: 'Заключения собраны',
  under_review: 'На экспертизе',
  awaiting_approvement: 'На подписании',
  approved: 'Завершена',
  rejected: 'Возвращена',
  archived: 'В архиве',
  withdrawn: 'Отозвана',
};

export const STATUS_COLORS: Record<FormStatus, string> = {
  draft: '#8a94a6',
  submitted: '#4bbecf',
  accepted: '#2a8a99',
  values_check: '#2a8a99',
  external: '#7257a5',
  collected: '#2a8a99',
  under_review: '#f0a020',
  awaiting_approvement: '#f0a020',
  approved: '#2e7d32',
  rejected: '#b42318',
  archived: '#8a94a6',
  withdrawn: '#8a94a6',
};
