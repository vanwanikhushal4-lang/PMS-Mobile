import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Animated, Easing, I18nManager, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { IncidentActivity, Workspace } from '../../domain/helpdesk/workspace-contract';
import { GlassLayer, useGlassControls } from './Glass';
import { useTypography } from './Primitives';
import { useReducedMotion } from '../../theme/motion';
import { createThemedStyles } from '../../theme/theme';

const numbers = new Intl.NumberFormat();
const activityDate = new Intl.DateTimeFormat(undefined, {
  timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
});

export function WorkspaceTabs({ labels, index, onSelect }: { labels: readonly string[]; index: number; onSelect: (index: number) => void }) {
  const styles = useStyles();
  const reduced = useReducedMotion();
  const glass = useGlassControls();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [position] = useState(() => new Animated.Value(index));
  const fontSize = labels.length >= 5 ? 13 : 15;
  const viewportWidth = Math.max(0, width - (glass ? 0 : 2));
  const minimums = labels.map((label) => Math.max(44, label.length * fontSize * fontScale * 0.55 + 12));
  const minimumWidth = minimums.reduce((sum, item) => sum + item, 0);
  const even = viewportWidth / Math.max(labels.length, 1);
  const extra = Math.max(0, viewportWidth - minimumWidth) / Math.max(labels.length, 1);
  const widths = minimums.every((minimum) => minimum <= even) ? minimums.map(() => even) : minimums.map((minimum) => minimum + extra);
  const offsets: number[] = [];
  let rowWidth = 0;
  for (const item of widths) {
    offsets.push(rowWidth);
    rowWidth += item;
  }
  const overflow = rowWidth > viewportWidth + 1;
  const center = (offsets[index] ?? 0) + (widths[index] ?? 0) / 2;
  const steps = labels.map((_, step) => step);
  const positions = offsets.map((offset) => I18nManager.isRTL ? -offset : offset);
  const inset = glass ? 8 : 0;
  const pill = Math.max(1, (widths[0] ?? 0) - inset);
  const scales = widths.map((item) => (item - inset) / pill);
  const animated = !reduced && labels.length > 1;
  useEffect(() => {
    if (reduced) { position.setValue(index); return; }
    const animation = Animated.spring(position, {
      toValue: index, damping: 23, stiffness: 280, mass: 0.8, useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [index, position, reduced]);
  useEffect(() => {
    if (!viewportWidth || !overflow) return;
    const scrollRange = rowWidth - viewportWidth;
    const offset = Math.min(Math.max(center - viewportWidth / 2, 0), scrollRange);
    scroll.current?.scrollTo({ x: I18nManager.isRTL ? scrollRange - offset : offset, animated: !reduced });
  }, [center, overflow, reduced, rowWidth, viewportWidth]);
  return <View style={[styles.tabs, glass && styles.glassTabs]} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
    {glass ? <GlassLayer radius={26} /> : null}
    <ScrollView horizontal ref={scroll} scrollEnabled={overflow} showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled" style={glass ? styles.glassTabScroll : styles.tabScroll}>
      <View accessibilityRole="tablist" style={[styles.tabRow, { width: rowWidth }]}>
        <Animated.View pointerEvents="none" aria-hidden style={[styles.tabFill, glass && styles.glassTabFill, {
          width: pill,
          transform: [
            { translateX: animated ? position.interpolate({ inputRange: steps, outputRange: positions, extrapolate: 'clamp' }) : positions[index] ?? 0 },
            { scaleX: animated ? position.interpolate({ inputRange: steps, outputRange: scales, extrapolate: 'clamp' }) : scales[index] ?? 1 },
          ],
        }]}>
          {glass ? <GlassLayer radius={22} accent /> : null}
        </Animated.View>
        {labels.map((label, tab) => <Pressable key={label} accessibilityRole="tab" accessibilityLabel={label}
          accessibilityState={{ selected: index === tab }} testID={`workspace-${label.toLowerCase()}`} onPress={() => onSelect(tab)}
          style={({ pressed }) => [styles.tab, { width: widths[tab] }, pressed && (glass ? styles.glassPressed : styles.pressed)]}>
          <Text style={[styles.tabLabel, { fontSize }, index === tab && styles.tabSelected]}>{label}</Text>
        </Pressable>)}
      </View>
    </ScrollView>
  </View>;
}

export function IncidentOverview({ data }: { data: Workspace }) {
  const styles = useStyles();
  const type = useTypography();
  return <>
    <View style={styles.summary}>
      <Text style={type.body}>Total reported</Text>
      <Text testID="workspace-total" style={styles.total}>{numbers.format(data.total)}</Text>
      {data.total === 0 ? <Text style={type.body}>You haven’t reported any incidents.</Text> : null}
    </View>
    {data.statuses.length ? <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.sectionLabel}>By status</Text>
      {data.statuses.map(({ status, count }, index) => <View key={status === null ? 'missing' : `status-${status}`} style={styles.status}>
        <View style={styles.statusLine}>
          <Text style={styles.statusName}>{status ?? 'Status unavailable'}</Text>
          <Text style={styles.statusCount}>{numbers.format(count)}</Text>
        </View>
        <StatusBar ratio={count / data.total} delay={Math.min(index, 5) * 32} />
      </View>)}
    </View> : null}
  </>;
}

function StatusBar({ ratio, delay }: { ratio: number; delay: number }) {
  const styles = useStyles();
  const reduced = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(reduced ? ratio : 0));
  useEffect(() => {
    if (reduced) { progress.setValue(ratio); return; }
    const animation = Animated.timing(progress, {
      toValue: ratio, delay, duration: 520, easing: Easing.bezier(0.18, 0.78, 0.26, 1), useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [delay, progress, ratio, reduced]);
  return <View aria-hidden style={styles.bar}>
    <Animated.View style={[styles.barFill, { transform: [{ scaleX: reduced ? ratio : progress }] }]} />
  </View>;
}

export function IncidentActivityList({ items, onOpen }: { items: IncidentActivity[]; onOpen?: (reference: string) => void }) {
  const styles = useStyles();
  const type = useTypography();
  if (!items.length) return <Text style={type.body}>You don’t have any incident updates yet.</Text>;
  return <View style={styles.group}>
    <Text style={type.body}>Latest update for each incident</Text>
    <View style={styles.ledger}>
      {items.map(({ incidentId, date, status, message }, index) => <Pressable key={incidentId}
        accessibilityRole={onOpen ? 'button' : undefined} disabled={!onOpen} onPress={() => onOpen?.(incidentId)}
        testID={'incident-update-' + incidentId} style={[styles.entry, index > 0 && styles.ruled]}>
        <View style={styles.entryTop}>
          <Text style={styles.incidentId}>{incidentId}</Text>
          {status ? <Text style={styles.entryStatus}>{status}</Text> : null}
        </View>
        <Text style={type.caption}>{date ? activityDate.format(new Date(`${date}Z`)) : 'Date unavailable'}</Text>
        {message ? <Text style={type.body}>{message}</Text> : null}
      </Pressable>)}
    </View>
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  tabs: {
    borderRadius: 8, marginBottom: 12,
    backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1,
  },
  glassTabs: { minHeight: 52, borderRadius: 26, borderWidth: 0, backgroundColor: 'transparent', overflow: 'visible' },
  tabScroll: { borderRadius: 8 },
  glassTabScroll: { borderRadius: 24 },
  tabRow: { flexDirection: 'row', minHeight: 48 },
  tabFill: { position: 'absolute', top: 0, bottom: 0, start: 0, backgroundColor: color.raised, borderBottomColor: color.blue, borderBottomWidth: 2,
    transformOrigin: I18nManager.isRTL ? 'right center' : 'left center' },
  glassTabFill: { top: 4, bottom: 4, start: 4, borderRadius: 22, backgroundColor: 'transparent', borderBottomWidth: 0 },
  tab: { minHeight: 48, paddingHorizontal: 4, paddingVertical: 8, alignItems: 'center', justifyContent: 'center' },
  tabLabel: { color: color.muted, fontWeight: '500', textAlign: 'center' },
  tabSelected: { color: color.text, fontWeight: '700' },
  pressed: { backgroundColor: color.edge },
  glassPressed: { opacity: 0.75 },
  summary: { backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1, borderRadius: 12, padding: 20, gap: 4 },
  total: { color: color.blue, fontSize: 56, fontWeight: '500', fontVariant: ['tabular-nums'], lineHeight: 64, letterSpacing: -2 },
  group: { gap: 12 },
  sectionLabel: { color: color.text, fontSize: 18, fontWeight: '600' },
  status: { gap: 8, paddingVertical: 4 },
  statusLine: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, alignItems: 'baseline' },
  statusName: { flex: 1, color: color.text, fontSize: 16, lineHeight: 24 },
  statusCount: { color: color.text, fontSize: 16, fontVariant: ['tabular-nums'], fontWeight: '600' },
  bar: { height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: color.edge },
  barFill: { ...StyleSheet.absoluteFill, backgroundColor: color.blue, transformOrigin: I18nManager.isRTL ? 'right center' : 'left center' },
  ledger: { paddingHorizontal: 16, borderRadius: 12, borderColor: color.edge, borderWidth: 1, backgroundColor: color.panel },
  entry: { paddingVertical: 16, gap: 4 },
  ruled: { borderTopColor: color.edge, borderTopWidth: StyleSheet.hairlineWidth },
  entryTop: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 16, rowGap: 4 },
  incidentId: { color: color.text, fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  entryStatus: { color: color.blue, fontSize: 14, fontWeight: '500' },
}));
