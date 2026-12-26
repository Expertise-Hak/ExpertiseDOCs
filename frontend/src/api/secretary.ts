import { USE_MOCK } from './client';
import { secretaryMock } from './secretary.mock';
import { secretaryReal } from './secretary.real';

export const secretaryApi = USE_MOCK ? secretaryMock : secretaryReal;
