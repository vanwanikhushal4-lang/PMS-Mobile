import { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { Grant } from '../../../domain/auth/auth.contract';
import { AuthError } from '../../../domain/errors';
import type { PmsReportViewer } from '../../../domain/reports/pms-reports-contract';
import { chartStatuses, chartTree, layoutChart, type ChartCounts, type ChartNode, type ChartStatus, type TaskChart as ChartData } from '../../../domain/reports/task-chart';
import { apiClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { createThemedStyles } from '../../../theme/theme';
import { FormMessage, TextAction } from '../../reusable/Access';
import { useTypography } from '../../reusable/Primitives';
import { TaskChartCamera } from './TaskChartCamera';

const statusLabels: Record<ChartStatus, string> = {
  completed: 'Completed', inProgress: 'Open / in progress', delayed: 'Delayed', other: 'Other',
};
const statusColors: Record<ChartStatus, string> = {
  completed: '#25A865', inProgress: '#D39916', delayed: '#E05058', other: '#7E8A9C',
};
const numbers = new Intl.NumberFormat();
const card = { width: 190, height: 110 };

function subtotal(counts: ChartCounts) {
  return chartStatuses.reduce((total, status) => total + counts[status], 0);
}

function quantity(value: number, unit: string) {
  return `${numbers.format(value)} ${unit}${value === 1 ? '' : 's'}`;
}

function findBranch(node: ChartNode, key: string): string[] | null {
  if (node.key === key) return [key];
  for (const child of node.children) {
    const path = findBranch(child, key);
    if (path) return [node.key, ...path];
  }
  return null;
}

export function TaskChart({ viewer }: { viewer: PmsReportViewer }) {
  const { username, companyCode, role } = viewer;
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!apiClient) return Promise.reject(new AuthError('unavailable'));
    return apiClient.pmsTaskChart(grant, { username, companyCode, role }, signal);
  }, [username, companyCode, role]);
  const { result, lastReady, reload } = useProtectedRead(read);
  const type = useTypography();
  const styles = useStyles();

  if (result.kind === 'ready') return <TaskTree data={result.data} refresh={reload} loading={false} />;
  if (result.kind === 'loading' && lastReady) return <TaskTree data={lastReady} refresh={reload} loading />;
  return <View style={styles.message}>
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.body}>Loading task chart…</Text>
      : <>
        <FormMessage message={result.code === 'forbidden' ? 'Task Chart is available to Admin accounts.'
          : result.code === 'not-found' ? 'Task Chart is unavailable on this server.'
          : 'Couldn’t load the task chart.'} />
        {result.code !== 'forbidden' ? <TextAction label="Try again" onPress={reload} /> : null}
      </>}
  </View>;
}

function TaskTree({ data, refresh, loading }: { data: ChartData; refresh: () => void; loading: boolean }) {
  const styles = useStyles();
  const type = useTypography();
  const [trail, setTrail] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  const tree = useMemo(() => chartTree(data), [data]);
  const path = [tree];
  for (const key of trail) {
    const branch = path[path.length - 1].children.find((child) => child.key === key);
    if (!branch) break;
    path.push(branch);
  }
  const current = path[path.length - 1];
  const selectedPath = path.slice(1).map((node) => node.key);
  const metrics = chartStatuses.filter((status) => status !== 'other' || current.counts.other > 0);
  const atCompany = current === tree;
  const managers = tree.children.filter((child) => child.label === 'Project manager').length;
  const summary = atCompany ? quantity(managers, 'project manager')
    : `${quantity(current.employees, 'employee')} · ${quantity(subtotal(current.counts), 'task')}`;

  return <View style={styles.tree}>
    <View style={styles.toolbar}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.headingText} numberOfLines={1}>{current.name}</Text>
        <Text style={type.caption} numberOfLines={1}>{summary}</Text>
      </View>
      {loading ? <Text style={type.caption}>Refreshing…</Text> : <TextAction label="Refresh" onPress={refresh} />}
    </View>
    {!atCompany ? <View style={styles.breadcrumb}>
      <TextAction label="Company" onPress={() => setTrail([])} />
      {path.length > 2 ? <TextAction label="Back one level" onPress={() => setTrail(selectedPath.slice(0, -1))} /> : null}
    </View> : null}
    <View style={styles.legend}>
      {metrics.map((status) => <View key={status} style={styles.legendItem}>
        <View style={[styles.legendDot, { backgroundColor: statusColors[status] }]} />
        <Text style={styles.legendLabel}>{statusLabels[status]} <Text style={styles.legendCount}>{numbers.format(current.counts[status])}</Text></Text>
      </View>)}
    </View>
    {atCompany && tree.children.some((child) => child.children.length > 0)
      ? <TextAction label={expanded ? 'Collapse tree' : 'Expand tree'} onPress={() => setExpanded(!expanded)} /> : null}
    {tree.children.length ? <ChartBranch node={current}
      depth={atCompany && !expanded ? 1 : 3} onSelect={(key) => {
        const branch = findBranch(tree, key);
        if (branch) setTrail(branch.slice(1));
      }} />
      : <Text style={type.body}>There are no reporting assignments or tasks to chart.</Text>}
  </View>;
}

const lineThickness = 1.6;

