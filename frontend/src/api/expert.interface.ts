import type { ChairReview } from './chairRules';
import type { Form, FormFile } from '../types';
import type { Opinion } from './secretary.interface';

export interface ReviewInput {
  codes: string[];
  decision: string;
  reason: string;
  missing: string;
}

export interface ReviewDraft extends ReviewInput {
  version: number;
  round: number;
  assignment: number;
  expert: number;
  form: number;
  updated: string;
}

export interface FinalMark {
  expert: number;
  version: number;
  at: string;
  agree: boolean;
  reason: string;
}

export interface Attachment {
  id: number;
  name: string;
  label: string;
  size?: number;
  type?: FormFile['type'];
}

export interface ServerDraft {
  decision?: string;
  missing?: string;
  option_ids: number[];
  reason: string | null;
  updated_at: string;
}

export interface Assignment {
  serverDraft?: ServerDraft | null;
  id: number;
  form: Form;
  round?: number;
  draftAssignment?: number;
  documentVersions?: Record<number, number>;
  documents: Attachment[];
  draft?: ReviewDraft;
  signed?: Opinion;
  externalResult?: string;
  notice?: string;
  isChair?: boolean;
  commission?: ChairReview;
  final?: { number: string; date: string; version: number; text: string; mark?: FinalMark; disputed: boolean };
}

export type ExpertCommand =
  | { kind: 'draft' | 'sign'; input: ReviewInput; preview?: string }
  | { kind: 'final'; version: number; agree: boolean; reason: string };

export type AssignmentRow = Pick<Assignment, 'id' | 'notice' | 'isChair' | 'final'> & {
  form: Pick<Form, 'id' | 'title' | 'author_name' | 'publication_date' | 'first_disclosure_date' | 'status' | 'status_label' | 'version'>;
};

export interface ExpertApi {
  list(): Promise<AssignmentRow[]>;
  get(id: number): Promise<Assignment>;
  preview(id: number, fileId: number): Promise<Blob>;
  approve(id: number, revision: number | undefined, version: number): Promise<string>;
  execute(id: number, revision: number | undefined, command: ExpertCommand): Promise<Assignment>;
}
