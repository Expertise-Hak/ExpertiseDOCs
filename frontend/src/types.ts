export type Role = 'AUTHOR' | 'SECRETARY' | 'EXPERT' | 'ADMIN';

export interface User {
  id: string;
  fullName: string;
  role: Role;
}

export interface LoginResponse {
  token: string;
  user: User;
}