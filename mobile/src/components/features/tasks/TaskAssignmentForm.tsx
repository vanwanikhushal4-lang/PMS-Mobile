import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { isManagingDirector } from '../../../domain/auth/capabilities';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { clock24, isoTaskDay, taskDay, taskDeadline, todayTaskDay, validateAssignmentDates, type PickerTime } from '../../../domain/projects/project-schedule';
import { employeeChoiceScope } from '../../../domain/projects/team-contract';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import type { DaywiseDraft, StandaloneTask, TaskAssignee, TaskTransfer } from '../../../domain/tasks/tasks-contract';
import { AccessRail, Field, FormMessage, Phase, SearchField, TextAction } from '../../reusable/Access';
import { CatalogUnavailable, CatalogPageActions, useCatalogPages } from '../../reusable/CatalogPages';
import { Action, Icon, useTypography } from '../../reusable/Primitives';
import { WorkspaceTabs } from '../../reusable/Workspace';
import { createThemedStyles, usePalette } from '../../../theme/theme';
import { TaskDatePicker, TaskTimePicker } from './TaskSchedulePickers';

const priorities = ['Low', 'Normal', 'High', 'Immediate'] as const;
const steps = ['Assignee', 'Details', 'Schedule'];

export function assignmentError(error: unknown) {
  const code = error instanceof AuthError ? error.code : null;
  if (code === 'invalid-task-draft') return 'Check the task details, date order, and weight.';
  if (code === 'task-weight-limit') return 'This weight would take the customer, product, and function total above 100%.';
  if (code === 'candidate-unavailable') return 'This person is no longer eligible. Choose another assignee.';
  if (code === 'task-assignment-conflict') return 'This task or draft has changed. Review the latest assignment before saving.';
  if (code === 'not-found' || code === 'forbidden') return 'Your account can no longer change this assignment.';
  return 'Couldn’t confirm the assignment. Retry to check whether it was saved.';
}

export type PreparedAssignment = TaskTransfer & { person: string };
export type PreparedDaywise = { draft: DaywiseDraft; person: string };

type Target = { kind: 'project'; id: number; stage?: (item: PreparedDaywise) => void }
  | { kind: 'main'; id: number; classification: { function: string; responsibility: string } } | { kind: 'standalone'; scope: StandaloneTask }
  | { kind: 'reassign'; id: number; projectId?: number; stage?: (item: PreparedAssignment) => void };

