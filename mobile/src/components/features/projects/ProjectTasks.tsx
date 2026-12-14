import { useCallback, useEffect, useState } from 'react';
import { Animated, Easing, I18nManager, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { scheduleLabel, taskDueLabel, taskSchedule } from '../../../domain/projects/project-schedule';
import { teamAccess, type TeamMember } from '../../../domain/projects/team-contract';
import { useSession } from '../../../state/session';
import type { AssignedTask } from '../../../domain/tasks/tasks-contract';
import { FormMessage, Phase, SearchField, TextAction } from '../../reusable/Access';
import { Action, useTypography } from '../../reusable/Primitives';
import { TaskDatePanel } from '../tasks/TaskDatePanel';
import { TaskAssignmentForm, TaskReassignment } from '../tasks/TaskAssignmentForm';
import { BulkDaywiseForm } from '../tasks/TaskRegisters';
import { TaskRecordDetails } from '../tasks/TaskRecordDetails';
import { TaskWorkLog } from '../tasks/TaskWorkLog';
import { TaskCompletionPanel } from '../tasks/TaskCompletionPanel';
import { useReducedMotion } from '../../../theme/motion';
import { createThemedStyles, usePalette } from '../../../theme/theme';

const lanes = [
  { name: 'To do', tone: 'todo', statuses: ['new', 'pending', 'open', 'to do', 'not started', 'backlog', 'changes requested'] },
  { name: 'In progress', tone: 'blue', statuses: ['in progress', 'working', 'started', 'in development'] },
  { name: 'In review', tone: 'blue', statuses: ['awaiting team lead approval', 'awaiting reporting manager approval'] },
  { name: 'Done', tone: 'success', statuses: ['done', 'complete', 'completed', 'closed', 'resolved'] },
  { name: 'Other', tone: 'other', statuses: [] },
] as const;

export type TaskView = 'list' | 'board' | 'timeline';

function laneIndex(status: string) {
  const normalized = status.toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const index = lanes.findIndex((lane) => lane.statuses.some((value) => value === normalized));
  return index < 0 ? lanes.length - 1 : index;
}

function taskName(task: AssignedTask) {
  return task.module || 'Task ' + task.id;
}

export function ProjectTasks({ id, projectName, view, shift, onProjectChanged, assignee, clearAssignee, canAssignTasks }: {
  id: number; projectName: string; view: TaskView | null; shift: number; onProjectChanged: () => void;
  assignee?: TeamMember | null; clearAssignee?: () => void;
  canAssignTasks?: boolean;
}) {
  const styles = useStyles();
  const type = useTypography();
  const { state } = useSession();
  const reduced = useReducedMotion();
  const usesProjectScope = state.kind === 'active' && state.session.identity.capabilities.includes(teamAccess.project);
  const canCreate = state.kind === 'active' && (canAssignTasks ?? (!usesProjectScope && state.session.identity.capabilities.includes('tasks.create')));
  const canBatch = state.kind === 'active' && (canAssignTasks ?? !usesProjectScope) && state.session.identity.capabilities.includes('tasks.create-batch');
  const [creating, setCreating] = useState<'single' | 'batch' | null>(null);
  const [input, setInput] = useState('');
  const [term, setTerm] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const after = cursors.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    return authClient.projectTasks(grant, id, { query: term, after, assigneeId: assignee?.id }, signal);
  }, [after, assignee?.id, id, term]);
  const { result, lastReady, reload } = useProtectedRead(read);
  const data = result.kind === 'ready' ? result.data : null;
  const connected = !!data || (result.kind === 'loading' && !!lastReady);
  const selectedTask = data?.items.find((task) => task.id === selected);
  const open = (task: AssignedTask) => {
    setConfirmation('');
    setSelected(task.id);
  };

  function search(value: string) {
    Keyboard.dismiss();
    setTerm(value.trim());
    setCursors([]);
    setSelected(null);
  }
  function created(message: string) {
    setCreating(null);
    setInput(''); setTerm(''); setCursors([]);
    setConfirmation(message);
    reload();
    onProjectChanged();
  }

  if (!view) return null;

  return <View style={styles.pane}>
    {assignee ? <View style={styles.taskHeading}>
      <Text accessibilityRole="header" style={styles.taskTitle}>{'Tasks for ' + assignee.name}</Text>
      <TextAction label="Show all project tasks" onPress={() => clearAssignee?.()} />
    </View> : null}
    {canCreate && connected ? <Action label="Assign task" testID="open-create-task" onPress={() => {
      setConfirmation('');
      setCreating('single');
    }} /> : null}
    {canBatch && connected ? <TextAction label="Create task batch" testID="open-daywise-batch" onPress={() => { setConfirmation(''); setCreating('batch'); }} /> : null}
    {connected ? <SearchField label="Search project tasks" placeholder="Task, assignee or status" value={input}
      onChange={setInput} onSubmit={() => search(input)} testID="project-task-search"
      onClear={input || term ? () => { setInput(''); search(''); } : undefined} /> : null}
    {confirmation ? <Phase><Text accessibilityLiveRegion="polite" style={styles.success}>{confirmation}</Text></Phase> : null}
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading project tasks…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={result.code === 'not-found' ? 'Project assignments are unavailable on this server.'
        : result.code === 'forbidden' ? 'These tasks are unavailable to your account.' : 'Couldn’t load project tasks.'} />
      {result.code !== 'forbidden' ? <TextAction label="Try again" onPress={reload} /> : null}
    </> : null}
    {data ? <Phase key={view + ':' + (after ?? 'first') + ':' + term} shift={shift}>
      {data.items.length === 0 ? <View style={styles.empty}>
        <Text style={type.body}>{term ? 'No tasks match your search.' : assignee ? 'No tasks for this employee in this project.'
          : 'No tasks are linked to this project for your account.'}</Text>
      </View> : view === 'board' ? <Board tasks={data.items} open={open} />
        : view === 'timeline' ? <Timeline tasks={data.items} open={open} />
          : <View style={styles.register}>{data.items.map((task) => <TaskButton key={task.id} task={task} open={open} />)}</View>}
      {after || data.next ? <View style={styles.paging}>
        {after ? <Action label="Previous page" icon="back" secondary onPress={() => setCursors((values) => values.slice(0, -1))} /> : null}
        <Text style={type.caption}>Page {cursors.length + 1}</Text>
        {data.next !== null ? <Action label="Next page" secondary onPress={() => {
          if (data.next !== null) setCursors([...cursors, data.next]);
        }} /> : null}
      </View> : null}
    </Phase> : null}
    {selectedTask ? <TaskDetails task={selectedTask} projectId={id} close={() => setSelected(null)}
      onChanged={(message) => { setSelected(null); setConfirmation(message); reload(); onProjectChanged(); }} /> : null}
    {(creating === 'single' && canCreate) || (creating === 'batch' && canBatch)
      ? <Modal visible transparent animationType={reduced ? 'none' : 'slide'} onRequestClose={() => {
        if (Keyboard.isVisible()) Keyboard.dismiss();
        else setCreating(null);
      }}>
      <KeyboardAvoidingView style={styles.modal} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View accessibilityViewIsModal style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <Text accessibilityRole="header" style={styles.taskTitle}>{creating === 'batch' ? 'Create task batch' : 'Assign task'}</Text>
            <Text style={type.caption}>{projectName}</Text>
          </View>
          <ScrollView style={styles.sheetScroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {creating === 'batch' ? <BulkDaywiseForm id={id} close={() => setCreating(null)} done={(count) => created(`${count} tasks created`)} />
              : <TaskAssignmentForm target={{ kind: 'project', id }} cancel={() => setCreating(null)} onDone={() => created('Task assigned')} />}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal> : null}
  </View>;
}

