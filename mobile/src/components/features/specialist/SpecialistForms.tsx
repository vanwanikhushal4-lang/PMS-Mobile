import { getDocumentAsync, type DocumentPickerAsset } from 'expo-document-picker';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { selectedFile, uploadSpecialistFile } from '../../../services/files/file-transfer';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import { specialistActions, specialistFields, specialistLabels, validComplianceFilename, validSpecialistDate, type SpecialistActionOption,
  type SpecialistChange, type SpecialistDetail, type SpecialistKind, type SpecialistRole } from '../../../domain/future/specialist-contract';

import { Field, FormMessage, Phase, SearchField, TextAction } from '../../reusable/Access';
import { Action, useTypography } from '../../reusable/Primitives';
import { createThemedStyles } from '../../../theme/theme';

type FormProps = { role?: SpecialistRole; cancel: () => void; onSaved: (data: SpecialistDetail) => void };

export function specialistError(code?: AuthError['code']) {
  switch (code) {
    case 'forbidden': return 'Your account doesn’t have permission for this action.';
    case 'not-found': return 'This record or file is no longer available to you.';
    case 'invalid-specialist': return 'Check the fields and any required file, then try again.';
    case 'specialist-conflict': return 'This record changed. Reload it before making another change.';
    case 'rate-limited': return 'Too many requests. Wait a moment before trying again.';
    default: return 'Couldn’t reach Specialist work. Check your connection and try again.';
  }
}

function useSave(onSaved: FormProps['onSaved']) {
  const { state, expire } = useSession();
  const [status, setStatus] = useState<'idle' | 'saving' | 'retry' | 'stale' | 'denied'>('idle');
  const [message, setMessage] = useState('');
  const [key] = useState(submissionKey);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function save(write: (grant: Grant, signal: AbortSignal) => Promise<SpecialistDetail>) {
    if (state.kind !== 'active' || !authClient || request.current || status === 'stale' || status === 'denied') return;
    const operation = new AbortController();
    request.current = operation;
    Keyboard.dismiss();
    setStatus('saving');
    setMessage('');
    try {
      const data = await write(state.grant, operation.signal);
      if (!operation.signal.aborted) onSaved(data);
    } catch (error) {
      if (operation.signal.aborted) return;
      const code = error instanceof AuthError ? error.code : undefined;
      if (code === 'expired') { expire(state.grant.sessionToken); return; }
      if (code === 'specialist-conflict') setStatus('stale');
      else if (code === 'forbidden' || code === 'not-found') setStatus('denied');
      else if (code === 'invalid-specialist') setStatus('idle');
      else setStatus('retry');
      setMessage(code && !['transport', 'unavailable', 'bad-response'].includes(code)
        ? specialistError(code) : 'The save couldn’t be confirmed. Retrying sends the same change.');
    } finally {
      if (request.current === operation) request.current = null;
    }
  }
  return { key, status, message, setMessage, save };
}

function FormFooter({ saveState, label, testID, submit, cancel, refresh }: {
  saveState: ReturnType<typeof useSave>; label: string; testID: string; submit: () => void; cancel: () => void; refresh?: () => void;
}) {
  return <>
    {saveState.message ? <FormMessage message={saveState.message} /> : null}
    {saveState.status === 'stale' || saveState.status === 'denied' ? (
      refresh ? <Action label="Reload record" icon="refresh" secondary onPress={refresh} /> : null
    ) : <Action label={saveState.status === 'retry' ? 'Retry save' : saveState.status === 'saving' ? 'Saving…' : label}
      testID={testID} busy={saveState.status === 'saving'} onPress={submit} />}
    <TextAction label="Cancel" disabled={saveState.status === 'saving'} onPress={cancel} />
  </>;
}

export function SpecialistChoice({ label, caption, selected, disabled, testID, onPress }: {
  label: string; caption?: string; selected: boolean; disabled?: boolean; testID: string; onPress: () => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  return <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} testID={testID}
    disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.choice, selected && styles.selected, pressed && styles.pressed]}>
    <Text style={[type.body, selected && styles.selectedText]}>{label}</Text>
    {caption ? <Text style={type.caption}>{caption}</Text> : null}
  </Pressable>;
}

