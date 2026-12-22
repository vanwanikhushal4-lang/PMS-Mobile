import { asRecord, firstStr } from '../common/parsers.ts';
import { AuthError } from '../errors.ts';
import { helpdeskAccess } from '../helpdesk/helpdesk-contract.ts';
import type { Profile } from '../projects/projects-contract.ts';
import type { Identity } from './auth.contract.ts';

const capabilityPattern = /^[a-z][a-z0-9_.:-]{0,95}$/;

export function isManagingDirector(role: string): boolean {
  return role.trim().toLowerCase() === 'md';
}

export function isAdminRole(role: string): boolean {
  return role.trim().toLowerCase() === 'admin';
}

export function canCreateUsers(role: string): boolean {
  return isAdminRole(role) || isManagingDirector(role);
}

function canCreateProjectByRole(role: string): boolean {
  const normalizedRole = role.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ['admin', 'md', 'head_projects', 'project_manager'].includes(normalizedRole);
}

export type PmsReportScope = 'company' | 'managed';

const managedReportTitles = new Set([
  'md', 'managing director', 'head projects', 'project manager', 'team lead', 'team leader', 'teamlead',
  'jr team lead', 'jr team leader', 'sr team lead', 'sr team leader',
]);

function normalizeReportTitle(title: string): string {
  return title.toLowerCase().replace(/[\s_.-]+/g, ' ').trim();
}

function isManagedReportTitle(title: string): boolean {
  return managedReportTitles.has(normalizeReportTitle(title));
}

export function pmsReportScope({ role, designation, capabilities }: Pick<Identity, 'role' | 'designation' | 'capabilities'>): PmsReportScope | null {
  if (isAdminRole(role) || ['md', 'managing director'].includes(normalizeReportTitle(role))) return 'company';
  if (capabilities.includes('pms.reports.read') || isManagedReportTitle(role) || isManagedReportTitle(designation)) return 'managed';
  return null;
}

export function mapMobileCapabilities(role: string, permissions: readonly string[]): string[] {
  const caps = new Set<string>(permissions.filter((entry) => capabilityPattern.test(entry)));
  const normalizedRole = role.trim().toLowerCase();
  const normalizedPerms = new Set(permissions.map((entry) => entry.trim().toLowerCase()));
  const hasPerm = (...names: string[]) => names.some((name) => normalizedPerms.has(name));

  // Map backend sidebar/module permissions and roles into native tab & action capabilities.
  const hasPms = normalizedPerms.size === 0 || hasPerm('home', 'pms', 'projects', 'tasks', 'dashboard', 'requirement_documents', 'kickoff');
  if (hasPms) {
    for (const cap of [
      'projects.read', 'projects.requirement-author', 'projects.understanding-author',
      'projects.kickoff-register', 'projects.kickoff-schedule',
      'tasks.assigned-by-me', 'tasks.create', 'tasks.create-standalone', 'tasks.dates.request-revision',
    ]) caps.add(cap);
  }
  if (canCreateProjectByRole(role) || hasPerm('projects.create')) caps.add('projects.create');
  if (normalizedRole === 'md' || normalizedRole === 'admin' || hasPerm('requirement_documents', 'md', 'admin')) {
    caps.add('projects.requirement-review');
    caps.add('projects.understanding-review');
  }
  if (normalizedRole === 'admin') {
    caps.add('pms.reports.read');
  }
  if (normalizedRole === 'admin' || normalizedRole === 'md') {
    caps.add('users.create');
  }
  if (normalizedRole === 'head_projects' || normalizedRole === 'head projects' || normalizedRole === 'project_head') {
    caps.add('projects.understanding-review');
  }
  if (normalizedRole === 'sales_initiator' || normalizedRole === 'sales initiator' || normalizedRole === 'sales') {
    caps.add('projects.requirements-submitted');
  }
  if (normalizedPerms.size === 0 || hasPerm('home', 'helpdesk', 'tickets', 'support', 'service')) {
    caps.add(helpdeskAccess.incidents);
    caps.add(helpdeskAccess.create);
    if (normalizedRole !== 'requester' && normalizedRole !== 'client' && normalizedRole !== 'customer') {
      caps.add(helpdeskAccess.staff);
    }
  }
  return [...caps];
}

export function decodeMobileIdentity(item: Record<string, unknown>): Identity {
  const source = asRecord(item.user) ?? asRecord(item.identity) ?? item;
  const rawPerms = Array.isArray(source.permissions) ? source.permissions
    : Array.isArray(source.capabilities) ? source.capabilities
      : Array.isArray(item.permissions) ? item.permissions : [];
  const permissions = rawPerms.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0);
  const explicitCapabilities = [source.capabilities, item.capabilities]
    .flatMap((entries) => Array.isArray(entries) ? entries : [])
    .filter((entry): entry is string => typeof entry === 'string' && capabilityPattern.test(entry));
  const username = firstStr(source, ['username', 'userId', 'loginId'], firstStr(item, ['username']));
  const displayName = firstStr(source, ['fullname', 'fullName', 'displayName', 'name'], username);
  const companyCode = firstStr(source, ['companyCode', 'company_code'], firstStr(item, ['companyCode']));
  const companyName = firstStr(source, ['company', 'companyName', 'company_name'], companyCode || 'SCM');
  const role = firstStr(source, ['role', 'userRole'], 'User');
  const designation = firstStr(source, ['designation', 'title'], '');
  if (!username || !companyCode) throw new AuthError('bad-response');
  const capabilities = new Set([...mapMobileCapabilities(role, permissions), ...explicitCapabilities]);
  if (capabilities.has('projects.team.read')) capabilities.add('projects.read');
  if (capabilities.has('projects.staffing.manage') && isManagingDirector(role)) capabilities.add('projects.create');
  return {
    username,
    displayName: displayName || username,
    companyCode,
    companyName,
    role,
    designation,
    capabilities: [...capabilities],
  };
}

export function decodeMobileProfile(item: Record<string, unknown>): Profile {
  const source = asRecord(item.user) ?? asRecord(item.profile) ?? item;
  const branch = firstStr(source, ['branch', 'branchName']);
  return {
    email: firstStr(source, ['email', 'emailId', 'workEmail']),
    phone: firstStr(source, ['phone', 'mobile', 'mobileNo', 'contactNo']),
    location: firstStr(source, ['location']),
    site: firstStr(source, ['site']),
    department: firstStr(source, ['department', 'dept']),
    subdepartment: firstStr(source, ['subdepartment', 'subDepartment', 'subDept']),
    ...(branch ? { branch } : {}),
  };
}