function TaskButton({ task, open, board = false }: { task: AssignedTask; open: (task: AssignedTask) => void; board?: boolean }) {
  const color = usePalette();
  const styles = useStyles();
  const type = useTypography();
  const due = taskDueLabel(task);
  return <Pressable accessibilityRole="button" testID={'project-task-' + task.id} onPress={() => open(task)}
    style={({ pressed }) => [board ? styles.card : styles.listRow, pressed && styles.pressed]}>
    <View style={styles.taskHeading}>
      <Text style={styles.taskId}>{task.reference}</Text>
      <Text style={[styles.status, { color: color[lanes[laneIndex(task.status)].tone] }]}>{task.status || 'No status'}</Text>
    </View>
    <Text style={styles.taskTitle}>{taskName(task)}</Text>
    {task.developer || due ? <Text style={type.caption}>{[task.developer, due ? 'Due ' + due : ''].filter(Boolean).join(' · ')}</Text> : null}
  </Pressable>;
}

function Board({ tasks, open }: { tasks: AssignedTask[]; open: (task: AssignedTask) => void }) {
  const color = usePalette();
  const styles = useStyles();
  const groups = lanes.map((): AssignedTask[] => []);
  for (const task of tasks) groups[laneIndex(task.status)].push(task);
  return <ScrollView horizontal directionalLockEnabled keyboardShouldPersistTaps="handled"
    accessibilityLabel="Task status board" contentContainerStyle={styles.board}>
    {lanes.map((lane, index) => {
      const items = groups[index];
      if (lane.name === 'Other' && !items.length) return null;
      return <View key={lane.name} style={[styles.lane, { borderTopColor: color[lane.tone] }]}>
        <View style={styles.laneHeader}>
          <Text accessibilityRole="header" style={styles.taskTitle}>{lane.name}</Text>
          <Text style={[styles.count, { color: color[lane.tone] }]}>{items.length}</Text>
        </View>
        {items.length ? items.map((task) => <TaskButton key={task.id} task={task} open={open} board />)
          : <Text style={styles.laneEmpty}>No tasks</Text>}
      </View>;
    })}
  </ScrollView>;
}