export function SpecialistCreateForm({ kind, role, cancel, onSaved }: FormProps & { kind: SpecialistKind }) {
  const styles = useStyles();
  const type = useTypography();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [contextId, setContextId] = useState<number>();
  const [subjectId, setSubjectId] = useState<number>();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [due, setDue] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const saved = useSave(onSaved);
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient
    ? authClient.specialistOptions(grant, kind, { query, previewRole: role }, signal)
    : Promise.reject(new AuthError('unavailable')), [kind, query, role]);
  const { result, reload } = useProtectedRead(read);
  const locked = saved.status !== 'idle';
  const submit = () => {
    if (result.kind !== 'ready' || !contextId || !title.trim() || !description.trim()) {
      saved.setMessage('Choose a project or linked task and enter a title and description.');
      return;
    }
    if (due.trim() && !validSpecialistDate(due.trim())) {
      saved.setMessage('Enter the due date as YYYY-MM-DD.');
      return;
    }
    if (kind === 'internal-feedback' && (!subjectId || !/^[1-5]$/.test(fields.rating?.trim() ?? ''))) {
      saved.setMessage('Select an employee and enter a rating from 1 to 5.');
      return;
    }
    if (kind === 'client-feedback' && fields.feedbackDate?.trim() && !validSpecialistDate(fields.feedbackDate.trim())) {
      saved.setMessage('Enter the feedback date as YYYY-MM-DD.');
      return;
    }
    const values = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value.trim()]));
    void saved.save((grant, signal) => authClient!.createSpecialist(grant, {
      kind, contextId, title: title.trim(), description: description.trim(), due: due.trim() || undefined,
      fields: values, subjectId, requestKey: saved.key,
    }, role, signal));
  };
  return <Phase shift={12}>
    <Text accessibilityRole="header" style={styles.heading}>New record · {specialistLabels[kind]}</Text>
    <Text style={type.caption}>Choose a project or linked task</Text>
    {!locked ? <SearchField label="Search projects or tasks" placeholder="Customer, project, or task" testID="specialist-context-search"
      value={search} onChange={setSearch} onSubmit={() => {
        Keyboard.dismiss();
        if (query !== search.trim()) { setContextId(undefined); setSubjectId(undefined); setQuery(search.trim()); }
      }} /> : null}
    {result.kind === 'loading' ? <Text style={type.caption}>Loading options…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={specialistError(result.code)} />
      {result.code === 'forbidden' ? null : <TextAction label="Try again" onPress={reload} />}
    </> : null}
    {result.kind === 'ready' ? <>
      {result.data.contexts.length ? result.data.contexts.map((context) => <SpecialistChoice key={context.id}
        label={context.taskId ? 'Task T-' + context.taskId + ' · ' + context.project : context.project}
        caption={[context.customer, context.suite, context.tool].join(' · ')} selected={contextId === context.id}
        testID={'specialist-context-' + context.id} disabled={locked} onPress={() => setContextId(context.id)} />)
        : <Text style={type.caption}>No matching project or task.</Text>}
      {kind === 'internal-feedback' ? <View style={styles.group}>
        <Text style={type.caption}>Employee</Text>
        {result.data.subjects.map((person) => <SpecialistChoice key={person.id} label={person.label} caption={person.role}
          selected={subjectId === person.id} testID={'specialist-subject-' + person.id} disabled={locked} onPress={() => setSubjectId(person.id)} />)}
      </View> : null}
      <Field label="Title" value={title} onChangeText={setTitle} maxLength={500} editable={!locked} testID="specialist-title" />
      <Field label="Description" value={description} onChangeText={setDescription} maxLength={16384} multiline editable={!locked} testID="specialist-description" />
      {!kind.endsWith('feedback') ? <Field label="Due date (optional)" value={due} onChangeText={setDue} maxLength={10}
        placeholder="YYYY-MM-DD" editable={!locked} testID="specialist-create-due" /> : null}
      {specialistFields[kind].map(([key, label]) => <Field key={key} label={label} value={fields[key] ?? ''}
        onChangeText={(value) => setFields((old) => ({ ...old, [key]: value }))} maxLength={key === 'rating' ? 1 : key === 'feedbackDate' ? 10 : 4096}
        multiline={['suggestions', 'requirement', 'response', 'resolution', 'clientResponse', 'impact'].includes(key)}
        keyboardType={key === 'rating' ? 'number-pad' : 'default'} placeholder={key === 'feedbackDate' ? 'YYYY-MM-DD' : undefined}
        editable={!locked} testID={'specialist-field-' + key} />)}
    </> : null}
    {result.kind === 'ready' ? <FormFooter saveState={saved} label="Create record" testID="specialist-submit-create" submit={submit} cancel={cancel} />
      : <TextAction label="Cancel" onPress={cancel} />}
  </Phase>;
}

