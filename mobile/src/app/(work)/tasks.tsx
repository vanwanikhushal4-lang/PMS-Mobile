import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { AuthError } from '../../domain/errors';
import type { Grant } from '../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../services/api/client';
import { useProtectedRead } from '../../state/useProtectedRead';
import { canOpenSpecialist } from '../../domain/future/specialist-contract';
import { isManagingDirector } from '../../domain/projects/md-home';
import { taskDueLabel } from '../../domain/projects/project-schedule';
import { employeeChoiceScope, teamAccess } from '../../domain/projects/team-contract';
import { TeamRoster } from '../../components/features/projects/TeamRoster';
import { canReadDirectReports } from '../../domain/tasks/tasks-contract';
import { taskActivityRead } from '../../domain/tasks/task-register';
import { workQueues, type WorkQueue } from '../../domain/tasks/work-queues';
import { FormMessage, Phase, TextAction } from '../../components/reusable/Access';
import { WorkspaceHeading } from '../../components/reusable/Brand';
import { BulkTaskAssignments } from '../../components/features/tasks/BulkTaskAssignments';
import { useSession } from '../../state/session';
import { Action, Screen, useTypography } from '../../components/reusable/Primitives';
import { TaskDatePanel } from '../../components/features/tasks/TaskDatePanel';
import { TaskDateQueues } from '../../components/features/tasks/TaskDateQueues';
import { TaskReassignment } from '../../components/features/tasks/TaskAssignmentForm';
import { TaskRegister } from '../../components/features/tasks/TaskRegisters';
import { TaskRecordDetails } from '../../components/features/tasks/TaskRecordDetails';
import { StandaloneTaskForm } from '../../components/features/tasks/StandaloneTaskForm';
import { SpecialistWorkspace } from '../../components/features/specialist/SpecialistWorkspace';
import { TaskWorkLog } from '../../components/features/tasks/TaskWorkLog';
import { TaskCompletionPanel } from '../../components/features/tasks/TaskCompletionPanel';
import { CompletionReviews, DailyTeamWork } from '../../components/features/tasks/CompletionWorkViews';
import { WorkspaceTabs } from '../../components/reusable/Workspace';
import { createThemedStyles } from '../../theme/theme';

export default function AssignedTasksScreen() {
  const styles = useStyles();
  const { state } = useSession();
  const isMd = state.kind === 'active' && isManagingDirector(state.session.identity.role);
  const capabilities = state.kind === 'active' ? state.session.identity.capabilities : [];
  const canReadTeam = capabilities.includes(teamAccess.directory);
  const canReadReports = state.kind === 'active' && canReadDirectReports(state.session.identity.role, capabilities);
  const showTeam = canReadTeam || canReadReports;
  const queues = workQueues(capabilities, showTeam);
  const hasQueues = queues.length > 0;
  const workspaceTitle = isMd ? 'Team' : 'My work';
  const [view, setView] = useState<{ queue: WorkQueue; task: number | null }>(() => ({ queue: isMd ? 'Team' : 'To me', task: null }));
  const [creating, setCreating] = useState(false);
  const [activity, setActivity] = useState(false);
  const [specialist, setSpecialist] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const queue = queues.includes(view.queue) ? view.queue : queues[0];
  const task = queue === view.queue ? view.task : null;
  const canCreate = state.kind === 'active' && capabilities.includes('tasks.create-standalone') && employeeChoiceScope(state.session.identity) !== null;
  const canReadActivity = capabilities.includes(taskActivityRead);
  const canReadSpecialist = canOpenSpecialist(capabilities);
  const canReview = capabilities.includes('tasks.completion.review');

  if (reviewing && canReview) return <Screen workspace keyboard header={<WorkspaceHeading title="Completion reviews" />}>
    <View style={styles.content}><CompletionReviews close={() => setReviewing(false)} /></View>
  </Screen>;

  if (canReadSpecialist && (specialist || (!hasQueues && !canReadActivity))) return <Screen workspace keyboard header={<WorkspaceHeading title="Specialist work" />}>
    <View style={styles.content}><SpecialistWorkspace capabilities={capabilities} close={hasQueues || canReadActivity ? () => setSpecialist(false) : undefined} /></View>
  </Screen>;
  if (!hasQueues && canReadActivity) return <Screen workspace header={<WorkspaceHeading title={workspaceTitle} />}>
    <View style={styles.content}>
      {canReadSpecialist ? <TextAction label="Specialist work" material="glass" onPress={() => setSpecialist(true)} /> : null}
      {canReview ? <TextAction label="Completion reviews" onPress={() => setReviewing(true)} /> : null}
      <TaskRegister />
    </View>
  </Screen>;
  if (!hasQueues && !canReview) return null;

  return <Screen workspace keyboard contentKey={creating ? 'create' : activity ? 'activity' : queue}
    header={<WorkspaceHeading title={creating ? 'Create task' : activity ? 'Task activity' : workspaceTitle} />}>
    {creating ? <View style={styles.content}><StandaloneTaskForm cancel={() => setCreating(false)} onDone={(id) => {
      setView({ queue: 'By me', task: id });
      setCreating(false);
    }} /></View> : activity && canReadActivity ? <View style={styles.content}><TaskRegister close={() => setActivity(false)} /></View> : <View style={styles.content}>
      {canCreate ? <Action label="Create task" secondary testID="open-standalone-task" onPress={() => setCreating(true)} /> : null}
      {canReadActivity ? <TextAction label="Task activity" testID="open-task-activity" onPress={() => setActivity(true)} /> : null}
      {canReadSpecialist ? <TextAction label="Specialist work" material="glass" testID="open-specialist" onPress={() => setSpecialist(true)} /> : null}
      <TextAction label="Task alerts" material="glass" testID="open-task-alerts" onPress={() => router.push('/task-alerts')} />
      {canReview ? <TextAction label="Completion reviews" testID="open-completion-reviews" onPress={() => setReviewing(true)} /> : null}
      {queue && queues.length > 1 ? <WorkspaceTabs labels={queues} index={queues.indexOf(queue)} onSelect={(index) => {
        const next = queues[index];
        if (next && queue !== next) setView({ queue: next, task: null });
      }} /> : null}
      {queue === 'Team' ? <TeamWorkspace directory={canReadTeam} isMd={isMd} activity={canReadReports} />
        : !queue ? null
        : queue === 'Dates' ? <TaskDateQueues initialTask={task} />
        : <TaskQueue key={`${queue}-${task}`} queue={queue} initialTask={task} />}
    </View>}
  </Screen>;
}

