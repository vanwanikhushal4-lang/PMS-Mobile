import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { contactValue, type AccountActivity, type AccountFilter, type ActivationTarget, type ContactChallenge, type ContactChannel } from '../../../domain/future/account-contract';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import type { Profile } from '../../../domain/projects/projects-contract';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import { AccessRail, Field, FormMessage, Phase, TextAction } from '../../reusable/Access';
import { Action, DetailRecord, useTypography } from '../../reusable/Primitives';

function accountMessage(error?: AuthError['code']) {
  switch (error) {
    case 'invalid-contact': return 'Check the new contact details and try again.';
    case 'contact-conflict': return 'Your contact details changed. Go back and open the form again.';
    case 'invalid-code': return 'That code didn’t match. Check the code and try again.';
    case 'challenge-expired': return 'This code expired. Request a new code.';
    case 'rate-limited': return 'Too many attempts. Wait before trying again.';
    case 'activation-conflict': return 'An account changed. Refresh the list and select the accounts again.';
    case 'forbidden': return 'You no longer have access to this action.';
    case 'not-found': return 'This account is unavailable.';
    case 'unavailable': return 'The account service is unavailable right now.';
    default: return 'Couldn’t confirm the request. Check your connection and try again.';
  }
}

function useAccountAction() {
  const { state, expire } = useSession();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const flight = useRef<AbortController | null>(null);
  useFocusEffect(useCallback(() => () => {
    flight.current?.abort();
    flight.current = null;
    setBusy(false);
  }, []));

  async function run(operation: (client: NonNullable<typeof authClient>, grant: Grant, signal: AbortSignal) => Promise<void>) {
    if (flight.current || !authClient || state.kind !== 'active') return;
    const request = new AbortController();
    flight.current = request;
    setBusy(true);
    setMessage('');
    try { await operation(authClient, state.grant, request.signal); }
    catch (error) {
      if (request.signal.aborted) return;
      const code = error instanceof AuthError ? error.code : undefined;
      if (code === 'expired') expire(state.grant.sessionToken);
      else setMessage(accountMessage(code));
    } finally {
      if (flight.current === request) { flight.current = null; setBusy(false); }
    }
  }
  return { busy, message, setMessage, run };
}

