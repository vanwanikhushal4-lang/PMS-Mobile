import { asRecord, firstStr, posInt } from '../common/parsers.ts';

export const USER_ROLE_PRESETS = [
  'Developer',
  'Tester',
  'Team Lead',
  'Project Manager',
  'Reporting Manager',
  'Support',
  'Admin',
  'MD',
] as const;

export const SIDEBAR_SCOPE_OPTIONS = [
  'Home',
  'PMS',
  'Helpdesk',
  'Reports',
  'Service',
] as const;

export type CreateUserDraft = {
  username: string;
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  confirmPassword: string;
  role: string;
  company: string;
  department?: string;
  designation?: string;
  sidebarScopes?: string[];
};

export type CreatedUser = {
  id: number | null;
  username: string;
  fullname: string;
  email: string;
  role: string;
  company: string;
  department: string;
  designation: string;
  sidebarScopes: string[];
};

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const usernamePattern = /^[A-Za-z0-9._-]{3,100}$/;

export function validateCreateUserDraft(draft: CreateUserDraft, adminEndpoint: boolean): string {
  if (!draft.firstName.trim()) return 'Enter a first name.';
  if (!draft.lastName.trim()) return 'Enter a last name.';
  const username = draft.username.trim();
  if (!usernamePattern.test(username)) {
    return 'Enter a username (3–100 letters, numbers, dots, hyphens, or underscores).';
  }
  if (!emailPattern.test(draft.email.trim())) return 'Enter a valid email address.';
  if (!draft.role.trim()) return 'Choose or enter a role.';
  if (!draft.company.trim()) return 'Enter a company name.';
  if (adminEndpoint) {
    if (!draft.department?.trim()) return 'Enter a department.';
    if (!draft.designation?.trim()) return 'Enter a designation.';
    if (!draft.sidebarScopes?.some((scope) => scope.trim().length > 0)) {
      return 'Select at least one sidebar scope.';
    }
  }
  if (draft.password.length < 6) return 'Password must be at least 6 characters.';
  if (draft.password !== draft.confirmPassword) return 'Passwords must match.';
  return '';
}

export function buildAdminUserPayload(draft: CreateUserDraft) {
  return {
    username: draft.username.trim(),
    roleType: draft.role.trim(),
    password: draft.password,
    confirmPassword: draft.confirmPassword,
    firstName: draft.firstName.trim(),
    lastName: draft.lastName.trim(),
    email: draft.email.trim(),
    company: draft.company.trim(),
    department: (draft.department ?? '').trim(),
    designation: (draft.designation ?? '').trim(),
    sidebarScopes: (draft.sidebarScopes ?? []).map((scope) => scope.trim()).filter(Boolean),
  };
}

export function buildDirectoryUserPayload(draft: CreateUserDraft) {
  return {
    password: draft.password,
    company: draft.company.trim(),
    lastName: draft.lastName.trim(),
    username: draft.username.trim(),
    email: draft.email.trim(),
    role: draft.role.trim(),
    firstName: draft.firstName.trim(),
  };
}

export function decodeCreatedUser(raw: unknown, fallback: CreateUserDraft): CreatedUser | null {
  const outer = asRecord(raw);
  if (!outer || outer.success === false || outer.status === 'error') return null;
  const inner = asRecord(outer.data) ?? outer;
  const row = asRecord(inner.user) ?? inner;
  const rawScopes = row.sidebarScopes;
  const sidebarScopes = Array.isArray(rawScopes)
    ? rawScopes.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0).map((entry) => entry.trim())
    : (fallback.sidebarScopes ?? []);
  const first = fallback.firstName.trim();
  const last = fallback.lastName.trim();
  return {
    id: posInt(row.id) ?? posInt(row.loginId),
    username: firstStr(row, ['username'], fallback.username.trim()),
    fullname: firstStr(row, ['fullname', 'fullName', 'displayName', 'name'], `${first} ${last}`.trim()),
    email: firstStr(row, ['email'], fallback.email.trim()),
    role: firstStr(row, ['roleType', 'role'], fallback.role.trim()),
    company: firstStr(row, ['company', 'companyName'], fallback.company.trim()),
    department: firstStr(row, ['department'], (fallback.department ?? '').trim()),
    designation: firstStr(row, ['designation'], (fallback.designation ?? '').trim()),
    sidebarScopes,
  };
}