function TeamWorkspace({ directory, isMd, activity }: { directory: boolean; isMd: boolean; activity: boolean }) {
  const [view, setView] = useState(0);
  return <>
    {activity ? <WorkspaceTabs labels={[directory ? 'People' : 'Direct reports', 'Daily work']} index={view} onSelect={setView} /> : null}
    {activity && view === 1 ? <DailyTeamWork /> : directory ? <TeamRoster isMd={isMd} /> : <DirectReports />}
  </>;
}

function DirectReports() {
  const styles = useStyles();
  const type = useTypography();
  const [cursors, setCursors] = useState<string[]>([]);
  const after = cursors.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient?.directReports(grant, after, signal)
    ?? Promise.reject(new AuthError('unavailable')), [after]);
  const { result, reload } = useProtectedRead(read);
  return <View style={styles.queue}>
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading direct reports…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={result.code === 'not-found' ? 'The employee roster is unavailable on this server.'
        : result.code === 'forbidden' ? 'The employee roster is unavailable to your account.' : 'Couldn’t load direct reports.'} />
      {result.code !== 'forbidden' ? <TextAction label="Try again" onPress={reload} /> : null}
    </> : null}
    {result.kind === 'ready' ? <Phase key={after ?? 'first'} shift={12}>
      <Text accessibilityRole="header" testID="direct-report-count" style={styles.taskTitle}>Direct reports ({result.data.count})</Text>
      {result.data.items.map((person) => <View key={person.id} style={[styles.task, styles.summary]}>
        <Text style={styles.taskTitle}>{person.name}</Text>
        {person.designation || person.department ? <Text style={type.caption}>{[person.designation, person.department].filter(Boolean).join(' · ')}</Text> : null}
      </View>)}
      {!result.data.count ? <Text style={type.body}>No direct reports.</Text> : null}
      {after || result.data.next ? <View style={styles.actions}>
        {after ? <Action label="Previous page" icon="back" secondary onPress={() => setCursors((values) => values.slice(0, -1))} /> : null}
        {result.data.next ? <Action label="Next page" secondary onPress={() => {
          const next = result.data.next;
          if (next) setCursors((values) => [...values, next]);
        }} /> : null}
      </View> : null}
    </Phase> : null}
  </View>;
}