export function TaskAssignmentForm({ target, onDone, cancel, cancelLabel = 'Cancel', progress }: {
  target: Target; onDone?: (taskId: number) => void; cancel: () => void; cancelLabel?: string;
  progress?: { labels: readonly string[]; offset: number };
}) {
  const color = usePalette();
  const styles = useStyles();
  const type = useTypography();
  const create = target.kind !== 'reassign';
  const main = target.kind === 'main' ? target.classification : null;
  const scope = target.kind === 'standalone' ? target.scope : null;
  const standalone = target.kind === 'standalone';
  const id = target.kind === 'standalone' ? 0 : target.id;
  const { state, expire } = useSession();
  const projectId = target.kind === 'reassign' ? target.projectId : scope ? undefined : id;
  const choices = employeeChoiceScope(state.kind === 'active' ? state.session.identity : null, projectId !== undefined);
  const isMd = state.kind === 'active' && isManagingDirector(state.session.identity.role);
  const [requestKey] = useState(submissionKey);
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  const pages = useCatalogPages();
  const { after } = pages;
  const [selection, setSelection] = useState<{ person: TaskAssignee; revision: string | null } | null>(null);
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState({ module: '', description: '', start: '', due: '', weight: '', priority: 1 });
  const [dueTime, setDueTime] = useState<PickerTime | null>(null);
  const [picker, setPicker] = useState<'start' | 'due' | 'time' | null>(null);
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    if (!choices) return Promise.reject(new AuthError('not-found'));
    if (projectId !== undefined) {
      return authClient.projectAssignees(grant, projectId, { taskId: create ? undefined : id, query: term || undefined, after }, signal);
    }
    const scoped = choices === 'team' ? { isMd } : undefined;
    return scope ? authClient.standaloneAssignees(grant, scope.context, term || undefined, signal, after, scoped)
      : authClient.assignees(grant, id, false, term || undefined, signal, after, scoped);
  }, [after, choices, create, id, isMd, projectId, scope, term]);
  const { result, reload } = useProtectedRead(read);

  function search(value: string) {
    Keyboard.dismiss();
    pages.reset();
    setTerm(value.trim());
    setSelection(null);
    setError('');
  }

  const dueDay = taskDay(draft.due);
  const startDay = taskDay(draft.start);
  const todayDay = todayTaskDay();
  const minStartDate = isoTaskDay(todayDay);
  const minEndDate = startDay !== null && startDay > todayDay ? draft.start : minStartDate;

  async function submit() {
    if (!authClient || state.kind !== 'active' || !choices || !selection || pending.current || picker) return;
    const fields = { module: draft.module.trim(), description: draft.description.trim(), start: draft.start.trim(), due: draft.due.trim(),
      candidate: selection.person.key };
    const dueAt = target.kind === 'project' && dueDay !== null && dueTime ? taskDeadline(dueDay, clock24(dueTime)) : null;
    const daywise = { ...fields, priority: priorities[draft.priority], weight: draft.weight.trim(), ...(dueAt ? { dueAt } : {}) };
    if (create) {
      if (!fields.module) {
        setError('Enter the module name.');
        return;
      }
      if (!main && (!/^\d{1,3}(?:\.\d{1,2})?$/.test(daywise.weight) || Number(daywise.weight) > 100)) {
        setError(standalone ? 'Enter a weightage from 0 to 100%.' : 'Enter a weight from 0 to 100%.');
        return;
      }
      const dateValidation = validateAssignmentDates(fields.start, fields.due);
      if (dateValidation === 'order') {
        setError(standalone ? 'Choose a start and end date in schedule order.' : 'Choose a start and due date in schedule order.');
        return;
      }
      if (dateValidation === 'past') {
        setError(standalone ? 'Start and end dates must be today or an upcoming date.' : 'Start and due dates must be today or an upcoming date.');
        return;
      }
      if (target.kind === 'project' && !dueAt) {
        setError(dueTime ? 'This time is unavailable on the selected date. Choose another time.' : 'Choose a due time.');
        return;
      }
      if (!fields.description) {
        setError('Enter the task description.');
        return;
      }
      if (target.kind === 'project' && target.stage) { Keyboard.dismiss(); target.stage({ draft: daywise, person: selection.person.name }); return; }
    }
    if (!create && !selection.revision) return;
    if (target.kind === 'reassign' && target.stage && selection.revision) {
      target.stage({ id, projectId, revision: selection.revision, candidate: selection.person.key, person: selection.person.name });
      return;
    }
    const { grant } = state;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    Keyboard.dismiss();
    try {
      let taskId = id;
      if (create) {
        taskId = main ? await authClient.createMainTask(grant, id, { ...fields, ...main, remark: remark.trim(), requestKey }, request.signal)
          : await authClient.createTask(grant, scope ?? id, { ...daywise, requestKey }, request.signal);
      } else if (selection.revision) {
        await authClient.reassignTask(grant, id, selection.revision, selection.person.key, request.signal, projectId);
      }
      if (!request.signal.aborted) onDone?.(taskId);
    } catch (failure) {
      if (request.signal.aborted) return;
      const code = failure instanceof AuthError ? failure.code : null;
      if (code === 'expired') expire(grant.sessionToken);
      else {
        setError(assignmentError(failure));
        if (code === 'candidate-unavailable' || code === 'task-assignment-conflict') {
          setSelection(null);
          setStep(0);
          pages.reset();
          reload();
        }
      }
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <View style={styles.content}>
    <View style={styles.navigation}>
      {create && step > 0 ? <TextAction icon="back"
        label={step === 2 ? 'Back to details' : standalone ? 'Back to module & assignee' : 'Back to assignee'}
        disabled={busy} onPress={() => {
          Keyboard.dismiss(); setPicker(null); setError(''); setStep(step - 1);
        }} /> : null}
      <TextAction icon={cancelLabel.startsWith('Back') ? 'back' : 'close'} label={cancelLabel} disabled={busy} onPress={cancel} />
    </View>
    {create ? <AccessRail labels={progress?.labels ?? steps} index={step + (progress?.offset ?? 0)} /> : null}
    {error ? <FormMessage message={error} /> : null}
    {step !== 0 && selection ? <Phase key={step} shift={14}>
      <View style={styles.selected}>
        <Icon name="profile" size={20} tint={color.blue} />
        <View style={styles.copy}>
          {standalone ? <Text style={type.caption}>Module name · {draft.module.trim()}</Text> : null}
          <Text style={type.caption}>{standalone ? 'Assign task to' : 'Assignee'}</Text>
          <Text style={styles.name}>{selection.person.name}</Text>
          {selection.person.lead ? <Text style={type.caption}>Team lead · {selection.person.lead}</Text> : null}
        </View>
        <TextAction label="Change" disabled={busy} onPress={() => { setStep(0); setPicker(null); setError(''); }} />
      </View>
      {create ? <View style={styles.fields}>
        {standalone ? <>
          <Field label="Weightage (%)" placeholder="0–100" value={draft.weight} maxLength={6} editable={!busy}
            keyboardType="decimal-pad" testID="assignment-weight" onChangeText={(weight) => setDraft({ ...draft, weight })} />
          <TaskDatePicker label="Start date" value={draft.start} min={minStartDate} testID="assignment-start" disabled={busy}
            expanded={picker === 'start'} toggle={() => setPicker(picker === 'start' ? null : 'start')}
            onSelect={(start) => { setDraft({ ...draft, start }); setPicker(null); setError(''); }} />
          <TaskDatePicker label="End date" value={draft.due} near={draft.start} min={minEndDate} testID="assignment-due" disabled={busy}
            expanded={picker === 'due'} toggle={() => setPicker(picker === 'due' ? null : 'due')}
            onSelect={(due) => { setDraft({ ...draft, due }); setPicker(null); setError(''); }} />
          <Text style={styles.label}>Priority type</Text>
          <WorkspaceTabs labels={priorities} index={draft.priority} onSelect={(priority) => {
            if (!busy) setDraft({ ...draft, priority });
          }} />
          <Field label="Description" placeholder="Enter description" value={draft.description} maxLength={255} editable={!busy}
            autoCapitalize="sentences" multiline style={styles.description} testID="assignment-description"
            onChangeText={(description) => setDraft({ ...draft, description })} />
        </> : step === 1 ? <>
          <Field label="Module name" placeholder="Enter your module name" value={draft.module} maxLength={120} editable={!busy}
            autoCapitalize="sentences" testID="assignment-title" onChangeText={(module) => setDraft({ ...draft, module })} />
          <Field label="Description" value={draft.description} maxLength={255} editable={!busy}
            autoCapitalize="sentences" multiline style={styles.description} testID="assignment-description"
            onChangeText={(description) => setDraft({ ...draft, description })} />
          {main ? <Field label="Remark" value={remark} maxLength={255} editable={!busy} testID="assignment-remark" onChangeText={setRemark} /> : <>
          <Text style={styles.label}>Priority</Text>
          <WorkspaceTabs labels={priorities} index={draft.priority} onSelect={(priority) => {
            if (!busy) setDraft({ ...draft, priority });
          }} /></>}
        </> : <>
          <TaskDatePicker label="Start date" value={draft.start} min={minStartDate} testID="assignment-start" disabled={busy}
            expanded={picker === 'start'} toggle={() => setPicker(picker === 'start' ? null : 'start')}
            onSelect={(start) => { setDraft({ ...draft, start }); setPicker(null); setError(''); }} />
          <TaskDatePicker label="Due date" value={draft.due} near={draft.start} min={minEndDate} testID="assignment-due" disabled={busy}
            expanded={picker === 'due'} toggle={() => setPicker(picker === 'due' ? null : 'due')}
            onSelect={(due) => { setDraft({ ...draft, due }); setPicker(null); setError(''); }} />
          {target.kind === 'project' ? <TaskTimePicker label={`Due time · ${Intl.DateTimeFormat().resolvedOptions().timeZone}`}
            testID="assignment-due-time" value={dueTime} disabled={busy} expanded={picker === 'time'}
            toggle={() => setPicker(picker === 'time' ? null : 'time')} cancel={() => setPicker(null)}
            onSelect={(time) => { setDueTime(time); setPicker(null); setError(''); }} /> : null}
          {!main ? <Field label="Weight (%)" placeholder="0–100" value={draft.weight} maxLength={6} editable={!busy}
            keyboardType="decimal-pad" testID="assignment-weight" onChangeText={(weight) => setDraft({ ...draft, weight })} /> : null}
        </>}
      </View> : <Text style={type.body}>Assign task T-{id} to {selection.person.name}?</Text>}
      {create && !standalone && step === 1 ? <Action label="Continue to schedule" testID="assignment-schedule" onPress={() => {
        Keyboard.dismiss();
        if (!draft.module.trim() || !draft.description.trim()) setError('Enter the module name and description.');
        else { setError(''); setStep(2); }
      }} /> : picker ? null : <Action label={busy ? 'Saving…' : main ? 'Create main task' : target.kind === 'project' ? (target.stage ? 'Add task to batch' : 'Assign task') : create ? 'Create task'
        : target.kind === 'reassign' && target.stage ? 'Add to batch' : 'Confirm reassignment'} icon="check"
        onPress={() => void submit()} busy={busy} testID="assignment-submit" />}
    </Phase> : <Phase shift={-8}>
      {standalone ? <>
        <Field label="Module name" placeholder="Enter your module name" value={draft.module} maxLength={120} editable={!busy}
          autoCapitalize="sentences" testID="assignment-title" onChangeText={(module) => {
            setDraft({ ...draft, module });
            if (error) setError('');
          }} />
        <Text style={styles.label}>Assign task to</Text>
      </> : null}
      <SearchField label="Search eligible assignees" placeholder="Name" value={query} onChange={setQuery}
        onSubmit={() => search(query)} onClear={query || term ? () => { setQuery(''); search(''); } : undefined} testID="assignment-search" />
      {result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading eligible assignees…</Text> : null}
      {result.kind === 'error' ? <>
        <CatalogUnavailable code={result.code} onRetry={reload} />
        {after ? <TextAction icon="back" label="Back to first choices" onPress={pages.reset} /> : null}
      </> : null}
      {result.kind === 'ready' ? <>
        {result.data.items.length ? <View style={styles.people}>
          {result.data.items.map((person) => <Pressable key={person.key} accessibilityRole="button"
            accessibilityState={{ selected: selection?.person.key === person.key }}
            onPress={() => { setSelection({ person, revision: result.data.revision }); setError(''); }} testID={'assignee-' + person.name}
            style={({ pressed }) => [styles.person, selection?.person.key === person.key && styles.active, pressed && styles.pressed]}>
            <View style={styles.copy}>
              <Text style={styles.name}>{person.name}</Text>
              <Text style={type.caption}>{[person.role, person.lead && 'Team lead ' + person.lead, person.manager && 'Manager ' + person.manager]
                .filter(Boolean).join(' · ')}</Text>
            </View>
            {selection?.person.key === person.key ? <Icon name="check" tint={color.blue} /> : null}
          </Pressable>)}
        </View> : <Text style={type.body}>{term ? 'No eligible assignees match your search.' : 'SCM has no eligible assignees for this work.'}</Text>}
        <CatalogPageActions pages={pages} next={result.data.next} more={result.data.hasMore}
          searchHint="Search by name to see more people." onChange={() => setSelection(null)} />
        {selection ? <Action label={standalone ? 'Continue to schedule & details' : create ? 'Continue' : 'Review reassignment'} onPress={() => {
          Keyboard.dismiss();
          if (standalone && !draft.module.trim()) {
            setError('Enter the module name.');
            return;
          }
          setError('');
          setStep(1);
        }} testID="assignment-continue" /> : null}
      </> : null}
    </Phase>}
  </View>;
}

export function TaskReassignment({ id, projectId, onDone }: { id: number; projectId?: number; onDone: () => void }) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const { state } = useSession();
  if (!employeeChoiceScope(state.kind === 'active' ? state.session.identity : null, projectId !== undefined)) return null;
  return open ? <Phase shift={14}>
    <Text accessibilityRole="header" style={styles.name}>Reassign task</Text>
    <TaskAssignmentForm target={{ kind: 'reassign', id, projectId }} cancel={() => setOpen(false)} onDone={() => { setOpen(false); onDone(); }} />
  </Phase> : <TextAction label="Reassign task" testID="open-reassign" onPress={() => setOpen(true)} />;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 16 },
  navigation: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 },
  fields: { gap: 12 },
  people: { borderRadius: 8, borderWidth: 1, borderColor: color.edge, overflow: 'hidden' },
  selected: { minHeight: 68, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 8, backgroundColor: color.accentSurface },
  person: { minHeight: 64, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.edge },
  active: { backgroundColor: color.accentPressed },
  pressed: { opacity: 0.78 },
  copy: { flex: 1, gap: 4 },
  name: { color: color.text, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  label: { color: color.text, fontSize: 14, fontWeight: '500' },
  description: { minHeight: 72, textAlignVertical: 'top' },
}));
