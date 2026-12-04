import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import type { ContactChannel } from '../../scm/account-contract';
import { canOpenAdmin } from '../../scm/admin-contract';
import { AuthError } from '../../scm/auth-api';
import { authClient } from '../../scm/auth-config';
import type { Identity } from '../../scm/auth-contract';
import type { Profile as ProfileRecord } from '../../scm/projects-contract';
import { canOpenReports } from '../../scm/reports-contract';
import { useSession } from '../../scm/session';
import { useProtectedRead } from '../../scm/protected-read';
import { FormMessage, Phase, TextAction } from '../../ui/Access';
import { AccountActivityPanel, ContactEditor, LoginHistory } from '../../ui/AccountAccess';
import { AppearanceSwitch } from '../../ui/AppearanceSwitch';
import { WorkspaceHeading } from '../../ui/Brand';
import { Action, DetailRecord, Screen, useTypography } from '../../ui/Primitives';
import { StyleSheet, Text, View } from 'react-native';

export default function ProfileScreen() {
  const { state } = useSession();
  if (state.kind !== 'active') return null;
  return <Screen workspace keyboard>
    <WorkspaceHeading title="Profile" />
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
  const { signOut } = useSession();
  const { result, lastReady, reload } = useProtectedRead(readProfile);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [panel, setPanel] = useState<'profile' | 'history' | 'activity' | ContactChannel>('profile');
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
  if ((panel === 'email' || panel === 'phone') && access?.channels.includes(panel)) {
    return <ContactEditor channel={panel} revision={access.revision} close={() => { setUpdatedContact(null); reload(); close(); }} updated={(profile) => {
      setUpdatedContact(profile); reload(); setFeedback(panel === 'email' ? 'Work email updated.' : 'Phone number updated.'); close();
    }} />;
  }
  return <>
    <AppearanceSwitch />
    {canOpenReports(identity.capabilities) ? <Action label="Reports" testID="open-reports" secondary
      onPress={() => router.push('/reports')} /> : null}
    {canOpenAdmin(identity.capabilities) ? <Action label="Administration" testID="open-administration" secondary
      onPress={() => router.push('/administration')} /> : null}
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

const styles = StyleSheet.create({ content: { gap: 18, marginTop: 20 } });