function TaskQueue({ queue, initialTask }: {
  queue: 'To me' | 'By me' | 'Completed'; initialTask: number | null;
}) {
  const styles = useStyles();
  const type = useTypography();
  const { state } = useSession();
  const viewer = state.kind === 'active' ? state.session.identity : null;
  const incoming = queue === 'To me';
  const completed = queue === 'Completed';
  const outbound = queue === 'By me';
  const [confirmation, setConfirmation] = useState(initialTask ? (completed ? 'Task completed' : 'Task created') : '');
  const [cursors, setCursors] = useState<number[]>([]);
  const [open, setOpen] = useState(initialTask);
  const [batch, setBatch] = useState(false);
  const before = cursors.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    return incoming ? authClient.myTasks(grant, before, signal)
      : completed ? authClient.completedTasks(grant, before, signal) : authClient.assignedTasks(grant, before, signal);
  }, [before, completed, incoming]);
  const { result, reload } = useProtectedRead(read);
  const next = result.kind === 'ready' ? result.data.next : null;
  const reassignable = result.kind === 'ready' ? result.data.items.filter((item) =>
    item.reassignable && employeeChoiceScope(viewer, item.project !== undefined) !== null) : [];

  return <>
    {confirmation ? <Phase><Text accessibilityLiveRegion="polite" style={styles.success}>{confirmation}</Text></Phase> : null}
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading assigned tasks…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={result.code === 'forbidden' ? 'Your account doesn’t have access to this queue.' : 'Couldn’t load assigned tasks.'} />
      {result.code === 'forbidden' ? null : <TextAction label="Try again" onPress={reload} />}
    </> : null}
    {batch ? <BulkTaskAssignments items={reassignable}
      onStale={reload} cancel={() => setBatch(false)} onDone={(count) => {
        setConfirmation(count + ' tasks reassigned');
        setBatch(false);
        reload();
      }} /> : null}
    {result.kind === 'ready' ? <Phase key={`${queue}-${before ?? 'first'}`}>
      {outbound && !batch && reassignable.length >= 2 ? <Action label="Reassign several tasks"
        secondary testID="open-bulk-reassign" onPress={() => { setConfirmation(''); setBatch(true); }} /> : null}
      {!batch && (result.data.items.length ? <View style={styles.queue}>
        {result.data.items.map((task) => {
          const due = taskDueLabel(task);
          const context = [task.project?.name || task.customer, due && `Due ${due}`].filter(Boolean).join(' · ');
          return <View key={task.id} style={styles.task}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open === task.id }}
            style={({ pressed }) => [styles.summary, pressed && styles.pressed]} testID={`assigned-task-${task.id}`}
            onPress={() => setOpen(open === task.id ? null : task.id)}>
            <View style={styles.refLine}>
              <Text style={type.eyebrow}>{task.reference}</Text>
              {task.status ? <Text style={type.eyebrow}>{task.status}</Text> : null}
            </View>
            <Text style={styles.taskTitle}>{task.module || 'Unnamed task'}</Text>
            {context ? <Text style={type.caption}>{context}</Text> : null}
            {task.dateReview ? <Text style={type.caption}>Date change pending</Text> : null}
          </Pressable>
          {open === task.id ? <Phase>
            <View style={styles.details}>
              {task.description ? <Text style={type.body}>{task.description}</Text> : null}
              {task.dateAccess ? <TaskDatePanel id={task.id} onChanged={(action) => {
                setConfirmation(action === 'request' ? 'Date request sent' : 'Date review saved');
                reload();
              }} /> : null}
              {task.reassignable ? <TaskReassignment id={task.id} projectId={task.project?.id} onDone={() => {
                setConfirmation('Task reassigned');
                reload();
              }} /> : null}
              <TaskCompletionPanel id={task.id} onChanged={(message) => { setConfirmation(message); reload(); }} />
              {task.workLog && (incoming || completed) ? <TaskWorkLog id={task.id} /> : null}
              <TaskRecordDetails task={task} datesInPanel={task.dateAccess} />
            </View>
          </Phase> : null}
        </View>;
        })}
      </View> : <Text style={type.body}>{incoming ? 'No open tasks are assigned to you.'
        : completed ? 'You have no completed tasks.' : 'You haven’t assigned any tasks in this queue.'}</Text>)}
      {before || next ? <View style={styles.actions}>
        {before ? <Action label="Previous page" icon="back" secondary
          onPress={() => { setOpen(null); setCursors(cursors.slice(0, -1)); }} /> : null}
        {next ? <Action label="Next page" secondary onPress={() => { setOpen(null); setCursors([...cursors, next]); }} /> : null}
      </View> : null}
    </Phase> : null}
  </>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 20, marginTop: 12 },
  queue: { gap: 8 },
  task: { borderRadius: 8, borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, overflow: 'hidden' },
  summary: { padding: 16, minHeight: 64, gap: 4 },
  pressed: { backgroundColor: color.raised },
  refLine: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 16 },
  taskTitle: { color: color.text, fontSize: 17, fontWeight: '600' },
  details: { paddingHorizontal: 16, paddingBottom: 16, gap: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  success: { color: color.success, fontSize: 16, fontWeight: '600' },
}));
