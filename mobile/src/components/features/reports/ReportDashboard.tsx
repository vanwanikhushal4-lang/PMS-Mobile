import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, I18nManager, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { helpdeskAccess } from '../../../domain/helpdesk/helpdesk-contract';
import { isFormKind, serviceAccess } from '../../../domain/future/service-contract';
import { reportDateProblem, type ReportBucket, type ReportDefinition, type ReportJob, type ReportPage,
  type ReportQuery, type ReportRole, type ReportRow } from '../../../domain/future/reports-contract';
import { openReportExport } from '../../../services/files/file-transfer';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import { Field, FormMessage, Phase, TextAction } from '../../reusable/Access';
import { useReducedMotion } from '../../../theme/motion';
import { Action, DetailRecord, useTypography } from '../../reusable/Primitives';
import { SalesChoice, useSalesOperation } from '../sales/SalesControls';
import { DeskChoices } from '../helpdesk/TicketForms';
import { DeskPager, DeskReadError } from '../helpdesk/TicketRecord';
import { createThemedStyles } from '../../../theme/theme';

const zones = ['Asia/Kolkata', 'UTC', 'Europe/London', 'America/New_York', 'Asia/Singapore', 'Australia/Sydney', 'Pacific/Honolulu'];
const zoneLabel = (zone: string) => zone === 'Asia/Kolkata' ? 'India (Kolkata)' : zone.replaceAll('_', ' ');
const initial = (definition: ReportDefinition): ReportQuery => ({
  report: definition.id, group: definition.groupings[0].id, from: '', to: '', timezone: 'Asia/Kolkata', filters: {},
});
const dateLabel = (timestamp: string, zone: string) =>
  new Intl.DateTimeFormat(undefined, { timeZone: zone, dateStyle: 'medium' }).format(new Date(timestamp));
const valueFormat = new Intl.NumberFormat();