export function ContactEditor({ channel, revision, close, updated }: {
  channel: ContactChannel; revision: string; close: () => void; updated: (profile: Profile) => void;
}) {
  const type = useTypography();
  const { run, busy, message, setMessage } = useAccountAction();
  const [value, setValue] = useState('');
  const [code, setCode] = useState('');
  const [formKey, setFormKey] = useState(submissionKey);
  const [proofKey, setProofKey] = useState(submissionKey);
  const [challenge, setChallenge] = useState<ContactChallenge | null>(null);
  const [expired, setExpired] = useState(false);
  const email = channel === 'email';

  useEffect(() => {
    if (!challenge) return;
    const timer = setTimeout(() => { setExpired(true); setCode(''); }, Math.max(0, challenge.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [challenge]);

  function submit() {
    const contact = contactValue(channel, value);
    if (!contact) { setMessage(email ? 'Enter a valid email address.' : 'Enter a phone number with its country code.'); return; }
    if (challenge && !/^\d{6}$/.test(code)) { setMessage('Enter the six-digit code.'); return; }
    Keyboard.dismiss();
    void run(async (client, grant, signal) => {
      if (!challenge) {
        const pending = await client.startContactChange(grant, { channel, value: contact, revision, requestKey: formKey }, signal);
        if (!signal.aborted) setChallenge(pending);
      } else {
        const profile = await client.verifyContactChange(grant, { challengeId: challenge.challengeId, code, requestKey: proofKey }, signal);
        if (!signal.aborted) updated(profile);
      }
    });
  }

  function startAgain() {
    setChallenge(null); setExpired(false); setFormKey(submissionKey()); setProofKey(submissionKey()); setCode(''); setMessage('');
  }

  return <>
    <TextAction icon="close" label="Cancel" disabled={busy} onPress={close} />
    <AccessRail labels={['New contact', 'Verification']} index={challenge ? 1 : 0} />
    <Phase key={challenge ? 'verify' : 'entry'} shift={10}>
      <Text accessibilityRole="header" style={type.body}>{email ? 'Change work email' : 'Change phone number'}</Text>
      {challenge ? <>
        <Text style={type.body}>Enter the code sent to {challenge.maskedDestination}.</Text>
        {false ? <Text style={type.caption}>Sample verification code 246810</Text> : null}
        {!expired ? <Field label="Six-digit code" value={code} testID="profile-contact-code" editable={!busy} autoComplete="one-time-code"
          keyboardType="number-pad" maxLength={6} onChangeText={(text) => { setCode(text.replace(/\D/g, '')); setProofKey(submissionKey()); }} onSubmitEditing={submit} />
          : <FormMessage message="This code expired. Request a new code." />}
      </> : <Field label={email ? 'New work email' : 'New phone with country code'} value={value} testID="profile-contact-value" editable={!busy}
        keyboardType={email ? 'email-address' : 'phone-pad'} maxLength={email ? 254 : 30}
        onChangeText={(text) => { setValue(text); setFormKey(submissionKey()); }} onSubmitEditing={submit} />}
      {message ? <FormMessage message={message} /> : null}
      {!expired ? <Action label={busy ? 'Please wait…' : challenge ? 'Verify and save' : 'Send verification code'} testID="profile-contact-submit" busy={busy} onPress={submit} /> : null}
      {challenge ? <TextAction label="Request a new code" disabled={busy} onPress={startAgain} /> : null}
    </Phase>
  </>;
}

function usePages() {
  const [cursors, setCursors] = useState<number[]>([]);
  return { before: cursors.at(-1), older: (cursor: number) => setCursors((current) => current.at(-1) === cursor ? current : [...current, cursor]),
    newer: () => setCursors((current) => current.slice(0, -1)), reset: () => setCursors([]) };
}

function Pages({ next, pages }: { next: number | null; pages: ReturnType<typeof usePages> }) {
  return <View style={styles.actions}>
    {pages.before !== undefined ? <TextAction label="Newer" onPress={pages.newer} /> : null}
    {next !== null ? <TextAction label="Older" onPress={() => pages.older(next)} /> : null}
  </View>;
}

function displayTime(time: number | null) {
  return time === null ? 'No sign-in recorded' : new Date(time).toLocaleString();
}

export function LoginHistory({ account, close }: { account?: AccountActivity; close: () => void }) {
  const type = useTypography();
  const pages = usePages();
  const { id } = account ?? {};
  const { before } = pages;
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    return authClient.loginHistory(grant, id, before, signal);
  }, [id, before]);
  const { result, reload } = useProtectedRead(read);
  return <Phase>
    <TextAction icon="back" label={account ? 'Back to account activity' : 'Back to profile'} onPress={close} />
    <Text accessibilityRole="header" style={type.body}>{account ? `${account.displayName}’s login history` : 'My login history'}</Text>
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading sign-ins…</Text> : null}
    {result.kind === 'error' ? <><FormMessage message={accountMessage(result.code)} /><TextAction label="Try again" onPress={reload} /></> : null}
    {result.kind === 'ready' ? <>
      {result.data.items.length ? <DetailRecord rows={result.data.items.map((item) => [
        item.source === 'mobile' ? 'PMS Mobile' : item.source === 'web' ? 'SCM Web' : 'Sign-in', displayTime(item.at), item.id,
      ] as const)} /> : <Text style={type.caption}>No sign-ins recorded.</Text>}
      <Pages next={result.data.next} pages={pages} />
    </> : null}
  </Phase>;
}

const filters: Record<AccountFilter, string> = { inactive: 'Inactive', active: 'Active', all: 'All accounts' };
const accountStatuses = { active: 'Active', inactive: 'Inactive', disabled: 'Access disabled' };

