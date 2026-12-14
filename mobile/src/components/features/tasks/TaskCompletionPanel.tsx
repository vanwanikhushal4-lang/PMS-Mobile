import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { AuthError } from '../../../domain/errors';
import { completionLabel, type CompletionEvent, type TaskCompletion } from '../../../domain/tasks/completion-contract';
import { apiClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { createThemedStyles } from '../../../theme/theme';
import { Field, FormMessage, Phase, TextAction } from '../../reusable/Access';
import { Action, useTypography } from '../../reusable/Primitives';
import { useSalesOperation } from '../sales/SalesControls';

type ActionName = 'submit' | 'approve' | 'return';
type Confirmation = { action: ActionName; key: string; revision: string };

export function TaskCompletionPanel({ id, onChanged }: { id: number; onChanged?: (message: string) => void }) {
  const styles = useStyles();
  const type = useTypography();
  const operation = useSalesOperation();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [note, setNote] = useState('');
  const [feedback, setFeedback] = useState('');
  const [retryKey, setRetryKey] = useState<string | null>(null);
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    apiClient?.task(grant, id, signal) ?? Promise.reject(new AuthError('unavailable')), [id]);
  const { result, lastReady, reload } = useProtectedRead(read);
  const task = result.kind === 'ready' ? result.data : result.kind === 'loading' ? lastReady : null;
  const completion = task?.completion;
  const recordedStatus = task && !completion ? task.status : null;
  const closed = recordedStatus !== null && /^(completed|closed)$/i.test(recordedStatus.trim());
  const editable = result.kind === 'ready' && !!completion;
  const active = editable && confirmation?.revision === completion.revision ? confirmation : null;
  const canSubmit = editable && completion.canSubmit;
  const canReview = editable && completion.canReview;
  const retrying = !!active && retryKey === active.key;
  const managerReviewNext = completion?.managerRequired && completion.stage === 'LEAD_REVIEW';

  function begin(action: ActionName) {
    if (!completion || operation.busy) return;
    setFeedback('');
    setNote('');
    setRetryKey(null);
    operation.setMessage('');
    setConfirmation({ action, key: submissionKey(), revision: completion.revision });
  }

  function save() {
    if (!apiClient || !active || (active.action === 'submit' ? !canSubmit : !canReview)) return;
    const reason = note.trim();
    if (active.action === 'return' && !reason) { operation.setMessage('Enter what the assigned employee needs to change.'); return; }
    const client = apiClient;
    const { action, revision, key } = active;
    void operation.run((grant, signal) => action === 'submit'
      ? client.submitCompletion(grant, id, revision, key, signal)
      : client.decideCompletion(grant, id, revision, action, reason, key, signal), (updated) => {
      const message = action === 'submit' ? 'Submitted to the Team Lead' : action === 'return' ? 'Returned to the assigned employee'
        : updated.stage === 'MANAGER_REVIEW' ? 'Team Lead approved. Sent to the Reporting Manager.' : 'Task approved and completed';
      setConfirmation(null);
      setFeedback(message);
      reload();
      onChanged?.(message);
    }, true, (code) => {
      setRetryKey(!code || code === 'transport' || code === 'unavailable' || code === 'bad-response' ? key : null);
      if (code === 'task-completion-conflict' || code === 'forbidden' || code === 'not-found') {
        setConfirmation(null);
        reload();
      }
    });
  }

  return <View style={styles.panel}>
    <Text accessibilityRole="header" style={styles.title}>Completion</Text>
    {feedback ? <Text accessibilityLiveRegion="polite" style={styles.success}>{feedback}</Text> : null}
    {operation.message ? <FormMessage message={operation.message} /> : null}
    {result.kind === 'loading' && !task ? <Text style={type.caption}>Loading completion status…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={result.code === 'forbidden' ? 'Completion details are unavailable to your account.' : 'Couldn’t load completion details.'} />
      {result.code !== 'forbidden' ? <TextAction label="Try again" onPress={reload} /> : null}
    </> : null}
    {recordedStatus ? <>
      <Text style={closed ? styles.success : styles.status} accessibilityLiveRegion="polite">{recordedStatus}</Text>
      {!closed && result.kind === 'ready' ?
        <Text style={type.caption}>Approval actions are unavailable for this task.</Text> : null}
    </> : null}
    {completion ? <CompletionTimeline completion={completion} /> : null}
    {active ? <Phase key={active.action} shift={10}>
      {active.action === 'return' ? <Field label="Changes needed" value={note} onChangeText={setNote}
        multiline maxLength={255} editable={!operation.busy && !retrying} testID="completion-return-note" />
        : <Text style={type.body}>{active.action === 'submit' ? 'Confirm your work is ready for Team Lead review.'
          : managerReviewNext ? 'Send this task to the Reporting Manager for final approval.'
            : 'Confirm the work is complete.'}</Text>}
      <Action label={retrying ? 'Retry' : active.action === 'submit' ? 'Confirm and submit'
        : active.action === 'return' ? 'Return to assignee' : 'Confirm approval'} icon="check"
        onPress={save} busy={operation.busy} testID="completion-confirm" />
      <TextAction label="Cancel" disabled={operation.busy} onPress={() => {
        setConfirmation(null);
        operation.setMessage('');
        if (retrying) reload();
      }} />
    </Phase> : <>
      {canSubmit ? <Action label="Submit for approval" onPress={() => begin('submit')} testID="completion-submit" /> : null}
      {canReview ? <>
        <Action label="Approve completion" onPress={() => begin('approve')} testID="completion-approve" />
        <TextAction label="Request changes" onPress={() => begin('return')} testID="completion-return" />
      </> : null}
    </>}
  </View>;
}

export function CompletionTimeline({ completion }: { completion: TaskCompletion }) {
  const styles = useStyles();
  const type = useTypography();
  const events: [string, CompletionEvent | null][] = [
    ['Assignee submitted', completion.submitted],
    ['Team Lead approved', completion.leadApproval],
    ['Reporting Manager approved', completion.managerApproval],
    ['Changes requested', completion.returned],
  ];
  return <Phase key={completion.revision} shift={8}>
    <Text style={completion.stage === 'COMPLETED' ? styles.success : styles.status}
      accessibilityLiveRegion="polite">{completionLabel(completion)}</Text>
    {completion.managerRequired ? <Text style={type.caption}>Admin escalation · Reporting Manager approval required</Text> : null}
    {events.map(([label, event]) => event ? <View key={label} style={styles.event}>
      <Text style={type.body}>{label} · {event.by}</Text>
      <Text style={type.caption}>{new Date(event.at).toLocaleString()}</Text>
      {event.note ? <Text style={type.body}>{event.note}</Text> : null}
    </View> : null)}
  </Phase>;
}

const useStyles = createThemedStyles((color) => ({
  panel: { gap: 10, padding: 14, backgroundColor: color.base, borderRadius: 12, borderWidth: 1, borderColor: color.edge },
  title: { color: color.text, fontSize: 17, fontWeight: '600' },
  status: { color: color.blue, fontSize: 15, fontWeight: '600' },
  success: { color: color.success, fontSize: 15, fontWeight: '600' },
  event: { gap: 3, paddingTop: 8, borderTopWidth: 1, borderTopColor: color.edge },
}));
