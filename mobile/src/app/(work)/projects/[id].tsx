import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Animated, Easing, I18nManager, ScrollView, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import type { ProjectProgress } from '../../../domain/projects/projects-contract';
import { teamAccess, type TeamMember } from '../../../domain/projects/team-contract';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import { FormMessage, Phase, TextAction } from '../../../components/reusable/Access';
import { BrandedTopBar } from '../../../components/reusable/Brand';
import { DetailRecord, Screen, useTypography } from '../../../components/reusable/Primitives';
import { ProjectFavorite, ProjectRecordList } from '../../../components/features/projects/Projects';
import { ProjectTasks, type TaskView } from '../../../components/features/projects/ProjectTasks';
import { TeamRoster } from '../../../components/features/projects/TeamRoster';
import { ProjectStaffingPanel } from '../../../components/features/projects/ProjectStaffingPanel';
import { TaskRegister } from '../../../components/features/tasks/TaskRegisters';
import { WorkspaceTabs } from '../../../components/reusable/Workspace';
import { createThemedStyles } from '../../../theme/theme';
import { useReducedMotion } from '../../../theme/motion';

const views = ['List', 'Board', 'Timeline', 'Records'] as const;
const taskViews: TaskView[] = ['list', 'board', 'timeline'];

export default function ProjectDetailScreen() {
  const styles = useStyles();
  const type = useTypography();
  const { state } = useSession();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const tasksAnchor = useRef<ComponentRef<typeof View>>(null);
  const capabilities = state.kind === 'active' ? state.session.identity.capabilities : [];
  const canReadTeam = capabilities.includes(teamAccess.project);
  const canReadTasks = canReadTeam || capabilities.includes('tasks.assigned-by-me');
  const canReadMain = state.kind === 'active' && state.session.identity.capabilities.includes('tasks.main.read');
  const [showMain, setShowMain] = useState(false);
  const [member, setMember] = useState<{ projectId: number; person: TeamMember } | null>(null);
  const [scrollToTasks, setScrollToTasks] = useState(false);
  const [teamVersion, setTeamVersion] = useState(0);
  const { id, created, view } = useLocalSearchParams<{ id: string; created?: string; view?: string }>();
  const [pane, setPane] = useState(() => ({ index: view === 'records' ? 3 : 0, shift: 0 }));
  const records = !canReadTasks || pane.index === 3;
  const idNumber = typeof id === 'string' && /^[1-9]\d{0,9}$/.test(id) ? Number(id) : 0;
  const projectId = idNumber <= 2_147_483_647 ? idNumber : 0;
  const selectedMember = canReadTeam && member?.projectId === projectId ? member.person : null;
  useEffect(() => {
    if (!scrollToTasks || !selectedMember) return;
    const frame = requestAnimationFrame(() => {
      const scroll = scrollRef.current;
      const target = tasksAnchor.current;
      const content = scroll?.getInnerViewRef();
      if (scroll && target && content) {
        target.measureLayout(content, (_x, y) => scroll.scrollTo({ y: Math.max(0, y - 12), animated: true }), () => {});
      }
      setScrollToTasks(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollToTasks, selectedMember]);
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!projectId) return Promise.reject(new AuthError('not-found'));
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    return authClient.project(grant, projectId, signal);
  }, [projectId]);
  const { result, lastReady, reload } = useProtectedRead(read);
  const item = result.kind === 'ready' ? result.data : result.kind === 'loading' ? lastReady : null;
  const missing = result.kind === 'error' && (result.code === 'not-found' || result.code === 'forbidden');

  return <Screen keyboard workspace scrollRef={scrollRef} header={<BrandedTopBar>
      <TextAction icon="back" label="All projects" onPress={() => router.canGoBack() ? router.back() : router.replace('/projects')} />
    </BrandedTopBar>}>
    <View style={styles.content}>
      {item ? <Phase>
        {created === '1' ? <Text accessibilityLiveRegion="polite" style={styles.success}>Project created</Text> : null}
        <View style={styles.heading}>
          <View style={styles.referenceRow}>
            {item.reference ? <Text style={type.eyebrow}>{item.reference}</Text> : <View />}
            <ProjectFavorite key={item.id + ':' + item.favorite} id={item.id} saved={item.favorite} />
          </View>
          <Text accessibilityRole="header" style={styles.title}>{item.name || 'Unnamed project'}</Text>
          {item.customer ? <Text style={type.body}>{item.customer}</Text> : null}
        </View>
        {item.progress ? <ProgressSummary progress={item.progress} /> : null}
        {item.staffing ? <ProjectStaffingPanel key={item.id + ':' + item.staffing.revision} id={item.id}
          staffing={item.staffing} onChanged={() => { setTeamVersion((version) => version + 1); reload(); }} /> : null}
        {canReadTeam ? <TeamRoster key={item.id} projectId={item.id} version={teamVersion} onMember={(person) => {
          setMember({ projectId: item.id, person });
          setScrollToTasks(true);
          setShowMain(false);
          setPane({ index: 0, shift: 0 });
        }} /> : null}
        {showMain && canReadMain ? <TaskRegister key={item.id} project={item} close={() => setShowMain(false)} /> : <>
        {canReadMain ? <TextAction label="Main tasks" testID="open-main-tasks" onPress={() => setShowMain(true)} /> : null}
        {canReadTasks ? <View ref={tasksAnchor}>
        <WorkspaceTabs labels={views} index={pane.index} onSelect={(index) => setPane((current) => index === current.index ? current : {
          index, shift: 18 * Math.sign(index - current.index) * (I18nManager.isRTL ? -1 : 1),
        })} />
        <ProjectTasks key={item.id + ':' + (selectedMember?.id ?? 'all')} id={item.id} projectName={item.name}
          assignee={selectedMember} clearAssignee={() => setMember(null)} canAssignTasks={item.staffing?.canAssignTasks}
          view={records ? null : taskViews[pane.index]} shift={pane.shift}
          onProjectChanged={() => { reload(); setTeamVersion((version) => version + 1); }} />
        </View> : null}
        {records ? <Phase shift={pane.shift}>
          <DetailRecord rows={[
            ['Product suite', item.suite], ['Product tool', item.tool], ['Function', item.function], ['Responsibility', item.responsibility],
          ]} />
          <ProjectRecordsPane id={item.id} />
        </Phase> : null}
        </>}
      </Phase> : <Text accessibilityRole="header" style={type.title}>Project</Text>}
      {result.kind === 'loading' && !item ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading project…</Text> : null}
      {result.kind === 'error' ? <>
        <FormMessage message={missing ? 'This project is unavailable to your account.' : 'Couldn’t load this project.'} />
        {missing ? null : <TextAction label="Try again" onPress={reload} />}
      </> : null}
    </View>
  </Screen>;
}

