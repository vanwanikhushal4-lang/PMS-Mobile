import { useCallback, useState } from 'react';
import { I18nManager, Pressable, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import type { DateQueue } from '../../../domain/tasks/tasks-contract';
import { FormMessage, Phase, TextAction } from '../../reusable/Access';
import { BulkTaskDates } from './BulkTaskDates';
import { Action, Icon, useTypography } from '../../reusable/Primitives';
import { TaskDatePanel } from './TaskDatePanel';
import { WorkspaceTabs } from '../../reusable/Workspace';
import { createThemedStyles, usePalette } from '../../../theme/theme';

const options = ['My requests', 'Team tasks', 'Approvals'];
const queues: DateQueue[] = ['mine', 'team', 'review'];
const emptyMessages = ['You have no date requests.', 'You have no team tasks available for revision.', 'You have no date requests to approve.'];

export function TaskDateQueues({ initialTask }: { initialTask: number | null }) {
  const color = usePalette();
  const styles = useStyles();
  const type = useTypography();
  const [tab, setTab] = useState({ index: 0, shift: 0 });
  const [open, setOpen] = useState<number | null>(initialTask);
  const [pages, setPages] = useState<number[]>([]);
  const [message, setMessage] = useState(initialTask ? 'Date request sent' : '');
  const [batch, setBatch] = useState(false);
  const queue = queues[tab.index];
  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    return authClient.dateQueue(grant, queue, before, signal);
  }, [before, queue]);
  const { result, reload } = useProtectedRead(read);

  function select(index: number) {
    if (index === tab.index) return;
    setTab({ index, shift: 16 * Math.sign(index - tab.index) * (I18nManager.isRTL ? -1 : 1) });
    setMessage('');
    setOpen(null);
    setPages([]);
    setBatch(false);
  }

  return <View style={styles.content}>
    <WorkspaceTabs labels={options} index={tab.index} onSelect={select} />
    {message ? <Phase><Text style={styles.success} accessibilityLiveRegion="polite">{message}</Text></Phase> : null}
    {result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading task dates…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message="Couldn’t load this date queue." />
      <TextAction label="Try again" onPress={reload} />
    </> : null}
    {batch ? <BulkTaskDates approve={queue === 'review'} items={result.kind === 'ready' ? result.data.items : []}
      cancel={() => setBatch(false)} onStale={reload} onSaved={(count) => {
        if (queue === 'team') select(0);
        setMessage(count + (queue === 'review' ? ' date requests approved' : ' date requests sent'));
        setOpen(null);
        setPages([]);
        setBatch(false);
        reload();
      }} /> : null}
    {result.kind === 'ready' ? <Phase key={queue + ':' + (before ?? '')} shift={tab.shift}>
      {!batch && (queue === 'team' ? result.data.items.length > 0
        : queue === 'review' && result.data.items.some((task) => task.dateReview?.canApprove))
        ? <Action label={queue === 'review' ? 'Approve several requests' : 'Propose dates for several tasks'} secondary
          testID="open-date-batch" onPress={() => { setMessage(''); setBatch(true); }} /> : null}
      {!batch && (result.data.items.length ? <View style={styles.rows}>
        {result.data.items.map((task) => <View key={task.id} style={styles.card}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: task.id === open }}
            onPress={() => setOpen(task.id === open ? null : task.id)} testID={'date-task-' + task.id}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
            <View style={styles.copy}>
              <Text style={type.eyebrow}>T-{task.id}{task.dateApproval ? ' · ' + task.dateApproval : ''}</Text>
              <Text style={styles.title}>{task.module || 'Task ' + task.id}</Text>
              {task.developer ? <Text style={type.caption}>{task.developer}</Text> : null}
            </View>
            <Icon name="arrow" tint={color.blue} />
          </Pressable>
          {open === task.id ? <Phase><View style={styles.details}>
            <TaskDatePanel id={task.id} onChanged={(action) => {
              setMessage(action === 'request' ? 'Date request sent' : 'Dates approved');
              setOpen(queue === 'mine' ? task.id : null);
              reload();
            }} />
          </View></Phase> : null}
        </View>)}
      </View> : <Text style={type.body}>{emptyMessages[tab.index]}</Text>)}
      {before || result.data.next ? <View style={styles.actions}>
        {before ? <Action label="Previous page" icon="back" secondary onPress={() => { setOpen(null); setPages(pages.slice(0, -1)); }} /> : null}
        {result.data.next ? <Action label="Next page" secondary onPress={() => {
          if (result.data.next !== null) { setOpen(null); setPages([...pages, result.data.next]); }
        }} /> : null}
      </View> : null}
    </Phase> : null}
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 16 },
  rows: { gap: 8 },
  card: { borderRadius: 8, borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, overflow: 'hidden' },
  button: { minHeight: 72, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  copy: { flex: 1, gap: 4 },
  pressed: { backgroundColor: color.raised },
  title: { color: color.text, fontSize: 17, fontWeight: '600' },
  success: { color: color.success, fontSize: 16, fontWeight: '600' },
  details: { paddingHorizontal: 12, paddingBottom: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
}));