export function AccountActivityPanel({ canReactivate, close }: { canReactivate: boolean; close: () => void }) {
  const type = useTypography();
  const [filter, setFilter] = useState<AccountFilter>('inactive');
  const [history, setHistory] = useState<AccountActivity | null>(null);
  const [selected, setSelected] = useState<ActivationTarget[]>([]);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const pages = usePages();
  const { before } = pages;
  const { run, busy, message, setMessage } = useAccountAction();
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    return authClient.accountActivity(grant, filter, before, signal);
  }, [filter, before]);
  const { result, reload } = useProtectedRead(read);
  const rows = result.kind === 'ready' ? result.data.items : [];
  const eligible = canReactivate ? selected.filter((item) => rows.some((row) => row.id === item.id && row.activationRevision === item.revision)) : [];

  function clearSelection() { setSelected([]); setConfirmation(null); setFeedback(''); setMessage(''); }

  function reactivate() {
    if (!confirmation || !eligible.length || eligible.length !== selected.length) return;
    void run(async (client, grant, signal) => {
      await client.reactivateAccounts(grant, eligible, confirmation, signal);
      if (signal.aborted) return;
      clearSelection();
      setFeedback(eligible.length === 1 ? 'Account reactivated.' : `${eligible.length} accounts reactivated.`);
      reload();
    });
  }

  if (history) return <LoginHistory account={history} close={() => setHistory(null)} />;
  return <Phase>
    <TextAction icon="back" label="Back to profile" onPress={close} disabled={busy} />
    <Text accessibilityRole="header" style={type.body}>Account activity</Text>
    <View style={styles.actions}>
      {(Object.keys(filters) as AccountFilter[]).map((option) => <TextAction key={option} label={filters[option]} disabled={busy || filter === option}
        accessibilityLabel={`${filters[option]}${filter === option ? ', selected' : ''}`} onPress={() => { setFilter(option); pages.reset(); clearSelection(); }} />)}
    </View>
    {feedback ? <Text accessibilityLiveRegion="polite" style={type.body}>{feedback}</Text> : null}
    {message ? <FormMessage message={message} /> : null}
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading accounts…</Text> : null}
    {result.kind === 'error' ? <><FormMessage message={accountMessage(result.code)} /><TextAction label="Try again" onPress={reload} /></> : null}
    {confirmation ? <Phase shift={10}>
      {eligible.length === selected.length && eligible.length > 0 ? <>
        <Text style={type.body}>{eligible.length === 1 ? 'Reactivate the selected account?' : `Reactivate ${eligible.length} selected accounts?`}</Text>
        <DetailRecord rows={rows.filter(({ id }) => eligible.some((item) => item.id === id))
          .map(({ id, displayName, username }) => [displayName, username, id] as const)} />
        <Action label={busy ? 'Reactivating…' : 'Confirm reactivation'} testID="account-confirm-reactivation" busy={busy} onPress={reactivate} />
      </> : <FormMessage message="The selected accounts changed. Refresh the list to continue." />}
      <View style={styles.actions}>
        <TextAction label="Cancel" disabled={busy} onPress={() => { setConfirmation(null); setMessage(''); }} />
        <TextAction label="Refresh accounts" disabled={busy} onPress={() => { clearSelection(); reload(); }} />
      </View>
    </Phase> : null}
    {!confirmation && eligible.length ? <Action label={`Reactivate selected (${eligible.length})`} onPress={() => setConfirmation(submissionKey())} /> : null}
    {result.kind === 'ready' && !rows.length ? <Text style={type.caption}>No accounts match this filter.</Text> : null}
    {!confirmation && rows.map((row) => {
      const isSelected = eligible.some(({ id }) => id === row.id);
      return <View key={row.id} style={styles.account}>
        <DetailRecord rows={[
          [row.username, row.displayName], ['Role', row.role], ['Status', accountStatuses[row.status]], ['Last sign-in', displayTime(row.lastSignInAt)],
          ...(row.inactiveDays === null ? [] : [['Days inactive', String(row.inactiveDays)] as const]),
        ]} />
        <View style={styles.actions}>
          {canReactivate && row.activationRevision ? <TextAction label={isSelected ? 'Deselect' : 'Select to reactivate'}
            accessibilityLabel={`${isSelected ? 'Deselect' : 'Select to reactivate'} ${row.displayName}`} onPress={() => {
              const revision = row.activationRevision;
              if (revision) setSelected((current) => isSelected ? current.filter(({ id }) => id !== row.id) : [...current, { id: row.id, revision }]);
            }} /> : null}
          <TextAction label="Login history" accessibilityLabel={`Login history for ${row.displayName}`} onPress={() => setHistory(row)} />
        </View>
      </View>;
    })}
    {!confirmation && result.kind === 'ready' ? <Pages next={result.data.next} pages={{ ...pages,
      older: (cursor) => { clearSelection(); pages.older(cursor); }, newer: () => { clearSelection(); pages.newer(); },
    }} /> : null}
  </Phase>;
}

const styles = StyleSheet.create({ actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 }, account: { gap: 4 } });