export function ReportDashboard({ definition, role, exportAllowed, back }: {
  definition: ReportDefinition; role?: ReportRole; exportAllowed: boolean; back: () => void;
}) {
  const type = useTypography();
  const styles = useStyles();
  const [query, setQuery] = useState(() => initial(definition));
  const [cursor, setCursor] = useState<{ ids: number[]; previous?: ReportPage }>({ ids: [] });
  const [showFilters, setShowFilters] = useState(false);
  const [detail, setDetail] = useState<number>();
  const [readDirection, setDirection] = useState(0);
  const retained = useRef<{ query: ReportQuery; role?: ReportRole; token: string; snapshot: string } | undefined>(undefined);
  const before = cursor.ids.at(-1);
  const read = useCallback(async (grant: Grant, signal: AbortSignal) => {
    if (!authClient) throw new AuthError('unavailable');
    const prior = retained.current;
    const snapshot = prior?.query === query && prior.role === role && prior.token === grant.sessionToken ? prior.snapshot : undefined;
    const fresh = await authClient.reportPage(grant, query, { before, snapshot }, role, signal);
    if (!signal.aborted) retained.current = { query, role, token: grant.sessionToken, snapshot: fresh.snapshot };
    return fresh;
  }, [before, query, role]);
  const { result, reload } = useProtectedRead(read);
  const page = result.kind === 'ready' ? result.data : null;
  const exportPage = page ?? (result.kind === 'loading' ? cursor.previous : null);
  const apply = (next: ReportQuery) => {
    setCursor({ ids: [] }); setDetail(undefined); setQuery(next); setDirection(14);
  };
  const reset = () => { retained.current = undefined; setCursor({ ids: [] }); setDetail(undefined); reload(); };
  function drill(bucket: ReportBucket) {
    if (bucket.value === 'other-values') return;
    const filters = { ...query.filters };
    if (filters[query.group] === bucket.value) delete filters[query.group];
    else filters[query.group] = bucket.value;
    apply({ ...query, filters });
  }

  const record = page?.rows.find(({ id }) => id === detail);
  return <Phase shift={14}>
    <View style={record ? styles.hidden : styles.content}>
    <TextAction icon="back" label="Back to reports" onPress={back} testID="report-back" />
    <Text accessibilityRole="header" style={styles.heading}>{definition.title}</Text>
    <Text style={type.body}>{definition.summary}</Text>
    <View style={styles.wrap}>
      {page ? <TextAction label={showFilters ? 'Hide filters' : 'Filters'} material="glass" testID="report-filters"
        onPress={() => setShowFilters(!showFilters)} /> : null}
      <TextAction label="Refresh report" onPress={reset} testID="report-refresh" />
    </View>
    {showFilters && page ? <ReportFilters key={JSON.stringify(query)} definition={definition} query={query}
      data={page} apply={(next) => { apply(next); setShowFilters(false); }} /> : null}
    {page ? <View style={styles.wrap}>
      {Object.entries(query.filters).map(([key, value]) => <TextAction key={key}
        label={value + ' ×'} accessibilityLabel={'Clear ' + (definition.filters.find(({ id }) => id === key)?.label ?? key) + ' filter'}
        testID={'report-clear-' + key} onPress={() => {
          const filters = { ...query.filters }; delete filters[key]; apply({ ...query, filters });
        }} />)}
      {query.from || query.to ? <TextAction label={(query.from || 'Earliest') + ' – ' + (query.to || 'Latest') + ' ×'}
        accessibilityLabel="Clear date range" onPress={() => apply({ ...query, from: '', to: '' })} /> : null}
    </View> : null}
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading report…</Text> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reset} /> : null}
    {page ? <Phase key={page.snapshot} shift={readDirection}>
      <View style={styles.hero}>
        <Text style={type.caption}>Matching records</Text>
        <Text accessibilityLiveRegion="polite" style={styles.total} testID="report-total">{valueFormat.format(page.total)}</Text>
        <Text style={type.caption}>As of {dateLabel(page.asOf, query.timezone)} · {zoneLabel(query.timezone)}</Text>
      </View>
      {page.metrics.length ? <View style={styles.metrics}>{page.metrics.map(({ id, label, value, unit }) => <View key={id} style={styles.metric}>
        <Text style={styles.metricValue}>{value === null ? '—' : valueFormat.format(value) + (unit === 'percent' ? '%' : unit === 'minutes' ? ' min' : '')}</Text>
        <Text style={type.caption}>{label}</Text>
      </View>)}</View> : null}
      {page.total ? <>
        <DeskChoices label="Group by" prefix="report-group" options={definition.groupings} selected={query.group} disabled={false}
          onSelect={({ id }) => { if (id !== query.group) apply({ ...query, group: id }); }} />
        <ReportChart buckets={page.groups} group={query.group} total={page.total} selected={query.filters[query.group]} onSelect={drill} />
      </> : <Text style={type.body}>No records match these filters.</Text>}
    </Phase> : null}
    {exportAllowed && exportPage?.total ? <ReportExports key={exportPage.snapshot} query={query} page={exportPage}
      suspended={!page} role={role} /> : null}
    {page?.total ? <Phase key={page.snapshot + '-' + (before ?? 'first')} shift={readDirection}>
        <Text accessibilityRole="header" style={styles.heading}>Records</Text>
        {page.rows.map((row) => <TextAction key={row.id} label={row.title + ' · ' + row.reference} material="glass"
          testID={'report-row-' + row.id} onPress={() => setDetail(row.id)} />)}
        <DeskPager pages={cursor.ids} next={page.next} setPages={(ids) => {
          setDirection(ids.length < cursor.ids.length ? -12 : 12); setCursor({ ids, previous: page });
        }} />
    </Phase> : null}
    </View>
    {record ? <ReportRecord row={record} definition={definition} query={query} role={role} back={() => setDetail(undefined)} /> : null}
  </Phase>;
}

function ReportFilters({ definition, query, data, apply }: { definition: ReportDefinition; query: ReportQuery;
  data: ReportPage | null; apply: (query: ReportQuery) => void }) {
  const type = useTypography();
  const [form, setForm] = useState(query);
  const [error, setError] = useState('');
  const [dimension, setDimension] = useState('');
  const options = data?.facets[dimension] ?? [];
  return <Phase shift={9}>
    <Text style={type.caption}>{definition.dateLabel}</Text>
    <Field label="From (optional)" value={form.from} onChangeText={(from) => setForm({ ...form, from })}
      placeholder="YYYY-MM-DD" maxLength={10} testID="report-date-from" />
    <Field label="To (optional)" value={form.to} onChangeText={(to) => setForm({ ...form, to })}
      placeholder="YYYY-MM-DD" maxLength={10} testID="report-date-to" />
    <DeskChoices label="Time zone" prefix="report-timezone" options={[...new Set([...zones, form.timezone])].map((id) => ({ id, label: zoneLabel(id) }))}
      selected={form.timezone} disabled={false} onSelect={({ id }) => setForm({ ...form, timezone: id })} />
    <DeskChoices label="Filter by" prefix="report-filter" options={definition.filters} selected={dimension} disabled={false}
      onSelect={({ id }) => setDimension(id)} />
    {dimension ? <DeskChoices label={definition.filters.find(({ id }) => id === dimension)?.label ?? 'Value'} prefix="report-filter-value"
      options={options.map(({ value, label }) => ({ id: value, label }))} selected={form.filters[dimension]} disabled={false}
      onSelect={({ id }) => setForm({ ...form, filters: { ...form.filters, [dimension]: id } })} /> : null}
    {error ? <FormMessage message={error} /> : null}
    <Action label="Apply filters" testID="report-filter-apply" onPress={() => {
      const next = { ...form, from: form.from.trim(), to: form.to.trim() };
      const problem = reportDateProblem(next);
      if (problem) setError(problem); else apply(next);
    }} />
    <TextAction label="Reset filters" testID="report-filter-reset" onPress={() => apply(initial(definition))} />
  </Phase>;
}

