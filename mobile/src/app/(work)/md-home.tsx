import { router, type Href } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useState, type ComponentProps } from 'react';
import { Animated, Easing, Text, useWindowDimensions, View } from 'react-native';
import { AuthError } from '../../domain/errors';
import type { Grant } from '../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../services/api/client';
import { apiConfig as authConfig } from '../../config/env';
import { isManagingDirector, readMdHome, type HomeReadout } from '../../domain/projects/md-home';
import { canOpenOrders } from '../../domain/future/orders-contract';
import { useProtectedRead } from '../../state/useProtectedRead';
import { reportAccess, type ReportBucket } from '../../domain/future/reports-contract';
import { canOpenSales } from '../../domain/future/sales-contract';
import { useSession } from '../../state/session';
import { TextAction } from '../../components/reusable/Access';
import { WorkspaceHeading } from '../../components/reusable/Brand';
import { useArrival, useReducedMotion } from '../../theme/motion';
import { Icon, Screen, useTypography } from '../../components/reusable/Primitives';
import { createThemedStyles, useAppAppearance, usePalette } from '../../theme/theme';

const numbers = new Intl.NumberFormat();
type Fact = { label: string; value?: string };
type Department = {
  title: string; icon: ComponentProps<typeof Icon>['name']; facts: Fact[]; notice?: string;
  link?: { label: string; href: Href }; groups?: ReportBucket[]; total?: number;
};

function value<T>(readout: HomeReadout<T> | undefined, format: (data: T) => string) {
  return readout?.kind === 'ready' ? format(readout.data) : undefined;
}

function notice(readout: HomeReadout<unknown> | undefined) {
  if (readout?.kind === 'no-access') return 'No reporting access';
  if (readout?.kind === 'unavailable') return 'Figures unavailable';
}

const countLabel = ({ count, more }: { count: number; more: boolean }) => numbers.format(count) + (more ? '+' : '');

export default function MdHome() {
  const { state } = useSession();
  if (state.kind !== 'active' || !isManagingDirector(state.session.identity.role)) return null;
  return <Dashboard key={state.grant.sessionToken} capabilities={state.session.identity.capabilities} />;
}

