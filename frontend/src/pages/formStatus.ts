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

export const STATUS_TONES: Record<FormStatus, 'neutral' | 'info' | 'review' | 'success' | 'warning'> = {
  draft: 'neutral',
  submitted: 'info',
  accepted: 'info',
  values_check: 'info',
  external: 'review',
  collected: 'info',
  under_review: 'review',
  awaiting_approvement: 'review',
  approved: 'success',
  rejected: 'warning',
  archived: 'neutral',
  withdrawn: 'neutral',
};