export function SpecialistActionForm({ detail, option, role, cancel, onSaved, refresh }: FormProps & {
  detail: SpecialistDetail; option: SpecialistActionOption; refresh: () => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const [candidateId, setCandidateId] = useState<number>();
  const [note, setNote] = useState('');
  const [start, setStart] = useState('');
  const [due, setDue] = useState('');
  const [file, setFile] = useState<DocumentPickerAsset>();
  const [picking, setPicking] = useState(false);
  const picker = useRef(false);
  const saved = useSave(onSaved);
  const locked = saved.status !== 'idle' || picking;
  async function pick() {
    if (picker.current || locked) return;
    picker.current = true;
    setPicking(true);
    try {
      const selection = await getDocumentAsync({ copyToCacheDirectory: true, base64: false });
      if (selection.canceled) return;
      const asset = selection.assets[0];
      selectedFile(asset);
      if (option.action === 'upload-sheet' && !validComplianceFilename(asset.name)) {
        saved.setMessage('Choose an XLSX compliance sheet.');
        return;
      }
      setFile(asset);
      saved.setMessage('');
    } catch {
      saved.setMessage('Choose a readable file between 1 byte and 10 MB with a valid filename.');
    } finally { picker.current = false; setPicking(false); }
  }
  function submit() {
    if (picker.current) return;
    if (option.candidates.length && !candidateId) { saved.setMessage('Choose a person.'); return; }
    if (option.note === 'required' && !note.trim()) { saved.setMessage('Enter a note.'); return; }
    if (option.dates && (!validSpecialistDate(due) || (!!start && (!validSpecialistDate(start) || start > due)))) {
      saved.setMessage('Enter a valid date as YYYY-MM-DD. The start must be on or before the due date.');
      return;
    }
    if (option.file && !file) { saved.setMessage('Choose a file to upload.'); return; }
    const draft: SpecialistChange = {
      kind: detail.kind, id: detail.id, action: option.action, revision: detail.revision, requestKey: saved.key,
      candidateId, note: note.trim() || undefined, start: start || undefined, due: due || undefined,
    };
    void saved.save((grant, signal) => file ? uploadSpecialistFile(grant, draft, file, role, signal)
      : authClient!.applySpecialist(grant, draft, role, signal));
  }
  return <Phase shift={12}>
    <Text accessibilityRole="header" style={styles.heading}>{specialistActions[option.action]}</Text>
    {option.candidates.map((person) => <SpecialistChoice key={person.id} label={person.label} caption={person.role}
      selected={candidateId === person.id} disabled={locked} testID={'specialist-person-' + person.id} onPress={() => setCandidateId(person.id)} />)}
    {option.note !== 'none' ? <Field label={option.note === 'required' ? 'Note' : 'Note (optional)'} multiline value={note} onChangeText={setNote}
      maxLength={4096} editable={!locked} testID="specialist-note" /> : null}
    {option.dates ? <>
      {option.action !== 'follow-up' ? <Field label="Start date (optional)" value={start} onChangeText={setStart}
        placeholder="YYYY-MM-DD" maxLength={10} editable={!locked} testID="specialist-start" /> : null}
      <Field label={option.action === 'follow-up' ? 'Follow-up date' : 'Due date'} value={due} onChangeText={setDue}
        placeholder="YYYY-MM-DD" maxLength={10} editable={!locked} testID="specialist-due" />
    </> : null}
    {option.file ? <>
      <TextAction label={file ? 'Choose a different file' : 'Choose file'} disabled={locked} onPress={() => void pick()} testID="specialist-pick-file" />
      {file ? <Text style={type.caption}>{file.name}</Text> : null}
    </> : null}
    <FormFooter saveState={saved} label="Confirm" testID="specialist-submit-action" submit={submit} cancel={cancel} refresh={refresh} />
  </Phase>;
}

const useStyles = createThemedStyles((color) => ({
  heading: { color: color.text, fontSize: 20, lineHeight: 26, fontWeight: '700' },
  group: { gap: 6 },
  choice: { minHeight: 48, justifyContent: 'center', borderWidth: 1, borderColor: color.edge, borderRadius: 14,
    backgroundColor: color.panel, paddingVertical: 9, paddingHorizontal: 12 },
  selected: { backgroundColor: color.raised, borderColor: color.blue },
  selectedText: { color: color.blue, fontWeight: '700' },
  pressed: { opacity: 0.7 },
}));
