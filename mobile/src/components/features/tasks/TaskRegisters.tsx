import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import { teamAccess } from '../../../domain/projects/team-contract';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import type { ActivityFilter, TaskRegisterItem } from '../../../domain/tasks/task-register';
import { FormMessage, Phase, TextAction } from '../../reusable/Access';
import { Action, DetailRecord, useTypography } from '../../reusable/Primitives';
import { assignmentError, TaskAssignmentForm, type PreparedDaywise } from './TaskAssignmentForm';
import { WorkspaceTabs } from '../../reusable/Workspace';

function useTaskAction() {
  const { state, expire } = useSession();
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => pending.current?.abort(), []);

  async function run(operation: (client: NonNullable<typeof authClient>, grant: Grant, signal: AbortSignal) => Promise<void>,
    describe: (failure: unknown) => string) {
    if (!authClient || state.kind !== 'active' || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true); setError('');
    try { await operation(authClient, state.grant, request.signal); }
    catch (failure) {
      if (!request.signal.aborted) {
        if (failure instanceof AuthError && failure.code === 'expired') expire(state.grant.sessionToken);
        else setError(describe(failure));
      }
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

export function BulkDaywiseForm({ id, close, done }: { id: number; close: () => void; done: (count: number) => void }) {
  const type = useTypography();
  const [items, setItems] = useState<PreparedDaywise[]>([]);
  const [drafting, setDrafting] = useState(true);
  const [requestKey, setRequestKey] = useState(submissionKey);
  const [retry, setRetry] = useState(false);
  const { busy, error, setError, run } = useTaskAction();
  if (drafting) return <Phase key="draft" shift={14}>
    <Text style={type.body}>Task {items.length + 1} of this batch</Text>
    <TaskAssignmentForm target={{ kind: 'project', id, stage: (item) => { setItems((current) => [...current, item]); setDrafting(false); } }}
      cancel={() => items.length ? setDrafting(false) : close()} cancelLabel={items.length ? 'Back to batch' : 'Cancel'} />
  </Phase>;
  return <Phase key="review" shift={-12}>
    <Text accessibilityRole="header" style={type.body}>{items.length} prepared {items.length === 1 ? 'task' : 'tasks'}</Text>
    {items.map(({ draft, person }, index) => <View key={index}>
      <DetailRecord rows={[[draft.module, person], ['Schedule', draft.start + ' to ' + draft.due], ['Weight', draft.weight + '%']]} />
      <TextAction label={`Remove task ${index + 1}`} disabled={busy || retry} onPress={() => { setItems((current) => current.filter((_, row) => row !== index)); setError(''); }} />
    </View>)}
    {error ? <FormMessage message={error} /> : null}
    {items.length < 20 ? <TextAction label="Add another task" disabled={busy || retry} onPress={() => { setError(''); setDrafting(true); }} /> : null}
    {items.length >= 2 ? <Action label={busy ? 'Creating tasks…' : retry ? 'Confirm previous submission' : `Create ${items.length} tasks`} testID="submit-daywise-batch" busy={busy} onPress={() => void run(
      async (client, grant, signal) => {
        const ids = await client.createDaywiseBatch(grant, id, items.map(({ draft }) => draft), requestKey, signal);
        if (!signal.aborted) done(ids.length);
      }, (failure) => {
        const code = failure instanceof AuthError ? failure.code : undefined;
        const uncertain = !code || ['transport', 'bad-response', 'unavailable'].includes(code);
        setRetry(uncertain);
        if (!uncertain) setRequestKey(submissionKey());
        return uncertain ? 'The submission may have saved. Confirm the same batch before editing it.' : assignmentError(failure);
      })} /> : <Text style={type.caption}>Add at least two tasks to submit a batch.</Text>}
    <TextAction label={retry ? 'Leave batch' : 'Cancel batch'} disabled={busy} onPress={close} />
  </Phase>;
}

export function TaskHistoryPages({ back, older, busy = false }: { back?: () => void; older?: () => void; busy?: boolean }) {
  return back || older ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
    {back ? <TextAction label="Newer" disabled={busy} onPress={back} /> : null}
    {older ? <TextAction label="Older" disabled={busy} onPress={older} /> : null}
  </View> : null;
}

function registerError(error: unknown) {
  const code = error instanceof AuthError ? error.code : null;
  if (code === 'task-activity-conflict') return 'This activity changed. Refresh the list and select the tasks again.';
  if (code === 'forbidden' || code === 'not-found') return 'This activity is unavailable to your account.';
  return 'Couldn’t confirm the request. Try again.';
}

export function TaskRegister({ project, close }: {
  project?: { id: number; function: string; responsibility: string }; close?: () => void;
}) {
  const type = useTypography();
  const { state } = useSession();
  const grants = state.kind === 'active' ? state.session.identity.capabilities : [];
  const [filter, setFilter] = useState(0);
  const [pages, setPages] = useState<number[]>([]);
  const [create, setCreate] = useState(false);
  const [selection, setSelection] = useState<TaskRegisterItem[]>([]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const { busy, error, setError, run } = useTaskAction();
  const before = pages.at(-1);
  const filters = ['today', 'revised', 'deleted'] as const;
  const kind: ActivityFilter = filters[filter];
  const projectId = project?.id;
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    return projectId ? authClient.projectMainTasks(grant, projectId, before, signal)
      : authClient.taskActivity(grant, kind, before, signal);
  }, [before, kind, projectId]);
  const { result, reload } = useProtectedRead(read);
  const data = result.kind === 'ready' ? result.data : null;
  const canArchive = !project && grants.includes('tasks.activity.archive');
  const canCreate = project && grants.includes('tasks.main.create') && grants.includes(teamAccess.project);
  const currentSelection = data ? selection.filter((item) => data.items.some((row) => row.id === item.id && row.archiveRevision === item.archiveRevision)) : [];
  function clearSelection() { setSelection([]); setConfirm(null); setError(''); }
  function refresh() { clearSelection(); setPages([]); reload(); }

  if (create && canCreate) return <Phase key="create" shift={16}>
    <Text accessibilityRole="header" style={type.body}>Create main task</Text>
    <Text style={type.caption}>{project.function} · {project.responsibility}</Text>
    <TaskAssignmentForm target={{ kind: 'main', id: project.id, classification: { function: project.function, responsibility: project.responsibility } }}
      cancel={() => setCreate(false)} onDone={(id) => { setCreate(false); setNotice(`Main task M-${id} created.`); refresh(); }} />
  </Phase>;
  return <Phase key="register">
    {close ? <TextAction icon="back" label={project ? 'Back to project' : 'Back to My work'} disabled={busy} onPress={close} /> : null}
    <Text accessibilityRole="header" style={type.body}>{project ? 'Main tasks' : 'Task activity'}</Text>
    {!project ? <WorkspaceTabs labels={['Today', 'Revised', 'Deleted']} index={filter} onSelect={(index) => {
      if (busy || filter === index) return;
      setFilter(index); setPages([]); clearSelection(); setNotice('');
    }} /> : null}
    {canCreate ? <Action label="Create main task" testID="open-create-main" secondary onPress={() => { setNotice(''); setCreate(true); }} /> : null}
    {notice ? <Text accessibilityLiveRegion="polite" style={type.body}>{notice}</Text> : null}
    {error ? <FormMessage message={error} /> : null}
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading activity…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={registerError(result.code ? new AuthError(result.code) : null)} />
      {result.code !== 'forbidden' ? <TextAction label="Try again" onPress={refresh} /> : null}
    </> : null}
    {confirm && canArchive ? <Phase key="confirm" shift={12}>
      <Text style={type.body}>Remove these tasks from active work? Their audit records will remain available.</Text>
      <DetailRecord rows={selection.map((item) => [`T-${item.taskId}`, item.title, item.id] as const)} />
      {currentSelection.length === selection.length ? <Action label={busy ? 'Removing tasks…' : 'Confirm removal'} busy={busy} onPress={() => void run(
        async (client, grant, signal) => {
          await client.archiveTaskActivity(grant, currentSelection.map((item) => ({ id: item.taskId, revision: item.archiveRevision! })), confirm, signal);
          if (!signal.aborted) { refresh(); setNotice('Selected tasks removed from active work.'); }
        }, registerError)} /> : <FormMessage message="Refresh the list to review the current selection." />}
      <TextAction label="Cancel" disabled={busy} onPress={clearSelection} />
      <TextAction label="Refresh activity" disabled={busy} onPress={refresh} />
    </Phase> : null}
    {!confirm && canArchive && currentSelection.length ? <Action label={`Remove selected (${currentSelection.length})`} secondary
      onPress={() => setConfirm(submissionKey())} /> : null}
    {!confirm && data ? <Phase key={kind + ':' + (before ?? 'first')} shift={10}>
      {data.items.length ? data.items.map((item) => {
        const selected = currentSelection.some(({ id }) => id === item.id);
        return <View key={item.id}>
          <DetailRecord rows={[
            [`${project ? 'M' : 'T'}-${item.taskId}`, item.title], ['Status', item.status],
            ...(item.actor ? [[project ? 'Assignee' : 'By', item.actor] as const] : []), ...(item.date ? [[project ? 'Due' : 'Date', item.date] as const] : []),
            ...(item.detail ? [['Details', item.detail] as const] : []),
          ]} />
          {canArchive && item.archiveRevision ? <TextAction label={selected ? 'Deselect task' : 'Select task to remove'}
            accessibilityLabel={`${selected ? 'Deselect' : 'Select'} ${item.title}`} onPress={() => setSelection((rows) =>
              selected ? rows.filter(({ id }) => id !== item.id) : [...rows, item])} /> : null}
        </View>;
      }) : <Text style={type.caption}>{project ? 'No main tasks are linked to this project.' : 'No activity matches this view.'}</Text>}
      <TaskHistoryPages back={pages.length ? () => { clearSelection(); setPages((items) => items.slice(0, -1)); } : undefined}
        older={data.next ? () => { clearSelection(); setPages((items) => items.at(-1) === data.next ? items : [...items, data.next!]); } : undefined} />
    </Phase> : null}
  </Phase>;
}
