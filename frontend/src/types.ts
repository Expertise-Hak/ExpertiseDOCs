export type Role = 'author' | 'IECC_secretary' | 'expert' | 'admin';

export interface User {
  id: number;
  full_name?: string;
  email: string;
  role: Role;
}

export interface LoginResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
}

export type FormStatus =
  | 'draft'
  | 'submitted'
  | 'accepted'
  | 'under_review'
  | 'awaiting_approvement'
  | 'approved'
  | 'rejected'
  | 'archived'
  | 'withdrawn';

export type FileType = 'material' | 'research' | 'theses';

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
}

export interface FormFile {
  id: number;
  name: string;
  type: FileType;
  size: number;
  checksum: string;
}

export interface Form {
  id: number;
  author_id: number;
  status: FormStatus;
  type: string | null;
  language: string;
  direction: string | null;
  publication_place: string | null;
  publication_date: string | null;
  field_id: number | null;
  field_name: string | null;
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

export interface FormDraft {
  type?: string | null;
  coauthors?: Coauthor[];
  publication_place?: string | null;
  publication_date?: string | null;
  language?: string;
  direction?: string | null;
  field?: string | null;
  file_ids?: number[];
}

export interface FormReturn {
  reason: string;
  created_at: string;
}

export interface WizardData {
  type: string;
  coauthors: Coauthor[];
  editor: string;
  publication_place: string;
  publication_date: string;
  language: string;
  field: string;
  direction: string;
  title: string;
  printed_sheets: string;
  files: Array<{ id: number; name: string; type: FileType; size: number }>;
  author_certificate_uploaded: boolean;
  abstract_uploaded: boolean;
}

export interface Conclusion {
  id: number;
  version: number;
  content: string;
  status: 'draft' | 'submitted' | 'confirmed' | 'rejected';
  confirmed_by?: string;
  confirmed_at?: string;
  created_at: string;
}