import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { TaskRecordDetails } from '../components/features/tasks/TaskRecordDetails';
import { TaskCompletionPanel } from '../components/features/tasks/TaskCompletionPanel';
import { FormMessage, Phase, TextAction } from '../components/reusable/Access';
import { BrandedTopBar } from '../components/reusable/Brand';
import { Action, Screen, useTypography } from '../components/reusable/Primitives';
import type { Grant } from '../domain/auth/auth.contract';
import { AuthError } from '../domain/errors';
import { formatTaskAlertMessage } from '../domain/tasks/task-alerts';
import { apiClient } from '../services/api/client';
import { useProtectedRead } from '../state/useProtectedRead';
import { createThemedStyles } from '../theme/theme';

const readAlerts = (grant: Grant, signal: AbortSignal) =>
  apiClient?.taskAlerts(grant, signal) ?? Promise.reject(new AuthError('unavailable'));

export default function TaskAlertsScreen() {
  const [taskId, setTaskId] = useState<number | null>(null);
  const styles = useStyles();
  const type = useTypography();
  const { result, reload } = useProtectedRead(readAlerts);
  const back = () => router.canGoBack() ? router.back() : router.replace('/tasks');
  return <Screen workspace header={<BrandedTopBar>
      <TextAction icon="back" label={taskId === null ? 'Back' : 'Task alerts'} onPress={taskId === null ? back : () => setTaskId(null)} />
    </BrandedTopBar>}>
    {taskId === null ? <View style={styles.content}>
      <Text style={type.title} accessibilityRole="header">Task alerts</Text>
      {result.kind === 'ready' ? <TextAction label="Refresh alerts" onPress={reload} /> : null}
      {result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading task alerts…</Text> : null}
      {result.kind === 'error' ? <>
        <FormMessage message="Couldn’t load task alerts." />
        <TextAction label="Try again" onPress={reload} />
      </> : null}
      {result.kind === 'ready' ? <Phase shift={12}>
        {result.data.length ? result.data.map((alert) => {
          const time = new Date(alert.at);
          const date = Number.isFinite(time.getTime()) ? time.toLocaleString() : '';
          const info = [alert.stage, date].filter(Boolean).join(' · ');
          return <View style={styles.card} key={alert.id}>
            {info ? <Text style={type.caption}>{info}</Text> : null}
            <Text style={styles.title}>{alert.title}</Text>
            {alert.message ? <Text style={type.body}>{formatTaskAlertMessage(alert.message)}</Text> : null}
            <Action label="Open task" secondary testID={`open-alert-${alert.id}`} onPress={() => setTaskId(alert.taskId)} />
          </View>;
        }) : <Text style={type.body}>No overdue task alerts.</Text>}
      </Phase> : null}
    </View> : <AlertTask id={taskId} />}
  </Screen>;
}

function AlertTask({ id }: { id: number }) {
  const styles = useStyles();
  const type = useTypography();
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    apiClient?.task(grant, id, signal) ?? Promise.reject(new AuthError('unavailable')), [id]);
  const { result, reload } = useProtectedRead(read);
  if (result.kind === 'loading') return <Text style={type.caption} accessibilityLiveRegion="polite">Loading task…</Text>;
  if (result.kind === 'error') {
    const denied = result.code === 'forbidden' || result.code === 'not-found';
    return <Phase>
      <FormMessage message={denied ? 'This task is unavailable to your account.' : 'Couldn’t load this task.'} />
      {denied ? null : <TextAction label="Try again" onPress={reload} />}
    </Phase>;
  }
  const task = result.data;
  return <Phase shift={16}>
    <View style={styles.content}>
      <Text style={type.title} accessibilityRole="header">{task.module}</Text>
      {task.description ? <Text style={type.body}>{task.description}</Text> : null}
      <TaskCompletionPanel id={task.id} onChanged={reload} />
      <TaskRecordDetails task={task} showStatus />
    </View>
  </Phase>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 16, marginTop: 12 },
  card: { gap: 8, padding: 16, borderRadius: 16, backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1 },
  title: { color: color.text, fontSize: 17, fontWeight: '600' },
}));
