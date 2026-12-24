import type { AdminApi } from './admin.interface';

// The two PATCH endpoints alone cannot provide the roster, guards and atomic version checks.
async function unavailable(): Promise<never> {
  throw Error('Администрирование доступно в демо. Контракт основного сервера ещё не согласован.');
}
export const adminReal: AdminApi = { get: unavailable, execute: unavailable, exportAudit: unavailable };
