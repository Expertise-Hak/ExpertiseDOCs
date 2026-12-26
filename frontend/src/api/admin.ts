import { USE_MOCK } from './client';
import { adminMock } from './admin.mock';
import { adminReal } from './admin.real';

export const adminApi = USE_MOCK ? adminMock : adminReal;
