import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import type { WorkLogEntry } from '../../../domain/tasks/tasks-contract';
import { Field, FormMessage, Phase, TextAction } from '../../reusable/Access';
import { Action, Icon, useTypography } from '../../reusable/Primitives';
import { TaskHistoryPages } from './TaskRegisters';
import { createThemedStyles, usePalette } from '../../../theme/theme';

const noteLimit = 255;

export function TaskWorkLog({ id, onComplete }: { id: number; onComplete: () => void }) {
  const color = usePalette();
  const styles = useStyles();
  const type = useTypography();
  const { state, expire } = useSession();
  const [mode, setMode] = useState<'progress' | 'complete' | null>(null);
  const [entryEdit, setEntryEdit] = useState<{ entry: WorkLogEntry; remove: boolean; key: string } | null>(null);
  const [pages, setPages] = useState<number[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [retryEntry, setRetryEntry] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    return authClient.workLog(grant, id, signal, before);
  }, [before, id]);
  const { result, lastReady, reload } = useProtectedRead(read);
  const denied = result.kind === 'error' && (result.code === 'not-found' || result.code === 'forbidden');
  const log = result.kind === 'ready' ? result.data : denied || before !== undefined ? null : lastReady;
  const canEdit = result.kind === 'ready' && !result.data.completed;

  function select(next: typeof mode) {
    Keyboard.dismiss();
    setMode(next);
    setError('');
    if (next !== 'progress') setNote('');
  }

  async function submit() {
    if (!authClient || state.kind !== 'active' || (!mode && !entryEdit) || pending.current || result.kind !== 'ready') return;
    const text = note.trim();
    if ((mode === 'progress' || (entryEdit && !entryEdit.remove)) && (!text || text.length > noteLimit)) {
      setError(text ? 'Shorten the progress note to 255 characters.' : 'Enter a progress note.');
      return;
    }
    Keyboard.dismiss();
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    setSaved('');
    const { grant } = state;
    try {
      if (entryEdit?.entry.actions) {
        await authClient.changeWorkLog(grant, id, { entryId: entryEdit.entry.id, revision: entryEdit.entry.actions.revision,
          requestKey: entryEdit.key, ...(entryEdit.remove ? {} : { note: text }) }, request.signal);
      } else if (mode === 'complete') await authClient.completeTask(grant, id, request.signal);
      else await authClient.logProgress(grant, id, text, request.signal);
      if (request.signal.aborted) return;
      if (mode === 'complete') {
        onComplete();
      } else {
        setNote('');
        setMode(null);
        setSaved(entryEdit ? entryEdit.remove ? 'Log entry removed' : 'Log entry updated' : 'Progress saved');
        setEntryEdit(null);
        setRetryEntry(false);
        setPages([]);
        reload();
      }
    } catch (failure) {
      if (request.signal.aborted) return;
      const code = failure instanceof AuthError ? failure.code : null;
      if (code === 'expired') {
        expire(grant.sessionToken);
      } else if (code === 'progress-already-logged' || code === 'task-closed' || code === 'not-found' || code === 'forbidden' || code === 'task-activity-conflict') {
        setMode(null);
        setEntryEdit(null);
        setRetryEntry(false);
        setError(code === 'progress-already-logged' ? 'Today’s progress is already logged.'
          : code === 'task-closed' ? 'This task is already complete.' : code === 'task-activity-conflict'
            ? 'This entry changed. Review the updated work log.' : 'This action is no longer available to your account.');
        reload();
      } else {
        setRetryEntry(Boolean(entryEdit));
        setError(entryEdit ? 'The update may have saved. Confirm the same change before editing it.' : 'Couldn’t confirm the update. Try again.');
      }
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <View style={styles.log}>
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={styles.title}>Work log</Text>
      {log && !log.completed ? <Text style={type.caption}>{log.date}</Text> : null}
    </View>
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading work log…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={denied ? 'This work log is unavailable.' : 'Couldn’t load this work log.'} />
      {!denied ? <TextAction label="Try again" onPress={reload} /> : null}
    </> : null}
    {saved ? <Phase><View style={styles.confirmed}>
      <Icon name="check" tint={color.success} />
      <Text accessibilityLiveRegion="polite" style={styles.success}>{saved}</Text>
    </View></Phase> : null}
    {error ? <FormMessage message={error} /> : null}
    {canEdit && !mode && !entryEdit && before === undefined ? <View style={styles.actions}>
      {log?.loggedToday && !saved ? <Text style={type.caption}>Today’s progress is logged</Text> : null}
      {!log?.loggedToday ? <TextAction label="Add progress" onPress={() => select('progress')} testID="task-add-progress" /> : null}
      <TextAction label="Mark complete" onPress={() => select('complete')} testID="task-mark-complete" />
    </View> : null}
    {canEdit && mode ? <Phase key={mode} shift={12}><View style={styles.editor}>
      {mode === 'progress' ? <>
        <Field label="Progress note" testID="task-progress-note" value={note} onChangeText={setNote}
          maxLength={noteLimit} multiline autoCapitalize="sentences" editable={!busy}
          placeholder="What did you work on today?" style={styles.note} />
        <Text style={styles.counter}>{note.length} / {noteLimit}</Text>
        <Text style={type.caption}>A progress note leaves the task’s main status unchanged.</Text>
      </> : <>
        <Text style={styles.title}>Complete task T-{id}?</Text>
        <Text style={type.body}>The task moves to Completed and SCM records the change in its work log.</Text>
      </>}
      <Action label={busy ? 'Saving…' : mode === 'progress' ? 'Save progress' : 'Complete task'}
        icon="check" busy={busy} onPress={() => void submit()} testID="task-work-log-submit" />
      <TextAction label="Cancel" disabled={busy} onPress={() => select(null)} />
    </View></Phase> : null}
    {entryEdit && result.kind === 'ready' ? <Phase key={entryEdit.entry.id + ':' + entryEdit.remove} shift={12}>
      {entryEdit.remove ? <Text style={type.body}>Remove this progress note from the work log? Its audit record will remain available.</Text>
        : <Field label="Updated progress note" testID="task-edit-progress-note" value={note} onChangeText={setNote}
          maxLength={noteLimit} multiline editable={!busy && !retryEntry} style={styles.note} />}
      <Action label={busy ? 'Saving…' : retryEntry ? 'Confirm previous update' : entryEdit.remove ? 'Remove entry' : 'Save changes'} testID="task-log-edit-submit"
        busy={busy} onPress={() => void submit()} />
      <TextAction label={retryEntry ? 'Return to work log' : 'Cancel'} disabled={busy} onPress={() => {
        setEntryEdit(null); setNote(''); setError('');
        if (retryEntry) { setRetryEntry(false); reload(); }
      }} />
    </Phase> : null}
    {!mode && !entryEdit && !denied ? <TaskHistoryPages back={pages.length ? () => setPages((items) => items.slice(0, -1)) : undefined}
      older={log?.next ? () => setPages((items) => items.at(-1) === log.next ? items : [...items, log.next!]) : undefined} /> : null}
    {log && (log.items.length ? <View style={styles.history}>
      {log.items.map((entry) => <View key={entry.id} style={styles.entry}>
        <Text style={type.eyebrow}>{[entry.date || 'Date unavailable', entry.status].filter(Boolean).join(' · ')}</Text>
        {entry.note ? <Text style={type.body}>{entry.note}</Text> : null}
        {entry.author ? <Text style={type.caption}>{entry.author}</Text> : null}
        {result.kind === 'ready' && entry.actions && !mode && !entryEdit ? <View style={styles.actions}>
          {entry.actions.edit ? <TextAction label="Edit entry" onPress={() => {
            setSaved(''); setError(''); setNote(entry.note); setEntryEdit({ entry, remove: false, key: submissionKey() });
          }} /> : null}
          {entry.actions.remove ? <TextAction label="Remove entry" onPress={() => {
            setSaved(''); setError(''); setEntryEdit({ entry, remove: true, key: submissionKey() });
          }} /> : null}
        </View> : null}
      </View>)}
      {log.hasMore && log.next === undefined ? <Text style={type.caption}>Showing the 20 latest entries.</Text> : null}
    </View> : <Text style={type.caption}>No work-log entries yet</Text>)}
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  log: { gap: 12, marginTop: 4 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { color: color.text, fontSize: 17, lineHeight: 24, fontWeight: '600' },
  history: { gap: 12 },
  entry: { gap: 4, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.edge },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, alignItems: 'center' },
  editor: { gap: 8, padding: 12, borderWidth: 1, borderColor: color.edge, borderRadius: 12, backgroundColor: color.base },
  note: { minHeight: 100, textAlignVertical: 'top' },
  counter: { color: color.subtle, fontSize: 12, fontVariant: ['tabular-nums'], textAlign: 'right' },
  confirmed: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  success: { color: color.success, fontWeight: '600' },
}));
