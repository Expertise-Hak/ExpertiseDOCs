import type { FinalMark, ReviewInput } from './expert.interface';
import type { Form, Memo } from '../types';

export type Route = 'А' | 'Б';
export interface Limits { minimum: number; quorum: number }
export interface Check {
  version: number;
  marks: Record<string, boolean>;
  originals: boolean;
  note: string;
  at: string;
  by: number;
}
export interface Team extends Limits {
  members: number[];
  chair: number;
  at: string;
}
export interface Opinion {
  assignment?: number;
  review?: ReviewInput;
  wording?: Record<string,string>;
  expert: number;
  version: number;
  round: number;
  decision: string;
  text: string;
  signed: string;
}
export interface External {
  reason: string;
  recipient: string;
  notified: string;
  sent?: string;
  sender?: string;
  reference?: string;
  result?: { file: number; name: string; text: string; version: number; at: string };
  clarification?: string;
}
export interface Edition {
  version: number;
  number: string;
  date: string;
  text: string;
  opinions: Opinion[];
  marks?: FinalMark[];
  pdf: number;
  docx: number;
  generationMs: number;
}
export interface Office {
  checks?: Check[];
  accepted?: { at: string; number: number; submitted: string };
  route?: Route;
  teams?: Team[];
  opinions?: Opinion[];
  round?: number;
  external?: External[];
  editions?: Edition[];
  registration?: { version: number; number: string; date: string; signatures: string[] };
  issued?: { at: string; by: string; version: number; method: string };
  archive?: { at: string; until: string; version: number };
}

export type CheckInput = Pick<Check, 'marks' | 'originals' | 'note'> & { certificateId?: number };

export type Command =
  | ({ kind: 'check' } & CheckInput)
  | { kind: 'accept'; inspection?: CheckInput }
  | { kind: 'return'; reason: string; note: string; eventId?: number; shareDocuments?: boolean }
  | { kind: 'route'; fieldId: number; eventId?: number }
  | { kind: 'team'; start?: { fieldId: number; inspection?: CheckInput }; eventId?: number; members: number[]; chair: number; limits: Limits }
  | { kind: 'register'; heading?: string; number: string; date: string; text: string }
  | { kind: 'external'; reason: string; recipient: string; notified: boolean }
  | { kind: 'memo'; memo: Memo }
  | { kind: 'send' }
  | { kind: 'clarify'; note: string }
  | { kind: 'result'; file: File; text: string }
  | { kind: 'issue'; method: 'scan' | 'manual' | 'failed' }
  | { kind: 'archive' };

export interface SecretaryApi {
  list(): Promise<Form[]>;
  get(id: number): Promise<Form>;
  execute(id: number, revision: number | undefined, command: Command): Promise<Form>;
  download(id: number, fileId: number): Promise<Blob>;
  exportRegistry(): Promise<Blob>;
}
