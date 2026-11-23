import { contactValue, type AccountActivity, type ContactChannel } from './account-contract.ts';
import type { ReportFact } from './reports-preview.ts';

// In-memory interactions for the labelled frontend preview only.
export function createAccountPreview() {
  const editChannels = ['email', 'phone'] as const;
  const day = 86_400_000;
  const today = Date.now();
  let sequence = 1;
  let challengeSequence = 0;
  let details = { email: 'aditi@example.com', phone: '+910000010071', location: 'Mumbai', site: 'Head office', department: 'Projects', subdepartment: 'Delivery' };
  const revision = () => String(sequence).padEnd(43, '_');
  const profile = () => ({ kind: 'profile', ...details, contactAccess: { revision: revision(), channels: editChannels } });
  const accounts: AccountActivity[] = [
    { id: 14, displayName: 'Dev Singh', username: 'dev-sample', role: 'Developer', status: 'inactive', lastSignInAt: today - day * 5, inactiveDays: 5, activationRevision: 'd'.repeat(43) },
    { id: 13, displayName: 'Noor Paul', username: 'noor-sample', role: 'Tester', status: 'inactive', lastSignInAt: today - day * 3, inactiveDays: 3, activationRevision: 'n'.repeat(43) },
    { id: 12, displayName: 'Rohan Mehta', username: 'rohan-sample', role: 'Sales Initiator', status: 'active', lastSignInAt: today - day, inactiveDays: 0, activationRevision: null },
  ];
  let pending: { challengeId: string; expiresAt: number; channel: ContactChannel; value: string; revision: string } | null = null;
  const receipts = new Map<string, { payload: string; result: object }>();

  const handle = (path: string | undefined, input: Record<string, unknown>, respond: (data: object | null, status?: number) => {
    ok: boolean; status: number; url: string; headers: Headers; json: () => Promise<object | null>;
  }) => {
    const reject = (reason: string, status: number) => respond({ kind: 'rejected', reason }, status);
    const { requestKey } = input;
    const key = typeof requestKey === 'string' ? `${path}:${requestKey}` : null;
    const payload = JSON.stringify(input);
    const stored = key ? receipts.get(key) : null;
    const conflict = path === 'account/activity/reactivate' ? 'activation-conflict' : 'contact-conflict';
    if (stored) return stored.payload === payload ? respond(stored.result) : reject(conflict, 409);
    const confirm = (result: object) => {
      if (key) receipts.set(key, { payload, result });
      return respond(result);
    };

    switch (path) {
      case 'profile': return respond(profile());
      case 'profile/contact/start': {
        const { channel, value } = input;
        if (!key || input.revision !== revision()) return reject('contact-conflict', 409);
        const normalized = (channel === 'email' || channel === 'phone') && typeof value === 'string' ? contactValue(channel, value) : null;
        if (!normalized || (channel !== 'email' && channel !== 'phone')) return reject('invalid-contact', 400);
        if (details[channel] === normalized) return reject('invalid-contact', 400);
        const challengeId = `preview_contact_${++challengeSequence}`.padEnd(32, '_');
        const expiresAt = Date.now() + 3 * 60_000;
        const maskedDestination = channel === 'email' ? `${normalized[0]}•••@${normalized.split('@')[1].slice(0, 85)}` : `•••• ${normalized.slice(-4)}`;
        pending = { challengeId, expiresAt, channel, value: normalized, revision: revision() };
        return confirm({ kind: 'contact-verification', challengeId, expiresAt, maskedDestination });
      }
      case 'profile/contact/verify': {
        if (!key || !pending || pending.challengeId !== input.challengeId || pending.expiresAt <= Date.now()) return reject('challenge-expired', 409);
        if (pending.revision !== revision()) return reject('contact-conflict', 409);
        if (input.code !== '246810') return reject('invalid-code', 400);
        details = { ...details, [pending.channel]: pending.value };
        pending = null;
        sequence += 1;
        return confirm({ kind: 'contact-updated', profile: profile() });
      }
      case 'profile/login-history':
      case 'account/activity/history': {
        const account = path === 'profile/login-history' ? null : accounts.find(({ id }) => id === input.accountId);
        if (account === undefined) return reject('account-not-found', 404);
        const at = account?.lastSignInAt ?? today;
        const items = [{ id: 2, at, source: 'mobile' }, { id: 1, at: at - day, source: 'web' }]
          .filter(({ id }) => input.before === undefined || id < Number(input.before));
        return respond({ kind: 'login-history', accountId: account?.id ?? null, items, next: null });
      }
      case 'account/activity/list':
        return respond({ kind: 'account-activity', filter: input.filter, items: accounts.filter(({ status, id }) =>
          (input.filter === 'all' || input.filter === status) && (input.before === undefined || id < Number(input.before))), next: null });
      case 'account/activity/reactivate': {
        if (!key || !Array.isArray(input.items) || !input.items.length) return reject('activation-conflict', 409);
        const selected = input.items.map((item) => accounts.find(({ id, status, activationRevision }) =>
          id === item?.id && status === 'inactive' && activationRevision !== null && activationRevision === item.revision));
        if (selected.some((account) => !account) || new Set(selected).size !== selected.length) return reject('activation-conflict', 409);
        const updated = selected.filter((account): account is AccountActivity => account !== undefined);
        for (const account of updated) Object.assign(account, { status: 'active', inactiveDays: 0, activationRevision: null });
        return confirm({ kind: 'accounts-reactivated', accountIds: updated.map(({ id }) => id).sort((a, b) => a - b) });
      }
      default: return null;
    }
  };
  function reportFacts(): ReportFact[] {
    return accounts.map(({ id, displayName, role, status, lastSignInAt }) => ({
      id, reference: 'ACCOUNT-' + id, title: displayName, at: lastSignInAt === null ? null : new Date(lastSignInAt).toISOString(),
      values: { status: status === 'active' ? 'Active' : 'Inactive', role, activity: lastSignInAt === null ? 'No sign-in recorded' : 'Sign-in recorded' },
    }));
  }
  return { handle, reportFacts };
}
