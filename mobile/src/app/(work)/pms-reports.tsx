import { useCallback, useMemo, useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import type { Grant } from '../../domain/auth/auth.contract';
import { isAdminRole, pmsReportScope, type PmsReportScope } from '../../domain/auth/capabilities';
import { AuthError } from '../../domain/errors';
import {
  isReportItemCompleted,
  isReportItemOnHold,
  isReportItemOverdue,
  pmsReportDateProblem,
  type PmsReportItem,
  type PmsReportType,
  type PmsReportViewer,
} from '../../domain/reports/pms-reports-contract';
import { apiClient } from '../../services/api/client';
import { useSession } from '../../state/session';
import { useProtectedRead } from '../../state/useProtectedRead';
import { createThemedStyles } from '../../theme/theme';
import { FormMessage, Phase, SearchField, TextAction } from '../../components/reusable/Access';
import { WorkspaceHeading } from '../../components/reusable/Brand';
import { Action, DetailRecord, Screen, useTypography } from '../../components/reusable/Primitives';
import { WorkspaceTabs } from '../../components/reusable/Workspace';
import { TaskDatePicker } from '../../components/features/tasks/TaskSchedulePickers';
import { TaskChart } from '../../components/features/reports/TaskChart';

type StatusFilter = 'all' | 'pending' | 'completed' | 'overdue' | 'onHold';

const modeTabs = ['Today', 'Date range'] as const;
const adminTabs = [...modeTabs, 'Task Chart'] as const;
const pageSize = 30;
const numberFormat = new Intl.NumberFormat();

function localIsoDate(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function daysAgoIso(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return localIsoDate(date);
}

function monthStartIso(): string {
  const date = new Date();
  date.setDate(1);
  return localIsoDate(date);
}

function matchesStatus(item: PmsReportItem, filter: StatusFilter, today: string): boolean {
  switch (filter) {
    case 'all': return true;
    case 'completed': return isReportItemCompleted(item);
    case 'onHold': return isReportItemOnHold(item);
    case 'pending': return !isReportItemCompleted(item) && !isReportItemOnHold(item);
    case 'overdue': return isReportItemOverdue(item, today);
  }
}

export default function PmsReportsScreen() {
  const { state } = useSession();
  if (state.kind !== 'active') return null;
  const viewer = state.session.identity;
  const scope = pmsReportScope(viewer);
  if (!scope) return null;
  return <PmsReportsWorkspace key={`${state.grant.sessionToken}:${viewer.companyCode}:${viewer.username}:${scope}`} viewer={viewer} scope={scope} />;
}

function PmsReportsWorkspace({ viewer, scope }: { viewer: PmsReportViewer; scope: PmsReportScope }) {
  const styles = useStyles();
  const type = useTypography();
  const [modeIndex, setModeIndex] = useState(0);
  const canViewChart = isAdminRole(viewer.role);
  const chartActive = canViewChart && modeIndex === 2;
  const reportType: PmsReportType = modeIndex === 0 ? 'today' : 'date-range';
  const [draftFrom, setDraftFrom] = useState(() => monthStartIso());
  const [draftTo, setDraftTo] = useState(() => localIsoDate());
  const [appliedRange, setAppliedRange] = useState(() => ({ from: monthStartIso(), to: localIsoDate() }));
  const [activePicker, setActivePicker] = useState<'from' | 'to' | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [page, setPage] = useState(0);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const dateProblem = reportType === 'date-range' ? pmsReportDateProblem(draftFrom, draftTo) : '';

  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!apiClient) return Promise.reject(new AuthError('unavailable'));
    return reportType === 'today'
      ? apiClient.pmsTodayReport(grant, viewer, 'assignDate', signal)
      : apiClient.pmsDateRangeReport(grant, viewer, { from: appliedRange.from, to: appliedRange.to, dateBy: 'assignDate' }, signal);
  }, [appliedRange.from, appliedRange.to, reportType, viewer]);

  const { result, lastReady, reload } = useProtectedRead(read, 0, !chartActive);
  const report = result.kind === 'ready'
    ? result.data
    : scope === 'company' && result.kind === 'loading' && lastReady?.reportType === reportType ? lastReady : null;

  const today = localIsoDate();
  const filteredItems = useMemo(() => {
    if (!report) return [];
    const q = searchTerm.trim().toLowerCase();
    return report.items.filter((item) => {
      if (!matchesStatus(item, statusFilter, today)) return false;
      if (!q) return true;
      return [
        item.reference, item.module, item.customer, item.suite, item.tool,
        item.functionName, item.projectName, item.assignedTo, item.assignedBy, item.teamLeader, item.status,
      ].join(' ').toLowerCase().includes(q);
    });
  }, [report, searchTerm, statusFilter, today]);

  const pageCount = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const visibleItems = filteredItems.slice(safePage * pageSize, (safePage + 1) * pageSize);

  function applyRange(nextFrom: string, nextTo: string) {
    setDraftFrom(nextFrom);
    setDraftTo(nextTo);
    if (!pmsReportDateProblem(nextFrom, nextTo)) {
      setAppliedRange({ from: nextFrom, to: nextTo });
      setPage(0);
      setExpandedId(null);
    }
  }

  function applySearch(value: string) {
    Keyboard.dismiss();
    setSearchTerm(value.trim());
    setPage(0);
    setExpandedId(null);
  }

  const summaryTiles: { key: StatusFilter; label: string; count: number; tone?: 'blue' | 'success' | 'error' }[] = report
    ? [
      { key: 'all', label: 'Total', count: report.summary.total, tone: 'blue' },
      { key: 'pending', label: 'Pending', count: report.summary.pending },
      { key: 'completed', label: 'Completed', count: report.summary.completed, tone: 'success' },
      { key: 'overdue', label: 'Overdue', count: report.summary.overdue, tone: 'error' },
      { key: 'onHold', label: 'On hold', count: report.summary.onHold },
    ]
    : [];

  const tabs = <WorkspaceTabs labels={canViewChart ? adminTabs : modeTabs} index={modeIndex} onSelect={(index) => {
        if (index === modeIndex) return;
        Keyboard.dismiss();
        setModeIndex(index);
        setActivePicker(null);
        setStatusFilter('all');
        setPage(0);
        setExpandedId(null);
  }} />;

  if (chartActive) return <Screen workspace scrollEnabled={false} contentKey="task-chart" header={<WorkspaceHeading title="Reports" />}>
    <View style={[styles.content, styles.chart]}>{tabs}<TaskChart viewer={viewer} /></View>
  </Screen>;

  return <Screen workspace keyboard contentKey={reportType} header={<WorkspaceHeading title="Reports" />}>
    <View style={styles.content}>
      {tabs}
      {scope === 'managed' ? <Phase><Text style={type.caption}>Tasks assigned to people in your reporting hierarchy</Text></Phase> : null}

      {reportType === 'date-range' ? <Phase shift={10}>
        <View style={styles.rangePanel}>
          <View style={styles.presets}>
            <TextAction label="Last 7 days" testID="report-preset-7d" onPress={() => {
              setActivePicker(null);
              applyRange(daysAgoIso(6), localIsoDate());
            }} />
            <TextAction label="Last 30 days" testID="report-preset-30d" onPress={() => {
              setActivePicker(null);
              applyRange(daysAgoIso(29), localIsoDate());
            }} />
            <TextAction label="This month" testID="report-preset-month" onPress={() => {
              setActivePicker(null);
              applyRange(monthStartIso(), localIsoDate());
            }} />
          </View>
          <TaskDatePicker label="From date" value={draftFrom} near={draftTo} testID="pms-report-from"
            expanded={activePicker === 'from'} toggle={() => setActivePicker(activePicker === 'from' ? null : 'from')}
            onSelect={(value) => {
              setActivePicker(null);
              applyRange(value, draftTo);
            }} />
          <TaskDatePicker label="To date" value={draftTo} near={draftFrom} testID="pms-report-to"
            expanded={activePicker === 'to'} toggle={() => setActivePicker(activePicker === 'to' ? null : 'to')}
            onSelect={(value) => {
              setActivePicker(null);
              applyRange(draftFrom, value);
            }} />
          {dateProblem ? <FormMessage message={dateProblem} /> : null}
        </View>
      </Phase> : null}

      <View style={styles.statusBar}>
        {report ? <Text style={type.caption}>
          {[report.company, report.from && report.to ? (report.from === report.to ? report.from : `${report.from} to ${report.to}`) : '', `By ${report.dateBy}`]
            .filter(Boolean).join(' · ')}
        </Text> : null}
        {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>
          {report ? 'Refreshing report…' : 'Loading report…'}
        </Text> : <TextAction label="Refresh" testID="pms-report-refresh" onPress={reload} />}
      </View>

      {result.kind === 'error' ? <>
        <FormMessage message={result.code === 'forbidden'
          ? scope === 'managed' ? 'Team reports are currently unavailable for your account.' : 'Your account does not have access to PMS reports.'
          : result.code === 'not-found'
            ? 'The PMS reports endpoint is unavailable on this server.'
            : 'Couldn’t load PMS report.'} />
        {result.code !== 'forbidden' ? <TextAction label="Try again" onPress={reload} /> : null}
      </> : null}

      {report ? <Phase key={`${report.reportType}-${report.from}-${report.to}`}>
        <View style={styles.summaryGrid}>
          {summaryTiles.map((tile) => {
            const selected = statusFilter === tile.key;
            return <Pressable key={tile.key} accessibilityRole="button" accessibilityState={{ selected }}
              testID={`pms-report-summary-${tile.key}`}
              onPress={() => {
                setStatusFilter(selected && tile.key !== 'all' ? 'all' : tile.key);
                setPage(0);
                setExpandedId(null);
              }}
              style={({ pressed }) => [styles.metricCard, selected && styles.metricSelected, pressed && styles.pressed]}>
              <Text style={type.caption}>{tile.label}</Text>
              <Text style={[styles.metricValue, tile.tone === 'blue' && styles.blueText,
                tile.tone === 'success' && styles.successText, tile.tone === 'error' && styles.errorText]}>
                {numberFormat.format(tile.count)}
              </Text>
            </Pressable>;
          })}
        </View>

        <SearchField label="Search report tasks" placeholder="Task ID, module, customer, or assignee"
          value={searchInput} onChange={setSearchInput} testID="pms-report-search"
          onSubmit={() => applySearch(searchInput)}
          onClear={searchInput || searchTerm ? () => { setSearchInput(''); applySearch(''); } : undefined} />

        <View style={styles.listHeader}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            Tasks ({numberFormat.format(filteredItems.length)})
          </Text>
          {statusFilter !== 'all' ? <TextAction label="Show all" onPress={() => { setStatusFilter('all'); setPage(0); }} /> : null}
        </View>

        {visibleItems.length ? <View style={styles.list}>
          {visibleItems.map((item) => {
            const open = expandedId === item.id;
            const completed = isReportItemCompleted(item);
            const context = [item.customer, item.suite, item.tool].filter((part) => part && part !== 'NA').join(' · ');
            const people = [item.assignedTo && `Assignee: ${item.assignedTo}`, item.assignedDate && item.assignedDate !== 'NA' ? `Assigned ${item.assignedDate}` : '']
              .filter(Boolean).join(' · ');
            return <View key={`${item.id}-${item.reference}`} style={styles.card}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
                testID={`pms-report-item-${item.id}`}
                onPress={() => setExpandedId(open ? null : item.id)}
                style={({ pressed }) => [styles.cardSummary, pressed && styles.pressed]}>
                <View style={styles.refRow}>
                  <Text style={type.eyebrow}>{item.reference}</Text>
                  <Text style={[styles.statusBadge, completed ? styles.successText : styles.blueText]}>{item.status}</Text>
                </View>
                <Text style={styles.cardTitle}>{item.module}</Text>
                {context ? <Text style={type.caption}>{context}</Text> : null}
                {people ? <Text style={type.caption}>{people}</Text> : null}
              </Pressable>
              {open ? <View style={styles.details}>
                {item.description && item.description !== 'NA' ? <Text style={type.body}>{item.description}</Text> : null}
                <DetailRecord rows={[
                  ['Task ID', item.reference],
                  ...(item.projectName ? [['Project', item.projectName] as const] : []),
                  ['Customer', item.customer],
                  ['Product suite', item.suite],
                  ['Product tool', item.tool],
                  ['Function', item.functionName],
                  ...(item.subModule && item.subModule !== 'NA' ? [['Submodule', item.subModule] as const] : []),
                  ['Responsibility', item.responsibility],
                  ['Status', item.status],
                  ...(item.priority ? [['Priority', item.priority] as const] : []),
                  ...(item.weightage ? [['Weight', item.weightage] as const] : []),
                  ['Assigned to', item.assignedTo],
                  ['Assigned by', item.assignedBy],
                  ['Team lead', item.teamLeader],
                  ...(item.manager && item.manager !== 'NA' ? [['Manager', item.manager] as const] : []),
                  ...(item.tester && item.tester !== 'NA' ? [['Tester', item.tester] as const] : []),
                  ['Assigned date', item.assignedDate],
                  ['Start date', item.startDate],
                  ['Due date', item.dueAt || item.endDate],
                  ...(item.taskUpdateDate && item.taskUpdateDate !== 'NA' ? [['Last updated', item.taskUpdateDate] as const] : []),
                  ...(item.remark && item.remark !== 'NA' ? [['Remark', item.remark] as const] : []),
                ]} selectable />
              </View> : null}
            </View>;
          })}
        </View> : <Text style={type.body}>
          {searchTerm || statusFilter !== 'all' ? 'No tasks match your filters.' : 'No tasks in this report.'}
        </Text>}

        {pageCount > 1 ? <View style={styles.pager}>
          {safePage > 0 ? <Action label="Previous page" icon="back" secondary onPress={() => {
            setExpandedId(null);
            setPage(safePage - 1);
          }} /> : null}
          <Text style={type.caption}>Page {safePage + 1} of {pageCount}</Text>
          {safePage + 1 < pageCount ? <Action label="Next page" secondary onPress={() => {
            setExpandedId(null);
            setPage(safePage + 1);
          }} /> : null}
        </View> : null}
      </Phase> : null}
    </View>
  </Screen>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 16, marginTop: 12 },
  chart: { flex: 1, gap: 10 },
  rangePanel: { gap: 12, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  statusBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  metricCard: {
    flexGrow: 1,
    minWidth: 130,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.edge,
    backgroundColor: color.panel,
    gap: 4,
  },
  metricSelected: { borderColor: color.blue, backgroundColor: color.raised },
  metricValue: { color: color.text, fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  blueText: { color: color.blue },
  successText: { color: color.success },
  errorText: { color: color.error },
  listHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  sectionTitle: { color: color.text, fontSize: 17, fontWeight: '600' },
  list: { gap: 8 },
  card: { borderRadius: 10, borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, overflow: 'hidden' },
  cardSummary: { padding: 14, gap: 4 },
  pressed: { backgroundColor: color.raised },
  refRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  statusBadge: { fontSize: 13, fontWeight: '600' },
  cardTitle: { color: color.text, fontSize: 16, fontWeight: '600' },
  details: { paddingHorizontal: 14, paddingBottom: 14, gap: 12 },
  pager: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16 },
}));