function ReportChart({ buckets, group, total, selected, onSelect }: { buckets: ReportBucket[]; group: string; total: number;
  selected?: string; onSelect: (bucket: ReportBucket) => void }) {
  const styles = useStyles();
  const [expanded, setExpanded] = useState(false);
  const data = expanded ? buckets : buckets.slice(0, 8);
  return <View style={styles.chart} accessibilityLabel={'Grouped records, ' + total + ' total'}>
    {data.map((bucket, index) => <ReportBar key={group + bucket.value} bucket={bucket} total={total} index={index}
      selected={selected === bucket.value} select={() => onSelect(bucket)} />)}
    {buckets.length > 8 ? <TextAction label={expanded ? 'Show fewer groups' : 'Show all groups'} onPress={() => setExpanded(!expanded)} /> : null}
  </View>;
}
function ReportBar({ bucket, total, selected, index, select }: { bucket: ReportBucket; total: number; selected: boolean; index: number; select: () => void }) {
  const styles = useStyles();
  const type = useTypography();
  const reduced = useReducedMotion();
  const [fraction] = useState(() => new Animated.Value(reduced ? 1 : 0));
  useEffect(() => {
    if (reduced) { fraction.setValue(1); return; }
    const glide = Animated.timing(fraction, { toValue: 1, delay: Math.min(index, 7) * 33, duration: 540,
      easing: Easing.bezier(0.2, 0.9, 0.25, 1), useNativeDriver: true });
    glide.start();
    return () => glide.stop();
  }, [fraction, index, reduced]);
  return <View style={styles.bucket}>
    {bucket.value === 'other-values' ? <Text style={type.body}>{bucket.label} · {bucket.count}</Text>
      : <SalesChoice label={bucket.label + ' · ' + valueFormat.format(bucket.count)} selected={selected}
        testID={'report-bucket-' + index} onPress={select} />}
    <View style={styles.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={[styles.bar, { width: `${100 * bucket.count / total}%`, transformOrigin: I18nManager.isRTL ? 'right center' : 'left center',
        transform: [{ scaleX: reduced ? 1 : fraction }] }]} />
    </View>
  </View>;
}

function ReportRecord({ row, definition, query, role, back }: { row: ReportRow; definition: ReportDefinition; query: ReportQuery; role?: ReportRole; back: () => void }) {
  const type = useTypography();
  const styles = useStyles();
  const { state } = useSession();
  const caps = state.kind === 'active' ? state.session.identity.capabilities : [];
  const target = row.target;
  const incidentLane = role === 'requester' && caps.includes(helpdeskAccess.incidents) ? 'personal'
    : caps.includes(helpdeskAccess.staff) ? 'staff' : caps.includes(helpdeskAccess.vip) ? 'vip'
      : caps.includes(helpdeskAccess.incidents) ? 'personal' : undefined;
  const serviceLane = caps.includes(serviceAccess.personal) ? 'personal' : caps.includes(serviceAccess.fulfill) ? 'fulfillment'
    : caps.includes(serviceAccess.approve) ? 'approvals' : undefined;
  const canLink = target && (target.type === 'project' ? caps.includes('projects.read')
    : target.type === 'service' ? isFormKind(target.kind) && serviceLane && (!role || role === 'requester')
      : (target.type === 'problem' ? caps.includes(helpdeskAccess.problems) : incidentLane) && (!role || role !== 'engineer'));
  function open() {
    if (!target || !canLink) return;
    if (target.type === 'project') router.push({ pathname: '/projects/[id]', params: { id: String(target.id) } });
    else if (target.type === 'service' && isFormKind(target.kind)) router.push({ pathname: '/services',
      params: { section: serviceLane, kind: target.kind, id: String(target.id) } });
    else if (target.type === 'incident' || target.type === 'problem') router.push({ pathname: '/helpdesk',
      params: { section: target.type === 'problem' ? 'problems' : incidentLane,
        kind: target.type, id: String(target.id) } });
  }
  return <Phase shift={15}>
    <TextAction icon="back" label="Back to report" onPress={back} testID="report-row-back" />
    <Text style={type.caption}>{row.reference}</Text>
    <Text accessibilityRole="header" style={styles.heading}>{row.title}</Text>
    <DetailRecord rows={[
      [definition.dateLabel, row.at ? dateLabel(row.at, query.timezone) : 'Not recorded'],
      ...definition.columns.map(({ id, label }) => [label, row.values[id] ?? 'Not recorded'] as const),
    ]} />
    {canLink ? <Action label="Open source record" secondary onPress={open} testID="report-open-source" /> : null}
  </Phase>;
}

function ReportExports({ query, page, role, suspended }: { query: ReportQuery; page: ReportPage; role?: ReportRole; suspended: boolean }) {
  const type = useTypography();
  const run = useSalesOperation();
  const share = useSalesOperation();
  const [requestKey, setKey] = useState(submissionKey);
  const [job, setJob] = useState<ReportJob>();
  const [progress, setProgress] = useState('');
  function accept(data: ReportJob) {
    if (data.snapshot !== page.snapshot || data.report !== query.report || data.rows !== page.total) throw new AuthError('bad-response');
    return data;
  }
  function refresh() {
    if (!authClient || !job) return;
    void run.run((grant, signal) => authClient!.reportExportStatus(grant, job.id, role, signal).then(accept), setJob);
  }
  function begin() {
    if (!authClient) return;
    void run.run((grant, signal) => authClient!.startReportExport(grant, query, page.snapshot, requestKey, role, signal).then(accept), setJob, true);
  }
  function download() {
    if (!job) return;
    setProgress('Preparing workbook…');
    void share.run((grant, signal) => openReportExport(grant, job, role, signal, (value) => {
      if (value !== null && !signal.aborted) setProgress('Preparing workbook… ' + value + '%');
    }, () => { if (!signal.aborted) setProgress(''); }), () => setProgress(''));
  }
  return <Phase shift={7}>
    {!job ? <TextAction label={run.problem === 'retry' ? 'Retry export request' : 'Export workbook'} material="glass"
      disabled={suspended || run.busy || run.problem === 'stale'} onPress={begin} testID="report-export" /> : job.state === 'ready'
      ? <TextAction label="Share workbook" material="glass" disabled={suspended || share.busy} onPress={download} testID="report-export-share" />
      : job.state === 'failed' ? <TextAction label="Start another export" onPress={() => { setJob(undefined); setKey(submissionKey()); }} />
      : <TextAction label="Check export status" disabled={suspended || run.busy} onPress={refresh} testID="report-export-status" />}
    {job ? <Text style={type.caption} accessibilityLiveRegion="polite">
      {job.state === 'ready' ? valueFormat.format(job.rows) + ' records in workbook'
        : job.state === 'failed' ? 'The export couldn’t be generated.' : 'Export queued.'}
    </Text> : null}
    {share.busy && progress ? <Text style={type.caption} accessibilityLiveRegion="polite">{progress}</Text> : null}
    {run.message || share.message ? <FormMessage message={run.message || share.message} /> : null}
  </Phase>;
}
const useStyles = createThemedStyles((color) => ({
  content: { gap: 12 },
  hidden: { display: 'none' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hero: { padding: 20, borderRadius: 20, borderWidth: 1, borderColor: color.edge, backgroundColor: color.raised, gap: 3 },
  total: { fontSize: 46, lineHeight: 54, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  heading: { fontSize: 22, lineHeight: 29, fontWeight: '700', color: color.text },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: { minWidth: 125, flexGrow: 1, borderRadius: 17, padding: 12, backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1 },
  metricValue: { fontSize: 24, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  chart: { gap: 10 },
  bucket: { gap: 5, minWidth: 0 },
  track: { height: 6, backgroundColor: color.edge, borderRadius: 4, overflow: 'hidden' },
  bar: { height: 6, borderRadius: 4, backgroundColor: color.blue },
}));
