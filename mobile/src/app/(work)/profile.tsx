import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import type { ContactChannel } from '../../domain/future/account-contract';
import { canOpenAdmin } from '../../domain/future/admin-contract';
import { AuthError } from '../../domain/errors';
import { apiClient as authClient } from '../../services/api/client';
import { apiConfig as authConfig } from '../../config/env';
import type { Identity } from '../../domain/auth/auth.contract';
import { canCreateUsers } from '../../domain/auth/capabilities';
import { canOpenHelpdesk } from '../../domain/helpdesk/helpdesk-contract';
import type { Profile as ProfileRecord } from '../../domain/projects/projects-contract';
import { canOpenReports } from '../../domain/future/reports-contract';
import { useSession } from '../../state/session';
import { useProtectedRead } from '../../state/useProtectedRead';
import { hasServiceTab } from '../../domain/helpdesk/workspace-contract';
import { Field, FormMessage, Phase, TextAction } from '../../components/reusable/Access';
import { AccountActivityPanel, ContactEditor, LoginHistory } from '../../components/features/account/AccountAccess';
import { AppearanceSwitch } from '../../components/reusable/AppearanceSwitch';
import { WorkspaceHeading } from '../../components/reusable/Brand';
import { Action, DetailRecord, Screen, useTypography } from '../../components/reusable/Primitives';
import { StyleSheet, Text, View } from 'react-native';

export default function ProfileScreen() {
  const { state } = useSession();
  if (state.kind !== 'active') return null;
  return <Screen workspace keyboard header={<WorkspaceHeading title="Profile" />}>
    <View style={styles.content}>
      <Profile key={state.grant.sessionToken} identity={state.session.identity} />
    </View>
  </Screen>;
}

const readProfile: NonNullable<typeof authClient>['profile'] = (grant, signal) => {
  if (!authClient) return Promise.reject(new AuthError('unavailable'));
  return authClient.profile(grant, signal);
};

function Profile({ identity }: { identity: Identity }) {
  const type = useTypography();
  const { state, expire, signOut } = useSession();
  const { result, lastReady, reload } = useProtectedRead(readProfile);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [panel, setPanel] = useState<'profile' | 'history' | 'activity' | 'password' | ContactChannel>('profile');
  const [updatedContact, setUpdatedContact] = useState<ProfileRecord | null>(null);
  const [feedback, setFeedback] = useState('');
  const close = () => setPanel('profile');
  useFocusEffect(useCallback(() => () => {
    setPanel('profile'); setUpdatedContact(null); setFeedback('');
  }, []));
  async function exit() {
    if (busy) return;
    setMessage('');
    setBusy(true);
    try { await signOut(); }
    catch { setMessage('Couldn’t confirm sign-out. Check your connection and try again.'); setBusy(false); }
  }

  const details: [string, string][] = [
    ['Full name', identity.displayName],
    ['Username', identity.username],
    ['Company', identity.companyName],
    ['Role', identity.role],
  ];
  if (identity.designation) details.push(['Designation', identity.designation]);
  const denied = result.kind === 'error' && (result.code === 'forbidden' || result.code === 'not-found');
  const contact = result.kind === 'ready' ? result.data : denied ? null : updatedContact ?? lastReady;
  const access = contact?.contactAccess;
  const canSeeHistory = identity.capabilities.includes('account.history.self');
  const canSeeActivity = identity.capabilities.includes('account.activity.read');
  if (panel === 'history' && canSeeHistory) return <LoginHistory close={close} />;
  if (panel === 'activity' && canSeeActivity) return <AccountActivityPanel close={close}
    canReactivate={identity.capabilities.includes('account.reactivate')} />;
  if (panel === 'password' && authConfig?.mobileApiUrl && state.kind === 'active') {
    return <PasswordEditor grant={state.grant} expire={expire} close={close} onSaved={() => {
      setFeedback('Password updated.');
      close();
    }} />;
  }
  if ((panel === 'email' || panel === 'phone') && access?.channels.includes(panel)) {
    return <ContactEditor channel={panel} revision={access.revision} close={() => { setUpdatedContact(null); reload(); close(); }} updated={(profile) => {
      setUpdatedContact(profile); reload(); setFeedback(panel === 'email' ? 'Work email updated.' : 'Phone number updated.'); close();
    }} />;
  }
  return <>
    <AppearanceSwitch />
    {authConfig?.mobileApiUrl && canOpenHelpdesk(identity.capabilities) && !hasServiceTab(identity.role)
      ? <Action label="Helpdesk" testID="open-helpdesk" secondary onPress={() => router.push('/helpdesk')} /> : null}
    {canOpenReports(identity.capabilities) ? <Action label="Reports" testID="open-reports" secondary
      onPress={() => router.push('/reports')} /> : null}
    {canOpenAdmin(identity.capabilities) ? <Action label="Administration" testID="open-administration" secondary
      onPress={() => router.push('/administration')} /> : null}
    {(canCreateUsers(identity.role) || identity.capabilities.includes('users.create'))
      ? <Action label="Create user account" testID="open-create-user" secondary onPress={() => router.push('/create-user')} /> : null}
    <DetailRecord rows={details} />
    {contact ? <Phase>
      <Text accessibilityRole="header" style={type.body}>Work and contact</Text>
      <DetailRecord rows={[
        ...(contact.branch ? [['Branch', contact.branch]] as const : []),
        ['Location', contact.location], ['Site', contact.site], ['Department', contact.department],
        ['Subdepartment', contact.subdepartment], ['Work email', contact.email], ['Phone', contact.phone],
      ]} />
      {feedback ? <Text accessibilityLiveRegion="polite" style={type.body}>{feedback}</Text> : null}
      {access?.channels.includes('email') ? <TextAction label="Change work email" testID="profile-change-email" onPress={() => { setFeedback(''); setPanel('email'); }} /> : null}
      {access?.channels.includes('phone') ? <TextAction label="Change phone number" testID="profile-change-phone" onPress={() => { setFeedback(''); setPanel('phone'); }} /> : null}
    </Phase> : null}
    {authConfig?.mobileApiUrl ? <Action label="Change password" testID="profile-change-password" secondary
      onPress={() => { setFeedback(''); setPanel('password'); }} /> : null}
    {result.kind === 'loading' && !contact ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading work and contact details…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message="Couldn’t load your work and contact details." />
      <TextAction label="Try again" onPress={reload} />
    </> : null}
    {canSeeHistory ? <Action label="My login history" testID="profile-login-history" secondary onPress={() => setPanel('history')} /> : null}
    {canSeeActivity ? <Action label="Account activity" testID="profile-account-activity" secondary onPress={() => setPanel('activity')} /> : null}
    {message ? <FormMessage message={message} /> : null}
    <Action label={busy ? 'Signing out…' : 'Sign out'} icon="exit" secondary testID="workspace-sign-out" busy={busy} onPress={() => void exit()} />
  </>;
}

