import type { AdminApi } from './admin.interface';

// The two PATCH endpoints alone cannot provide the roster, guards and atomic version checks.
async function unavailable(): Promise<never> {
  throw Error('Сервер не предоставляет список пользователей. Изменение доступа без проверки учётной записи недоступно. Для реестра, справочников и аудита нужен серверный контракт.');
}
export const adminReal: AdminApi = { get: unavailable, execute: unavailable, exportAudit: unavailable };
