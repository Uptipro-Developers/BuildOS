import { apiFetch } from './client';

export interface CompanyDirectoryEntry {
  id: string;
  companyCode: string;
  name: string;
  email?: string | null;
  phone?: string | null;
}

export function getMyCompany() {
  return apiFetch<{ companyRole: string; company: CompanyDirectoryEntry | null }>('/companies/me');
}

export function listCompanyDirectory() {
  return apiFetch<CompanyDirectoryEntry[]>('/companies/directory');
}

