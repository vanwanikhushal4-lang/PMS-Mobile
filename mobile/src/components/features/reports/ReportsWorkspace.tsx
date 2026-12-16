import { useCallback, useState } from 'react';
import { Animated, I18nManager, Pressable, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { reportAccess, reportSections, type ReportRole, type ReportSection } from '../../../domain/future/reports-contract';
import { useSession } from '../../../state/session';
import { Phase, TextAction } from '../../reusable/Access';
import { WorkspaceHeading } from '../../reusable/Brand';
import { useArrival } from '../../../theme/motion';
import { Screen, useTypography } from '../../reusable/Primitives';
import { ReportDashboard } from './ReportDashboard';
import { SalesChoice } from '../sales/SalesControls';
import { DeskReadError } from '../helpdesk/TicketRecord';
import { createThemedStyles } from '../../../theme/theme';

export function ReportsWorkspace({ close }: { close: () => void }) {
  const { state } = useSession();
  const type = useTypography();
  const styles = useStyles();
  const arrival = useArrival(0, 14);

  const [selection, setSelection] = useState<ReportSection>('delivery');
  const [shift, setShift] = useState(0);
  const [report, setReport] = useState<string>();
  const role: ReportRole | undefined = undefined;
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    authClient?.reportCatalog(grant, role, signal) ?? Promise.reject(new AuthError('unavailable')), [role]);
  const { result, reload } = useProtectedRead(read);
  if (state.kind !== 'active') return null;
  const { capabilities } = state.session.identity;
  const catalog = result.kind === 'ready' ? result.data.filter(({ section }) => capabilities.includes(reportAccess[section])) : [];
  const sections = (Object.keys(reportSections) as ReportSection[]).filter((entry) => catalog.some(({ section }) => section === entry));
  const section = sections.includes(selection) ? selection : sections[0];
  const definition = catalog.find(({ id }) => id === report);
  return <Screen workspace keyboard contentKey={report ?? 'catalog'} header={<>
    {!definition ? <TextAction icon="back" label="Back to Profile" onPress={close} /> : null}
    <WorkspaceHeading title="Reports" />
  </>}>
    <Animated.View style={[styles.content, arrival]}>
      {definition ? <ReportDashboard key={definition.id + '-' + role} definition={definition} role={role}
        exportAllowed={definition.canExport && capabilities.includes(reportAccess.export)} back={() => setReport(undefined)} /> : <>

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
