export type ContactChannel = 'email' | 'phone';
export type ContactAccess = { revision: string; channels: ContactChannel[] };
export type ContactChallenge = { challengeId: string; expiresAt: number; maskedDestination: string };
export type AccountFilter = 'inactive' | 'active' | 'all';
export type AccountActivity = {
  id: number; displayName: string; username: string; role: string;
  status: 'active' | 'inactive' | 'disabled'; lastSignInAt: number | null; inactiveDays: number | null;
  activationRevision: string | null;
};
export type ActivationTarget = { id: number; revision: string };
export type LoginEvent = { id: number; at: number; source: 'mobile' | 'web' | 'unspecified' };

const revisionPattern = /^[A-Za-z0-9_-]{43}$/;
const opaquePattern = /^[A-Za-z0-9_-]{22,256}$/;

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function id(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
}

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
}

function label(value: unknown, max = 128): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

export function decodeContactAccess(value: unknown): ContactAccess | null {
  const fields = object(value);
  if (!fields || typeof fields.revision !== 'string' || !revisionPattern.test(fields.revision)) return null;
  const { channels } = fields;
  if (!Array.isArray(channels) || channels.length > 2 || new Set(channels).size !== channels.length
      || !channels.every((channel): channel is ContactChannel => channel === 'email' || channel === 'phone')) return null;
  return { revision: fields.revision, channels };
}

export function decodeContactChallenge(value: unknown, now = Date.now()): ContactChallenge | null {
  const row = object(value);
  if (row?.kind !== 'contact-verification' || typeof row.challengeId !== 'string' || !opaquePattern.test(row.challengeId)
      || !timestamp(row.expiresAt) || row.expiresAt <= now || row.expiresAt - now > 15 * 60_000
      || !label(row.maskedDestination, 100)) return null;
  return { challengeId: row.challengeId, expiresAt: row.expiresAt, maskedDestination: row.maskedDestination };
}

export function contactValue(channel: ContactChannel, value: string) {
  const cleaned = value.trim();
  if (channel === 'email') return cleaned.length <= 254 && /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(cleaned) ? cleaned : null;
  const number = cleaned.replace(/[\s()-]/g, '');
  return /^\+[1-9]\d{6,14}$/.test(number) ? number : null;
}

function account(value: unknown): AccountActivity | null {
  const row = object(value);
  if (!row) return null;
  const { id: number, displayName, username, role, status, lastSignInAt, inactiveDays, activationRevision } = row;
  if (!id(number) || !label(displayName) || !label(username) || !label(role, 96)
      || (status !== 'active' && status !== 'inactive' && status !== 'disabled')
      || (lastSignInAt !== null && !timestamp(lastSignInAt))
      || (inactiveDays !== null && (typeof inactiveDays !== 'number' || !Number.isSafeInteger(inactiveDays) || inactiveDays < 0))
      || (activationRevision !== null && (status !== 'inactive' || typeof activationRevision !== 'string' || !revisionPattern.test(activationRevision)))) return null;
  return { id: number, displayName, username, role, status, lastSignInAt, inactiveDays, activationRevision };
}

function event(value: unknown): LoginEvent | null {
  const row = object(value);
  if (!row || !id(row.id) || !timestamp(row.at)) return null;
  const { source } = row;
  if (source !== 'mobile' && source !== 'web' && source !== 'unspecified') return null;
  return { id: row.id, at: row.at, source };
}

function page<T extends { id: number }>(body: Record<string, unknown>, before: number | undefined, decode: (row: unknown) => T | null) {
  if (!Array.isArray(body.items) || body.items.length > 30) return null;
  const items: T[] = [];
  let upper = before ?? 2_147_483_648;
  for (const raw of body.items) {
    const row = decode(raw);
    if (!row || row.id >= upper) return null;
    items.push(row);
    upper = row.id;
  }
  const next = body.next;
  if (next !== null && (!id(next) || items.length !== 30 || next !== upper)) return null;
  return { items, next };
}

export function decodeAccountActivity(value: unknown, filter: AccountFilter, before?: number) {
  const body = object(value);
  if (body?.kind !== 'account-activity' || body.filter !== filter) return null;
  const result = page(body, before, account);
  return result && (filter === 'all' || result.items.every(({ status }) => status === filter)) ? result : null;
}

export function decodeLoginHistory(value: unknown, accountId?: number, before?: number) {
  const body = object(value);
  return body?.kind === 'login-history' && body.accountId === (accountId ?? null) ? page(body, before, event) : null;
}