function Dashboard({ capabilities }: { capabilities: readonly string[] }) {
  const styles = useStyles();
  const type = useTypography();
  const { mode } = useAppAppearance();
  const { width } = useWindowDimensions();
  const heroArrival = useArrival(30, 22);
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    return authConfig?.mobileApiUrl ? authClient.mdDashboard(grant, capabilities, signal) : readMdHome(authClient, grant, capabilities, signal);
  }, [capabilities]);
  const { result, lastReady, reload } = useProtectedRead(read);
  const data = result.kind === 'ready' ? result.data : result.kind === 'loading' ? lastReady : null;
  const canReviewRequirements = capabilities.includes('projects.requirement-review');
  const canReviewUnderstanding = capabilities.includes('projects.understanding-review');
  const canReview = canReviewRequirements || canReviewUnderstanding;
  const people = data?.people.kind === 'ready' ? data.people.data : undefined;
  const support = data?.support.kind === 'ready' ? data.support.data : undefined;
  const departments: Department[] = [
    {
      title: 'Project delivery', icon: 'projects', notice: notice(data?.projects),
      facts: [{ label: 'Projects in scope', value: value(data?.projects, countLabel) }],
      ...(capabilities.includes('projects.read') ? { link: { label: 'Open projects', href: '/projects' } } : {}),
    },
    {
      title: 'Sales', icon: 'briefcase', notice: notice(data?.sales),
      facts: [
        { label: 'Standard quotes in review', value: value(data?.sales, ({ review }) => numbers.format(review)) },
        { label: 'Approved standard quotes', value: value(data?.sales, ({ approved }) => numbers.format(approved)) },
      ],
      ...(canOpenSales(capabilities) ? { link: { label: 'Open sales', href: '/sales' } } : {}),
    },
    {
      title: 'Accounts', icon: 'work', notice: notice(data?.finance),
      facts: [
        { label: 'Orders in collections', value: value(data?.finance, ({ collections }) => numbers.format(collections)) },
        { label: 'Orders in review', value: value(data?.finance, ({ review }) => numbers.format(review)) },
      ],
      ...(canOpenOrders(capabilities) ? { link: { label: 'Open orders', href: '/orders' } } : {}),
    },
    {
      title: 'People', icon: 'profile', notice: notice(data?.people),
      facts: [{ label: 'Employment records', value: people ? numbers.format(people.total) : undefined }],
      groups: people?.groups, total: people?.total,
      ...(capabilities.includes(reportAccess.people) ? { link: { label: 'Open reports', href: '/reports' } } : {}),
    },
    {
      title: 'Support', icon: 'service', notice: notice(data?.support),
      facts: [{ label: 'Reported incidents', value: support ? numbers.format(support.total) : undefined }],
      groups: support?.groups, total: support?.total,
      ...(capabilities.includes(reportAccess.service) ? { link: { label: 'Open reports', href: '/reports' } } : {}),
    },
  ];
  const update = result.kind === 'loading' ? (data ? 'Refreshing…' : 'Loading figures…')
    : result.kind === 'error' ? 'Couldn’t load dashboard figures.' : '';

  return <Screen workspace header={<WorkspaceHeading title="MD Home" />}>
    <View style={styles.content}>
      {canReview ? <Animated.View style={[styles.hero, heroArrival]}>
        <LinearGradient colors={mode === 'dark' ? ['#14273C', '#203E5E'] : ['#132C4B', '#1D4E79']}
          start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} pointerEvents="none" style={styles.heroBackground} />
        <Text accessibilityRole="header" style={styles.heroTitle}>Pending decisions</Text>
        <View style={styles.heroMetrics}>
          {canReviewRequirements ? <Decision label="Requirements" count={value(data?.requirements, countLabel)} state={notice(data?.requirements)} /> : null}
          {canReviewUnderstanding ? <Decision label="Understanding" count={value(data?.understanding, countLabel)} state={notice(data?.understanding)} /> : null}
        </View>
        {capabilities.includes('projects.read') ? <View style={[styles.heroAction, mode === 'dark' && styles.heroActionDark]}>
          <TextAction label="Review documents" material="glass" testID="md-review-documents"
            onPress={() => router.push({ pathname: '/projects/review', params: { from: 'md-home' } })} />
        </View> : null}
      </Animated.View> : null}
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Departments</Text>
        <TextAction label="Refresh" material="glass" accessibilityLabel="Refresh department figures"
          disabled={result.kind === 'loading'} onPress={reload} />
      </View>
      {update ? <Text style={type.caption} accessibilityLiveRegion="polite">{update}</Text> : null}
      <View style={styles.departments}>
        {departments.map((department, index) => <DepartmentCard key={department.title} department={department}
          wide={width >= 700} delay={85 + index * 42} />)}
      </View>
    </View>
  </Screen>;
}

function Decision({ label, count, state }: { label: string; count?: string; state?: string }) {
  const styles = useStyles();
  return <View style={styles.decision} accessible accessibilityLabel={`${label}, ${count ?? state ?? 'loading'}`}>
    <Text style={styles.heroValue}>{count ?? '—'}</Text>
    <Text style={styles.heroLabel}>{label}</Text>
    {state ? <Text style={styles.heroLabel}>{state}</Text> : null}
  </View>;
}