function ProgressSummary({ progress }: { progress: ProjectProgress }) {
  const styles = useStyles();
  const type = useTypography();
  const reduced = useReducedMotion();
  const fraction = progress.total ? progress.completed / progress.total : 0;
  const [fill] = useState(() => new Animated.Value(reduced ? fraction : 0));
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (reduced) { fill.setValue(fraction); return; }
    const movement = Animated.timing(fill, { toValue: fraction, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    movement.start();
    return () => movement.stop();
  }, [fill, fraction, reduced]);
  const direction = I18nManager.isRTL ? 1 : -1;
  return <View style={styles.section}>
    <View style={styles.progressHeader}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>Project progress</Text>
      {progress.total ? <Text style={type.body}>{Math.round(fraction * 100)}%</Text> : null}
    </View>
    {progress.total ? <>
      <View accessibilityRole="progressbar" accessibilityLabel="Project completion"
        accessibilityValue={{ min: 0, max: progress.total, now: progress.completed }} style={styles.track}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
        {width > 0 ? <Animated.View style={[styles.fill, {
          transform: [{ translateX: reduced ? direction * width * (1 - fraction)
            : fill.interpolate({ inputRange: [0, 1], outputRange: [direction * width, 0] }) }],
        }]} /> : null}
      </View>
      <Text style={type.caption}>{progress.completed} done · {progress.open} open · {progress.overdue} overdue · {progress.blocked} blocked</Text>
    </> : <Text style={type.caption}>No tasks yet</Text>}
  </View>;
}

function ProjectRecordsPane({ id }: { id: number }) {
  const styles = useStyles();
  const type = useTypography();
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    return authClient.projectRecords(grant, id, signal);
  }, [id]);
  const { result, reload } = useProtectedRead(read);
  const records = result.kind === 'ready' ? result.data : null;
  return <View style={styles.section}>
    <Text accessibilityRole="header" style={styles.sectionTitle}>Documents and kickoff</Text>
    {records ? <Phase><ProjectRecordList records={records} /></Phase> : null}
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading linked records…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message="Couldn’t load linked records." />
      <TextAction label="Try again" onPress={reload} />
    </> : null}
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  progressHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 6 },
  track: { height: 7, borderRadius: 4, backgroundColor: color.raised, overflow: 'hidden' },
  fill: { height: '100%', width: '100%', borderRadius: 4, backgroundColor: color.blue },
  content: { gap: 20, marginTop: 12 },
  heading: { gap: 8 },
  success: { color: color.success, fontSize: 16, fontWeight: '600' },
  referenceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 12 },
  title: { color: color.text, fontSize: 30, lineHeight: 36, letterSpacing: -0.6, fontWeight: '700' },
  section: { gap: 12 },
  sectionTitle: { fontSize: 20, fontWeight: '600', color: color.text },
}));