function Timeline({ tasks, open }: { tasks: AssignedTask[]; open: (task: AssignedTask) => void }) {
  const color = usePalette();
  const styles = useStyles();
  const type = useTypography();
  const reduced = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(reduced ? 1 : 0));
  useEffect(() => {
    if (reduced) { progress.setValue(1); return; }
    const animation = Animated.timing(progress, {
      toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, reduced]);
  const schedule = taskSchedule(tasks);
  const days = schedule.last - schedule.first + 1;
  return <>
    {schedule.rows.length ? <View style={styles.chart}>
      <View style={styles.range}>
        <Text style={type.caption}>{scheduleLabel(schedule.first, true)}</Text>
        {days > 1 ? <Text style={type.caption}>{scheduleLabel(schedule.last, true)}</Text> : null}
      </View>
      {schedule.rows.map(({ task, first, last, start, due }, index) => {
        const offset = (first - schedule.first) * 100 / days;
        const width = (last - first + 1) * 100 / days;
        const subtitle = [
          start === null ? '' : 'Start ' + scheduleLabel(start, true),
          due === null ? '' : 'Due ' + scheduleLabel(due, true),
        ].filter(Boolean).join(' · ');
        return <Pressable key={task.id} accessibilityRole="button" testID={'timeline-task-' + task.id}
          onPress={() => open(task)} style={({ pressed }) => [styles.timelineRow, pressed && styles.pressed]}>
          <Text style={styles.taskTitle}>{taskName(task)}</Text>
          <Text style={type.caption}>{subtitle}</Text>
          <View style={styles.track} aria-hidden>
            <Animated.View style={[styles.bar, {
              start: `${offset}%`, width: `${width}%`, backgroundColor: color[lanes[laneIndex(task.status)].tone],
              transformOrigin: I18nManager.isRTL ? 'right center' : 'left center',
              transform: [{ scaleX: reduced ? 1 : progress.interpolate({
                inputRange: [Math.min(index, 7) * 0.06, 1], outputRange: [0, 1], extrapolate: 'clamp',
              }) }],
            }]} />
          </View>
        </Pressable>;
      })}
    </View> : null}
    {schedule.unscheduled.length ? <View style={styles.pane}>
      <Text accessibilityRole="header" style={styles.taskTitle}>Unscheduled</Text>
      <View style={styles.register}>{schedule.unscheduled.map((task) => <TaskButton key={task.id} task={task} open={open} />)}</View>
    </View> : null}
  </>;
}

function TaskDetails({ task, projectId, close, onChanged }: { task: AssignedTask; projectId: number; close: () => void; onChanged: (message: string) => void }) {
  const styles = useStyles();
  const type = useTypography();
  const reduced = useReducedMotion();
  return <Modal transparent visible animationType={reduced ? 'none' : 'slide'} onRequestClose={() => {
    if (Keyboard.isVisible()) Keyboard.dismiss();
    else close();
  }}>
    <KeyboardAvoidingView style={styles.modal} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable aria-hidden onPress={close} style={StyleSheet.absoluteFill} />
      <View accessibilityViewIsModal style={styles.sheet}>
        <View style={styles.sheetHeader}>
          <View style={styles.sheetTitle}>
            <Text style={type.eyebrow}>T-{task.id}</Text>
            <Text accessibilityRole="header" style={styles.taskTitle}>{taskName(task)}</Text>
          </View>
          <TextAction label="Close" onPress={close} />
        </View>
        <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.pane} keyboardShouldPersistTaps="handled">
          {task.description ? <Text style={type.body}>{task.description}</Text> : null}
          {task.dateAccess ? <TaskDatePanel id={task.id}
            onChanged={(action) => onChanged(action === 'request' ? 'Date request sent' : 'Dates approved')} /> : null}
          {task.reassignable ? <TaskReassignment id={task.id} projectId={projectId} onDone={() => onChanged('Task reassigned')} /> : null}
          <TaskCompletionPanel id={task.id} onChanged={onChanged} />
          {task.workLog ? <TaskWorkLog id={task.id} /> : null}
          <TaskRecordDetails task={task} datesInPanel={task.dateAccess} showStatus />
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

const useStyles = createThemedStyles((color) => ({
  pane: { gap: 16 },
  empty: { minHeight: 96, padding: 16, justifyContent: 'center', borderWidth: 1, borderColor: color.edge, borderRadius: 12 },
  register: { borderWidth: 1, borderColor: color.edge, borderRadius: 12, backgroundColor: color.panel, overflow: 'hidden' },
  listRow: { paddingHorizontal: 14, paddingVertical: 12, minHeight: 76, gap: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.edge },
  taskHeading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  taskId: { color: color.subtle, fontFamily: 'monospace', fontSize: 12 },
  status: { fontSize: 12, lineHeight: 18, fontWeight: '600' },
  taskTitle: { color: color.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  pressed: { backgroundColor: color.accentPressed },
  paging: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  board: { gap: 12, paddingEnd: 3, paddingBottom: 12, alignItems: 'flex-start' },
  lane: { width: 238, padding: 10, gap: 8, backgroundColor: color.boardLane, borderRadius: 12, borderTopWidth: 3 },
  laneHeader: { minHeight: 36, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 4, gap: 6 },
  count: { fontWeight: '700', fontVariant: ['tabular-nums'] },
  laneEmpty: { color: color.subtle, padding: 12 },
  card: { padding: 12, gap: 6, minHeight: 78, borderRadius: 8, borderWidth: 1, borderColor: color.boardEdge, backgroundColor: color.boardCard },
  success: { color: color.success, fontSize: 16, fontWeight: '600' },
  chart: { paddingHorizontal: 14, backgroundColor: color.panel, borderWidth: 1, borderColor: color.edge, borderRadius: 12 },
  range: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingVertical: 12, columnGap: 12 },
  timelineRow: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: color.edge, paddingVertical: 12, gap: 5 },
  track: { height: 7, marginTop: 4, backgroundColor: color.raised, borderRadius: 4, overflow: 'hidden' },
  bar: { position: 'absolute', top: 0, bottom: 0, minWidth: 2, borderRadius: 4 },
  modal: { flex: 1, backgroundColor: '#080B10B8', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 640, maxHeight: '85%', borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: color.panel,
    paddingHorizontal: 20, paddingTop: 14, paddingBottom: 26, borderWidth: 1, borderColor: color.edge },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, paddingBottom: 14 },
  sheetTitle: { flex: 1, gap: 4 },
  sheetScroll: { flexGrow: 0 },
}));
