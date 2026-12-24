import { USE_MOCK } from './client';
import { expertMock } from './expert.mock';
import { expertReal } from './expert.real';

export const expertApi = USE_MOCK ? expertMock : expertReal;
