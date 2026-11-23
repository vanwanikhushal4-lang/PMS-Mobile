import { useCallback, useState } from 'react';
import { Animated, I18nManager, Pressable, Text, View } from 'react-native';
import { AuthError, type Grant } from '../scm/auth-api';
import { authClient, frontendPreview } from '../scm/auth-config';
import { useProtectedRead } from '../scm/protected-read';
import { reportAccess, reportRoles, reportSections, type ReportRole, type ReportSection } from '../scm/reports-contract';
import { useSession } from '../scm/session';
import { Phase, TextAction } from './Access';
import { WorkspaceHeading } from './Brand';
import { useArrival } from './motion';
import { Screen, useTypography } from './Primitives';
import { ReportDashboard } from './ReportDashboard';
import { SalesChoice } from './SalesControls';
import { DeskReadError } from './TicketRecord';
import { createThemedStyles } from './theme';

export function ReportsWorkspace({ close }: { close: () => void }) {
  const { state } = useSession();
  const type = useTypography();
  const styles = useStyles();
  const arrival = useArrival(0, 14);
  const [previewRole, setRole] = useState<ReportRole>('executive');
  const [showRoles, setShowRoles] = useState(false);
  const [selection, setSelection] = useState<ReportSection>('delivery');
  const [shift, setShift] = useState(0);
  const [report, setReport] = useState<string>();
  const role = frontendPreview ? previewRole : undefined;
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    authClient?.reportCatalog(grant, role, signal) ?? Promise.reject(new AuthError('unavailable')), [role]);
  const { result, reload } = useProtectedRead(read);
  if (state.kind !== 'active') return null;
  const { capabilities, companyName } = state.session.identity;
  const catalog = result.kind === 'ready' ? result.data.filter(({ section }) => capabilities.includes(reportAccess[section])) : [];
  const sections = (Object.keys(reportSections) as ReportSection[]).filter((entry) => catalog.some(({ section }) => section === entry));
  const section = sections.includes(selection) ? selection : sections[0];
  const definition = catalog.find(({ id }) => id === report);
  return <Screen workspace keyboard>
    <WorkspaceHeading title="Reports" context={role ? companyName + ' · Sample data' : companyName} />
    <Animated.View style={[styles.content, arrival]}>
      {definition ? <ReportDashboard key={definition.id + '-' + role} definition={definition} role={role}
        exportAllowed={definition.canExport && capabilities.includes(reportAccess.export)} back={() => setReport(undefined)} /> : <>
        <TextAction label="Back to Profile" material="glass" onPress={close} />
        {role ? <>
          <TextAction label={'Preview role · ' + reportRoles[role]} testID="report-preview-role" onPress={() => setShowRoles(!showRoles)} />
          {showRoles ? <Phase shift={7}><View style={styles.wrap}>
            {(Object.keys(reportRoles) as ReportRole[]).map((entry) => <SalesChoice key={entry} label={reportRoles[entry]}
              selected={entry === role} testID={'report-role-' + entry} onPress={() => {
                setRole(entry); setShift(10); setReport(undefined); setShowRoles(false);
              }} />)}
          </View></Phase> : null}
        </> : null}
        {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading reports…</Text> : null}
        {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
        {result.kind === 'ready' ? sections.length ? <>
          <View style={styles.wrap}>{sections.map((entry, index) => <SalesChoice key={entry} label={reportSections[entry]}
            selected={entry === section} testID={'report-section-' + entry} onPress={() => {
              setSelection(entry); setShift(15 * (index > sections.indexOf(section) ? 1 : -1) * (I18nManager.isRTL ? -1 : 1));
            }} />)}</View>
          <Phase key={section + '-' + role} shift={shift}>
            {catalog.filter((entry) => entry.section === section).map((entry) => <Pressable key={entry.id}
              accessibilityRole="button" style={({ pressed }) => [styles.card, pressed && styles.pressed]}
              onPress={() => setReport(entry.id)} testID={'report-card-' + entry.id}>
              <Text style={styles.title}>{entry.title}</Text><Text style={type.caption}>{entry.summary}</Text>
            </Pressable>)}
          </Phase>
        </> : <Text style={type.body} testID="reports-empty">No reports are available for this role.</Text> : null}
      </>}
    </Animated.View>
  </Screen>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 14, marginTop: 12 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, alignItems: 'center' },
  title: { color: color.text, fontSize: 18, lineHeight: 24, fontWeight: '700' },
  card: { borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, borderRadius: 17, padding: 15, gap: 5 },
  pressed: { backgroundColor: color.raised },
}));
