import { router } from 'expo-router';
import { useState } from 'react';
import { I18nManager, StyleSheet, Text, View } from 'react-native';
import { AuthError } from '../../scm/auth-api';
import { authClient, authConfig, frontendPreview } from '../../scm/auth-config';
import { deskReference, deskSectionCapabilities, deskSectionLabels, helpdeskAccess, type DeskSection } from '../../scm/helpdesk-contract';
import { canOpenServices } from '../../scm/service-contract';
import { useSession } from '../../scm/session';
import { useProtectedRead } from '../../scm/protected-read';
import { FormMessage, Phase, TextAction } from '../../ui/Access';
import { WorkspaceHeading } from '../../ui/Brand';
import { Screen, useTypography } from '../../ui/Primitives';
import { IncidentActivityList, IncidentOverview, WorkspaceTabs } from '../../ui/Workspace';

const sections = ['Incidents', 'Activity'] as const;
const readIncidents: NonNullable<typeof authClient>['workspace'] = (grant, signal) => {
  if (!authClient) return Promise.reject(new AuthError('unavailable'));
  return authClient.workspace(grant, signal);
};

export default function WorkspaceScreen() {
  const type = useTypography();
  const { state } = useSession();
  const [pane, setPane] = useState({ index: 0, shift: 0 });
  const { result, lastReady, reload } = useProtectedRead(readIncidents);
  if (state.kind !== 'active') return null;
  const company = state.session.identity.companyName;
  const context = frontendPreview ? `${company} · Sample data` : authConfig?.fixture ? `${company} · Local test server` : company;
  const capabilities = state.session.identity.capabilities;
  const deskSections = (Object.keys(deskSectionCapabilities) as DeskSection[])
    .filter((section) => capabilities.includes(deskSectionCapabilities[section]));
  return <Screen workspace>
    <WorkspaceHeading title="Service desk" context={context} />
    {canOpenServices(capabilities) ? <TextAction label="Requests and outages" material="glass" testID="open-service-requests"
      onPress={() => router.push('/services')} /> : null}
    {deskSections.length ? <View style={styles.entries}>
      {deskSections.map((section) => <TextAction key={section} label={deskSectionLabels[section]} material="glass"
        testID={'open-helpdesk-' + section} onPress={() => router.push({ pathname: '/helpdesk', params: { section } })} />)}
    </View> : null}
    <View style={styles.tabs}>
      <WorkspaceTabs labels={sections} index={pane.index} onSelect={(index) => setPane((current) => index === current.index ? current : {
        index, shift: 16 * Math.sign(index - current.index) * (I18nManager.isRTL ? -1 : 1),
      })} />
    </View>
    <Phase key={pane.index} shift={pane.shift}>
      {lastReady && (pane.index === 0 ? <IncidentOverview data={lastReady} /> : <IncidentActivityList items={lastReady.activity}
        onOpen={capabilities.includes(helpdeskAccess.incidents) ? (reference) => {
          if (deskReference(reference)) router.push({ pathname: '/helpdesk', params: { section: 'personal', kind: 'incident', reference } });
        } : undefined} />)}
      {result.kind === 'loading'
        ? <Text accessibilityLiveRegion="polite" style={type.caption}>{lastReady ? 'Refreshing incidents…' : 'Loading incidents…'}</Text>
        : <TextAction label={result.kind === 'error' ? 'Try again' : 'Refresh incidents'} testID="workspace-refresh" onPress={reload} />}
      {result.kind === 'error' && <FormMessage message={lastReady ? 'Couldn’t refresh. The last results are still shown.' : 'Couldn’t load your incidents.'} />}
    </Phase>
  </Screen>;
}

const styles = StyleSheet.create({
  tabs: { marginVertical: 20 },
  entries: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6, marginTop: 12 },
});