function PasswordEditor({ grant, expire, close, onSaved }: {
  grant: { sessionToken: string; expiresAt: number }; expire: (token: string) => void; close: () => void; onSaved: () => void;
}) {
  const type = useTypography();
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const flight = useRef<AbortController | null>(null);
  useFocusEffect(useCallback(() => () => { flight.current?.abort(); flight.current = null; }, []));

  async function save() {
    if (!authClient || busy || flight.current) return;
    if (!oldPassword || newPassword.length < 6 || newPassword !== confirmPassword) {
      setError(!oldPassword ? 'Enter your current password.' : newPassword.length < 6
        ? 'Enter a new password of at least 6 characters.' : 'New passwords must match.');
      return;
    }
    const request = new AbortController();
    flight.current = request;
    setBusy(true);
    setError('');
    try {
      await authClient.changePassword(grant, { oldPassword, newPassword, confirmPassword }, request.signal);
      if (!request.signal.aborted) onSaved();
    } catch (failure) {
      if (request.signal.aborted) return;
      const code = failure instanceof AuthError ? failure.code : undefined;
      if (code === 'expired') expire(grant.sessionToken);
      else if (code === 'invalid-contact') setError('Current password is incorrect.');
      else setError('Couldn’t update your password. Check the requirements and try again.');
    } finally {
      if (flight.current === request) { flight.current = null; setBusy(false); }
    }
  }

  return <Phase>
    <TextAction icon="close" label="Cancel" disabled={busy} onPress={close} />
    <Text accessibilityRole="header" style={type.body}>Change password</Text>
    <Field label="Current password" value={oldPassword} onChangeText={setOldPassword} secret editable={!busy} testID="profile-old-password" />
    <Field label="New password" value={newPassword} onChangeText={setNewPassword} secret editable={!busy} testID="profile-new-password" />
    <Field label="Confirm password" value={confirmPassword} onChangeText={setConfirmPassword} secret editable={!busy} testID="profile-confirm-password" />
    {error ? <FormMessage message={error} /> : null}
    <Action label={busy ? 'Updating…' : 'Update password'} busy={busy} onPress={() => void save()} testID="profile-password-submit" />
  </Phase>;
}

const styles = StyleSheet.create({ content: { gap: 18, marginTop: 20 } });