function ChartBranch({ node, depth, onSelect }: { node: ChartNode; depth: number; onSelect: (key: string) => void }) {
  const styles = useStyles();
  const layout = useMemo(() => {
    const calculated = layoutChart(node, card, depth);
    const half = lineThickness / 2;
    const segments: { key: string; left: number; top: number; width: number; height: number }[] = [];
    calculated.links.forEach(({ parent, children }, index) => {
      if (!children.length) return;
      const midY = (parent.y + children[0].y) / 2;
      const minX = Math.min(parent.x, ...children.map((child) => child.x));
      const maxX = Math.max(parent.x, ...children.map((child) => child.x));
      segments.push({
        key: `p-${index}`,
        left: parent.x - half,
        top: parent.y,
        width: lineThickness,
        height: Math.max(0, midY - parent.y),
      });
      if (maxX > minX) {
        segments.push({
          key: `h-${index}`,
          left: minX - half,
          top: midY - half,
          width: maxX - minX + lineThickness,
          height: lineThickness,
        });
      }
      children.forEach((child, childIndex) => {
        segments.push({
          key: `c-${index}-${childIndex}`,
          left: child.x - half,
          top: midY,
          width: lineThickness,
          height: Math.max(0, child.y - midY),
        });
      });
    });
    return { ...calculated, segments };
  }, [node, depth]);
  return <View style={styles.branch}>
    <TaskChartCamera scene={layout.extent} initialFit={node.key === 'company' && depth > 1}>
      <View style={[styles.links, layout.extent]} pointerEvents="none" aria-hidden>
        {layout.segments.map((segment) => (
          <View
            key={segment.key}
            style={[styles.connector, { left: segment.left, top: segment.top, width: segment.width, height: segment.height }]}
          />
        ))}
      </View>
      {layout.nodes.map(({ node: child, left, top }) => <NodeCard key={child.key} node={child}
        left={left} top={top} root={child === node} select={child === node ? undefined : () => onSelect(child.key)} />)}
    </TaskChartCamera>
  </View>;
}

function NodeCard({ node, left, top, root, select }: { node: ChartNode; left: number; top: number; root?: boolean; select?: () => void }) {
  const styles = useStyles();
  const details = node.label === 'Project manager'
    ? `${quantity(node.leads, 'lead')} · ${quantity(node.employees, 'employee')}`
    : node.label === 'Team lead' ? quantity(node.employees, 'employee') : quantity(subtotal(node.counts), 'task');
  const label = `${node.name}, ${node.label}, ${details}, ${chartStatuses.map((status) => `${node.counts[status]} ${statusLabels[status].toLowerCase()}`).join(', ')}`;
  const content = <>
    <Text style={styles.kicker} numberOfLines={1}>{node.label}</Text>
    <Text style={styles.name} numberOfLines={1}>{node.name}</Text>
    <Text style={styles.small} numberOfLines={1}>{details}</Text>
    <StatusDots counts={node.counts} />
  </>;
  const style = [styles.node, root && styles.rootNode, { top, left }];
  return select ? <Pressable accessibilityRole="button" accessibilityLabel={label} testID={`task-chart-node-${node.key}`}
    onPress={select} style={({ pressed }) => [...style, pressed && styles.nodePressed]}>{content}</Pressable>
    : <View accessible accessibilityLabel={label} style={style}>{content}</View>;
}

function StatusDots({ counts }: { counts: ChartCounts }) {
  const styles = useStyles();
  return <View style={styles.dots} aria-hidden>
    {chartStatuses.map((status) => {
      const count = counts[status];
      if (!count) return null;
      return <View key={status} style={styles.dotGroup}>
        {Array.from({ length: Math.min(count, 3) }, (_, index) =>
          <View key={index} style={[styles.dot, { backgroundColor: statusColors[status] }]} />)}
        {count > 3 ? <Text style={styles.dotOverflow}>+{numbers.format(count - 3)}</Text> : null}
      </View>;
    })}
    {!subtotal(counts) ? <Text style={styles.small}>No tasks</Text> : null}
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  tree: { flex: 1, gap: 9 },
  branch: { flex: 1 },
  message: { paddingVertical: 14, gap: 8 },
  toolbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  heading: { flex: 1, minWidth: 0 },
  headingText: { color: color.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.4 },
  breadcrumb: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 5, paddingBottom: 3 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 9, height: 9, borderRadius: 5 },
  legendLabel: { color: color.muted, fontSize: 12 },
  legendCount: { fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
  links: { position: 'absolute', left: 0, top: 0 },
  connector: { position: 'absolute', backgroundColor: color.blue, opacity: 0.65 },
  node: { position: 'absolute', ...card, paddingHorizontal: 12, paddingVertical: 10, gap: 3,
    borderRadius: 17, backgroundColor: color.panel, borderWidth: 1, borderColor: color.edge },
  nodePressed: { borderColor: color.blue, opacity: 0.85 },
  rootNode: { borderColor: color.blue, borderWidth: 1.5 },
  kicker: { color: color.blue, fontSize: 11, fontWeight: '700', letterSpacing: 0.35 },
  name: { color: color.text, fontSize: 15, fontWeight: '700' },
  small: { color: color.subtle, fontSize: 11 },
  dots: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4, marginTop: 5 },
  dotGroup: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  dotOverflow: { color: color.muted, fontSize: 9, fontVariant: ['tabular-nums'] },
}));