function DepartmentCard({ department, wide, delay }: { department: Department; wide: boolean; delay: number }) {
  const styles = useStyles();
  const color = usePalette();
  const type = useTypography();
  const arrival = useArrival(delay, 16);
  const { total, link } = department;
  const groups = department.groups?.toSorted((first, second) => second.count - first.count).slice(0, 3) ?? [];
  return <Animated.View style={[styles.department, wide && styles.wide, arrival]}>
    <View style={styles.cardHeading}>
      <View style={styles.icon}><Icon name={department.icon} tint={color.blue} size={20} /></View>
      <Text accessibilityRole="header" style={styles.cardTitle}>{department.title}</Text>
    </View>
    {department.notice ? <Text style={type.caption}>{department.notice}</Text> : <View style={styles.facts}>
      {department.facts.map((fact) => <View key={fact.label} style={styles.fact}>
        <Text style={styles.factValue}>{fact.value ?? '—'}</Text>
        <Text style={type.caption}>{fact.label}</Text>
      </View>)}
    </View>}
    {total ? <View style={styles.breakdown}>{groups.map((group, index) =>
      <Breakdown key={group.value} group={group} total={total} delay={delay + index * 45} />)}</View> : null}
    {link ? <TextAction label={link.label} material="glass" onPress={() => router.push(link.href)} /> : null}
  </Animated.View>;
}

function Breakdown({ group, total, delay }: { group: ReportBucket; total: number; delay: number }) {
  const styles = useStyles();
  const reduced = useReducedMotion();
  const ratio = group.count / total;
  const [fill] = useState(() => new Animated.Value(reduced ? ratio : 0));
  useEffect(() => {
    if (reduced) { fill.setValue(ratio); return; }
    const movement = Animated.timing(fill, {
      toValue: ratio, delay, duration: 540, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    movement.start();
    return () => movement.stop();
  }, [delay, fill, ratio, reduced]);
  return <View style={styles.barRow}>
    <View style={styles.barHeader}><Text style={styles.barLabel}>{group.label}</Text>
      <Text style={styles.barCount}>{numbers.format(group.count)}</Text></View>
    <View aria-hidden style={styles.barTrack}>
      <Animated.View style={[styles.barFill, { transform: [{ scaleX: reduced ? ratio : fill }] }]} />
    </View>
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 16, paddingTop: 12 },
  hero: { borderRadius: 26, overflow: 'hidden', backgroundColor: '#132C4B', padding: 20, gap: 15 },
  heroBackground: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  heroTitle: { color: '#FFFFFF', fontSize: 21, fontWeight: '700', letterSpacing: -0.35 },
  heroMetrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  decision: { flexGrow: 1, flexBasis: 114, borderTopWidth: 1, borderColor: '#53708D', paddingTop: 10, gap: 3 },
  heroValue: { color: '#FFFFFF', fontSize: 33, fontWeight: '700', fontVariant: ['tabular-nums'] },
  heroLabel: { color: '#D8E7F7', fontSize: 13, fontWeight: '600' },
  heroAction: { alignSelf: 'flex-start', backgroundColor: '#EDF5FF', borderRadius: 24, paddingHorizontal: 10 },
  heroActionDark: { backgroundColor: '#233F5C' },
  sectionHeader: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  sectionTitle: { color: color.text, fontSize: 23, fontWeight: '700', letterSpacing: -0.45 },
  departments: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'stretch' },
  department: { width: '100%', gap: 12, backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1, borderRadius: 20, padding: 15 },
  wide: { width: '48%', flexGrow: 1 },
  cardHeading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: color.accentSurface, borderRadius: 12 },
  cardTitle: { color: color.text, fontSize: 17, fontWeight: '700', flexShrink: 1 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  fact: { flexGrow: 1, flexBasis: 109, gap: 2 },
  factValue: { color: color.text, fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  breakdown: { gap: 9 },
  barRow: { gap: 4 },
  barHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  barLabel: { color: color.muted, fontSize: 13, flexShrink: 1 },
  barCount: { color: color.text, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  barTrack: { backgroundColor: color.raised, height: 5, borderRadius: 3, overflow: 'hidden' },
  barFill: { backgroundColor: color.blue, width: '100%', height: '100%', borderRadius: 3, transformOrigin: 'left center' },
}));
