import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import type { Grant } from '../../../domain/auth/auth.contract';
import { AuthError } from '../../../domain/errors';
import { scheduleLabel, taskDay } from '../../../domain/projects/project-schedule';
import type { AssignedTask } from '../../../domain/tasks/tasks-contract';
import { apiClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { createThemedStyles } from '../../../theme/theme';
import { FormMessage, Phase, TextAction } from '../../reusable/Access';
import { CatalogPageActions, useCatalogPages } from '../../reusable/CatalogPages';
import { useTypography } from '../../reusable/Primitives';
import { CompletionTimeline, TaskCompletionPanel } from './TaskCompletionPanel';
import { TaskWorkLog } from './TaskWorkLog';

export function CompletionReviews({ close }: { close: () => void }) {
  const styles = useStyles();
  const type = useTypography();
  const pages = useCatalogPages();
  const { after } = pages;
  const [open, setOpen] = useState<number | null>(null);
  const [feedback, setFeedback] = useState('');
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    apiClient?.completionReviews(grant, after, signal) ?? Promise.reject(new AuthError('unavailable')), [after]);
  const { result, reload } = useProtectedRead(read);
  return <View style={styles.content}>
    <TextAction icon="back" label="Back to work" onPress={close} />
    {feedback ? <Text style={styles.title} accessibilityLiveRegion="polite">{feedback}</Text> : null}
    {result.kind === 'loading' ? <Text style={type.caption}>Loading completion reviews…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={result.code === 'not-found' ? 'Completion reviews are unavailable on this server.'
        : result.code === 'forbidden' ? 'Completion reviews are unavailable to your account.' : 'Couldn’t load completion reviews.'} />
      {result.code !== 'forbidden' ? <TextAction label="Try again" onPress={reload} /> : null}
    </> : null}
    {result.kind === 'ready' ? <Phase key={after ?? 'first'} shift={12}>
      {!result.data.items.length ? <Text style={type.body}>No completion reviews waiting for you.</Text> : null}
      {result.data.items.map((task) => <View style={styles.card} key={task.id}>
        <TaskHeading task={task} includeStatus={open !== task.id} />
        {open === task.id ? <>
          {task.description ? <Text style={type.body}>{task.description}</Text> : null}
          {task.workLog ? <TaskWorkLog id={task.id} readOnly /> : null}
          <TaskCompletionPanel id={task.id} onChanged={(message) => { setFeedback(message); setOpen(null); reload(); }} />
          <TextAction label="Close review" onPress={() => setOpen(null)} />
        </> : <TextAction label="Review completion" testID={`review-completion-${task.id}`} onPress={() => {
          setFeedback('');
          setOpen(task.id);
        }} />}
      </View>)}
      <CatalogPageActions pages={pages} next={result.data.next} more={!!result.data.next}
        searchHint="Refresh to get the latest reviews." onChange={() => setOpen(null)} />
    </Phase> : null}
  </View>;
}

export function DailyTeamWork() {
  const type = useTypography();
  const styles = useStyles();
  const pages = useCatalogPages();
  const { after } = pages;
  const [date, setDate] = useState<string>();
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    apiClient?.teamActivity(grant, date, after, signal) ?? Promise.reject(new AuthError('unavailable')), [after, date]);
  const { result, reload } = useProtectedRead(read);
  const day = result.kind === 'ready' ? taskDay(result.data.date) : null;
  return <View style={styles.content}>
    {result.kind === 'loading' ? <Text style={type.caption}>Loading daily work…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={result.code === 'not-found' ? 'Daily work is unavailable on this server.'
        : result.code === 'forbidden' ? 'Daily work is unavailable to your account.' : 'Couldn’t load daily work.'} />
      {result.code !== 'forbidden' ? <TextAction label="Try again" onPress={reload} /> : null}
    </> : null}
    {result.kind === 'ready' ? <Phase key={`${result.data.date}-${after ?? 'first'}`} shift={14}>
      <Text accessibilityRole="header" style={styles.title}>{day === null ? result.data.date : scheduleLabel(day, true)}</Text>
      <View style={styles.actions}>
        {day !== null ? <TextAction label="Previous day" onPress={() => {
          pages.reset();
          setDate(new Date((day - 1) * 86_400_000).toISOString().slice(0, 10));
        }} /> : null}
        {date ? <TextAction label="Today" onPress={() => { pages.reset(); setDate(undefined); }} /> : null}
      </View>
      {!result.data.items.length ? <Text style={type.body}>No team work or approvals recorded for this day.</Text> : null}
      {result.data.items.map(({ task, notes }) => <View style={styles.card} key={task.id}>
        <TaskHeading task={task} />
        {notes.map((note, index) => <Text key={index} style={type.body}>{note}</Text>)}
        {task.completion ? <CompletionTimeline completion={task.completion} /> : null}
      </View>)}
      <CatalogPageActions pages={pages} next={result.data.next} more={!!result.data.next} searchHint="Refresh to see the latest activity." />
    </Phase> : null}
  </View>;
}

function TaskHeading({ task, includeStatus = !task.completion }: { task: AssignedTask; includeStatus?: boolean }) {
  const styles = useStyles();
  const type = useTypography();
  const context = [task.project?.name || task.customer, task.developer].filter(Boolean).join(' · ');
  return <>
    <Text style={type.eyebrow}>{task.reference}</Text>
    <Text style={styles.title}>{task.module}</Text>
    {context ? <Text style={type.caption}>{context}</Text> : null}
    {includeStatus ? <Text style={type.caption}>{task.status}</Text> : null}
  </>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 12 },
  card: { gap: 6, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel },
  title: { color: color.text, fontSize: 17, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
}));
