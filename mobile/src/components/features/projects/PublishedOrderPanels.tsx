import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import type { FormC } from '../../../domain/projects/publishing-contract';
import { FormMessage, Phase, TextAction } from '../../reusable/Access';
import { Action, DetailRecord, useTypography } from '../../reusable/Primitives';
import { TaskRecordDetails } from '../tasks/TaskRecordDetails';
import { createThemedStyles } from '../../../theme/theme';

export function PublishedFormC({ form }: { form: FormC }) {
  const styles = useStyles();
  const type = useTypography();
  const contacts = [
    ['Sales manager', form.salesManager], ['Customer implementor', form.implementor], ['Implementor phone', form.implementorPhone],
    ['Implementor email', form.implementorEmail], ['End customer', form.endCustomer], ['End customer phone', form.endCustomerPhone],
  ] as const;
  return <>
    {form.project ? <Text accessibilityRole="header" style={styles.section}>{form.project}</Text> : null}
    <DetailRecord rows={[['Form C status', form.status], ['Form date', form.date], ['Product license', form.license],
      ...(form.submittedBy ? [['Submitted by', form.submittedBy]] as const : [])]} />
    {contacts.some(([, value]) => value) ? <>
      <Text accessibilityRole="header" style={styles.section}>Contacts</Text>
      <DetailRecord rows={contacts.filter(([, value]) => value)} />
    </> : null}
    {form.assignments?.length ? <>
      <Text accessibilityRole="header" style={styles.section}>Product assignments</Text>
      <DetailRecord rows={form.assignments.map((row, index) => [row.product, [row.quantity, row.implementor].filter(Boolean).join(' · '), index] as const)} />
    </> : null}
    <Text accessibilityRole="header" style={styles.section}>Implementation milestones</Text>
    {form.milestones.length ? <View style={styles.rows}>
      {form.milestones.map((milestone) => <View key={milestone.name} style={styles.card}>
        <Text style={styles.label}>{milestone.name}</Text>
        {milestone.description ? <Text style={type.body}>{milestone.description}</Text> : null}
        {milestone.responsibility ? <Text style={type.caption}>{milestone.responsibility}</Text> : null}
        {milestone.start || milestone.due ? <Text style={type.caption}>
          {[milestone.start && 'Start ' + milestone.start, milestone.due && 'Due ' + milestone.due].filter(Boolean).join(' · ')}
        </Text> : null}
      </View>)}
    </View> : <Text style={type.body}>No milestones are recorded on this form.</Text>}
  </>;
}

export function PublishedOrderTasks({ orderId }: { orderId: number }) {
  const styles = useStyles();
  const type = useTypography();
  const [pages, setPages] = useState<number[]>([]);
  const [expanded, setExpanded] = useState<number | null>(null);
  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient
    ? authClient.publishOrderTasks(grant, orderId, before, signal)
    : Promise.reject(new AuthError('unavailable')), [before, orderId]);
  const { result, reload } = useProtectedRead(read);
  if (result.kind === 'loading') return <Text accessibilityLiveRegion="polite" style={type.caption}>Loading tasks…</Text>;
  if (result.kind === 'error') return <>
    <FormMessage message={result.code === 'forbidden' || result.code === 'not-found' ? 'This task list is unavailable to your account.' : 'Couldn’t load order tasks.'} />
    {result.code === 'forbidden' || result.code === 'not-found' ? null : <TextAction label="Try again" onPress={reload} />}
  </>;
  const { items, next } = result.data;
  function changePage(nextPages: number[]) {
    setExpanded(null);
    setPages(nextPages);
  }
  return <Phase key={before ?? 'first'} shift={10}>
    {items.length ? <View style={styles.rows}>
      {items.map((task) => <View key={task.id} style={styles.card}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: expanded === task.id }}
          onPress={() => setExpanded((current) => current === task.id ? null : task.id)}
          style={({ pressed }) => [styles.taskSummary, pressed && styles.pressed]}>
          <Text style={type.eyebrow}>{['T-' + task.id, task.status].filter(Boolean).join(' · ')}</Text>
          <Text style={styles.label}>{task.module || 'Unnamed task'}</Text>
          {task.description ? <Text style={type.body}>{task.description}</Text> : null}
          {[task.function, task.developer, task.assignedAt].some(Boolean) ? <Text style={type.caption}>
            {[task.function, task.developer, task.assignedAt].filter(Boolean).join(' · ')}
          </Text> : null}
        </Pressable>
        {expanded === task.id ? <Phase shift={8}><TaskRecordDetails task={task} /></Phase> : null}
      </View>)}
    </View> : <Text style={type.body}>No visible tasks match this order’s customer and product.</Text>}
    {before || next ? <View style={styles.actions}>
      {before ? <Action label="Previous page" icon="back" secondary onPress={() => changePage(pages.slice(0, -1))} /> : null}
      {next ? <Action label="Next page" secondary onPress={() => changePage([...pages, next])} /> : null}
    </View> : null}
  </Phase>;
}

const useStyles = createThemedStyles((color) => ({
  section: { color: color.text, fontSize: 19, fontWeight: '600' },
  rows: { gap: 8 },
  card: { borderWidth: 1, borderColor: color.edge, borderRadius: 8, backgroundColor: color.panel, padding: 12, gap: 6 },
  taskSummary: { minHeight: 44, gap: 6 },
  pressed: { opacity: 0.78 },
  label: { color: color.text, fontSize: 16, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
}));
