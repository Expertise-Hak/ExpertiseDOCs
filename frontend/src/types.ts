import type { Office } from './api/secretary.interface';

export type Role = 'author' | 'IECC_secretary' | 'expert' | 'admin';

export interface User {
  id: number;
  full_name?: string;
  email: string;
  role: Role;
}

export interface RegisterRequest {
  full_name: string;
  email: string;
  password: string;
}

export interface RegisterResponse {
  id: number;
  full_name: string;
  email: string;
  role: string | null;
}

export interface LoginResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
}

export type FormStatus =
  | 'draft'
  | 'submitted'
  | 'values_check'
  | 'external'
  | 'collected'
  | 'accepted'
  | 'under_review'
  | 'awaiting_approvement'
  | 'approved'
  | 'rejected'
  | 'archived'
  | 'withdrawn';

export type FileType = 'material' | 'research' | 'theses' | 'abstract' | 'certificate_scan' | 'certificate';

export interface Field {
  id: number;
  name: string;
  code: string;
}

export interface MaterialType {
  code: string;
  name: string;
}

export interface Coauthor {
  id?: number;
  full_name: string;
  organization: string;
  work_position: string;
  student?: boolean;
}

export interface FormFile {
  id: number;
  name: string;
  type: FileType;
  size: number;
  checksum?: string;
}

export interface Form {
  external_review?: { stage: 'waiting' | 'po' | 'feu' | 'cispt' | 'approved' | 'returned' | 'sent' | 'result';
    note: string; recipient: string; reference: string; created_at: string; file_id?: number | null;
    submission_version: number }[];
  conclusion_proposal?: { text?: string; issue?: string } | null;
  all_authors_are_students?: boolean;
  id: number;
  author_id: number;
  status: FormStatus;
  status_label?: string;
  status_message?: string;
  available_actions?: string[];
  title?: string | null;
  editor?: string | null;
  print_sheets?: string | null;
  author_name?: string;
  author_organization?: string;
  invalidated_through?: number;
  contact?: string;
  student?: boolean;
  supervisor?: string;
  russian_title?: string;
  first_disclosure_date?: string | null;
  original_id?: number;
  changes?: string;
  version?: number;
  revision?: number;
  history?: FormEvent[];
  returns?: FormReturn[];
  review_documents?: ReturnedReviewDocument[];
  versions?: Submission[];
  certificates?: Certificate[];
  memo?: Memo;
  delivery?: string;
  office?: Office;
  type: string | null;
  language: string;
  direction: string | null;
  publication_place: string | null;
  publication_date: string | null;
  field_id: number | null;
  field_name: string | null;
  repeat_group?: {
    submission_version: number | null;
    chair_id: number | null;
    members: { id: number; name: string | null; chair: boolean }[];
    issue: string | null;
  } | null;
  previous_opinions?: (NonNullable<Form['opinions']>[number] & { submission_version: number | null })[];
  assigned_group?: { id: number; name: string; chair: boolean; completed: boolean }[];
  replacements?: NonNullable<Form['selection']>['candidates'];
  group_preview?: NonNullable<Form['selection']> & { route: 'А' | 'Б' };
  selection?: {
    minimum: number;
    quorum: number;
    candidates: { id: number; name: string; chair: boolean; substitute: boolean; load?: number; rank?: number; accepts_urgent?: boolean; reserve_only?: boolean }[];
  };
  active_fields?: Field[];
  event_id?: number;
  opinions?: { assignment_id?: number; version: number; recorded_at: string; documents?: { id: string; filename: string }[]; opinion: {
    author: string; reason: string; decision: string; missing: string; wording: Record<string,string>;
  } }[];
  edition?: import('./pages/EditionPanel').Edition | null;
  conclusion_drafts?: { version: number; content: string }[];
  coauthors: Coauthor[];
  files: FormFile[];
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  is_critical: boolean;
  conclusion?: Conclusion | null;
  conclusion_version?: number;
  conclusion_confirmed_by?: string;
  conclusion_confirmed_at?: string;
}

export interface FormEvent {
  action: string;
  created_at: string;
  actor_id?: number;
  comment?: string;
}

export interface Certificate {
  id?: number;
  version: number;
  created_at?: string;
  generation_ms: number;
  valid: boolean;
  signed_at?: string;
  signed_by?: string;
  scan?: Pick<FormFile, 'id' | 'name'>;
  pdf: number;
  docx: number;
}

export interface Memo {
  stage: 'waiting' | 'returned' | 'po' | 'feu' | 'cispt' | 'approved';
  reference?: string;
  comment?: string;
}

export interface Submission {
  version: number;
  submitted_at: string;
  data: FormDraft;
  files: FormFile[];
  certificate_version?: number;
}

export interface FormDraft {
  type: string;
  title: string;
  language: string;
  field: string;
  publication_place: string;
  publication_date: string;
  first_disclosure_date: string;
  print_sheets: string;
  editor: string;
  coauthors: Coauthor[];
  student: boolean;
  contact: string;
  supervisor: string;
  russian_title: string;
  author_organization: string;
  original_id?: number;
  changes: string;
}

export interface ReturnedReviewDocument {
  id: string;
  filename: string;
  expert: string | null;
}

export interface FormReturn {
  documents?: ReturnedReviewDocument[];
  legacy_reviews_without_pdf?: number;
  reason: string;
  created_at: string;
}

export type WizardData = FormDraft;

export interface Conclusion {
  id: number;
  version: number;
  content: string;
  status: 'draft' | 'submitted' | 'confirmed' | 'rejected';
  approvedCopy?: { pdf: number; docx: number; registration: string; result: string; signatures: string[] };
  confirmed_by?: string;
  confirmed_at?: string;
  created_at: string;
}
