import { CatalogUnavailable } from '../../reusable/CatalogPages';
import { usePreventRemove } from 'expo-router';
import { useCallback, useState } from 'react';
import { Keyboard, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { serviceActions, serviceInputProblem, visibleServiceFields, type ServiceChoice, type ServiceDetail,
  type ServiceKind, type ServiceRole, type ServiceValues } from '../../../domain/future/service-contract';
import { saveService } from '../../../services/files/file-transfer';
import { Field, FormMessage, Phase, SearchField, TextAction } from '../../reusable/Access';
import { Action, DetailRecord, useTypography } from '../../reusable/Primitives';
import { useSalesOperation } from '../sales/SalesControls';
import { DeskChoices, Evidence, useDeskAttachment } from '../helpdesk/TicketForms';

type Props = { role?: ServiceRole; cancel: () => void; onSaved: (item: ServiceDetail) => void; check?: () => void };
type Editor = { kind: ServiceKind; catalogId: string; name: string; allowBehalf: boolean; item?: ServiceDetail; option?: ServiceChoice };
const self = { id: '', label: 'Myself' };

export function ServiceEditor({ editor, role, cancel, onSaved, check }: Props & { editor: Editor }) {
  const { kind, catalogId, name, allowBehalf, item, option } = editor;
  const type = useTypography();
  const operation = useSalesOperation();
  const attachment = useDeskAttachment(operation.setMessage);
  const [requestKey] = useState(submissionKey);
  const [title, setTitle] = useState(item?.title ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [recipient, setRecipient] = useState(item?.requesterId ?? '');
  const [values, setValues] = useState<ServiceValues>(item?.editable ?? {});
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const locked = operation.busy || !!operation.problem || attachment.busy;
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    authClient?.serviceForm(grant, catalogId, { requesterId: recipient || undefined, query: query || undefined, previewRole: role }, signal)
    ?? Promise.reject(new AuthError('unavailable')), [catalogId, query, recipient, role]);
  const { result, reload } = useProtectedRead(read);
  const schema = result.kind === 'ready' && result.data.kind === kind ? result.data : null;
  const fields = schema ? visibleServiceFields(schema.fields, values) : [];
  const canAttach = schema?.canAttach && (!item || option?.file);
  function submit() {
    if (!schema || operation.busy || operation.problem === 'stale' || attachment.inPicker.current) return;
    let message = !title.trim() || !description.trim() ? 'Enter a title and description.' : serviceInputProblem(schema.fields, values);
    if (!message && kind === 'outage' && values.endsOn < values.startsOn) message = 'The outage end date must be on or after the start date.';
    if (message) { operation.setMessage(message); return; }
    const filtered = Object.fromEntries(fields.flatMap(({ key }) => values[key]?.trim() ? [[key, values[key].trim()]] : []));
    const changes = { title: title.trim(), description: description.trim(), values: filtered, requestKey };
    void operation.run((grant, signal) => saveService(grant, item && option
      ? { kind, id: item.id, revision: item.revision, action: option.action, ...changes }
      : { kind, catalogId, requesterId: recipient || undefined, ...changes }, canAttach ? attachment.asset : undefined, role, signal), onSaved, true);
  }

  return <Phase shift={18}>
    <ServiceExit operation={operation} picking={attachment.busy} cancel={cancel} />
    <Text accessibilityRole="header" style={type.title}>{name}</Text>
    {allowBehalf && !item && !locked ? <SearchField label="Find a requester" placeholder="Requester name" value={search} onChange={setSearch}
      onSubmit={() => { Keyboard.dismiss(); setQuery(search.trim()); }}
      onClear={search || query ? () => { setSearch(''); setQuery(''); } : undefined} testID="service-requester-search" /> : null}
    {result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading form…</Text> : null}
    {result.kind === 'ready' && !schema ? <CatalogUnavailable code="bad-response" onRetry={reload} /> : null}
    {result.kind === 'error' ? <CatalogUnavailable code={result.code} onRetry={reload} /> : null}
    {schema ? <>
      {allowBehalf && !item ? <DeskChoices label="Requester" prefix="service-requester"
        options={[self, ...schema.requesters]} selected={recipient} selectedLabel={recipient ? schema.requester?.label : self.label}
        disabled={locked} onSelect={({ id }) => {
          if (id === recipient) return;
          setRecipient(id);
          setValues({});
          setSearch('');
          setQuery('');
          attachment.clear();
        }} /> : null}
      {schema.requester ? <DetailRecord rows={([
        ['Requester', schema.requester.label], ['Department', schema.requester.department], ['Site', schema.requester.site],
        ['Contact', schema.requester.contact],
      ] as const).filter(([, value]) => !!value)} /> : null}
      <Field label={kind === 'outage' ? 'Outage title' : 'Request title'} value={title} onChangeText={setTitle}
        maxLength={200} editable={!locked} testID="service-form-title" />
      <Field label={kind === 'outage' ? 'Impact and current plan' : 'Description and business reason'} value={description}
        onChangeText={setDescription} multiline maxLength={4096} editable={!locked} testID="service-form-description" />
      {fields.map((field) => field.type === 'choice' ? <DeskChoices key={field.key}
        label={field.required ? field.label : field.label + ' (optional)'} prefix={'service-field-' + field.key}
        options={field.options} selected={values[field.key]} disabled={locked} onSelect={({ id }) => setValues((old) => {
          const changed = { ...old, [field.key]: old[field.key] === id && !field.required ? '' : id };
          return Object.fromEntries(visibleServiceFields(schema.fields, changed).map(({ key }) => [key, changed[key] ?? '']));
        })} /> : <Field key={field.key} label={field.required ? field.label : field.label + ' (optional)'}
        value={values[field.key] ?? ''} onChangeText={(value) => setValues((old) => ({ ...old, [field.key]: value }))}
        placeholder={field.type === 'date' ? 'YYYY-MM-DD' : undefined} keyboardType={field.type === 'number' ? 'number-pad' : 'default'}
        maxLength={field.type === 'multiline' ? 4096 : field.type === 'date' ? 10 : field.type === 'number' ? 8 : 300}
        multiline={field.type === 'multiline'} editable={!locked} testID={'service-field-' + field.key} />)}
      {canAttach ? <Evidence attachment={attachment} disabled={locked} testID="service-file-pick" /> : null}
    </> : null}
    <Submit operation={operation} ready={!!schema} picking={attachment.busy} submit={submit} cancel={cancel} check={check}
      label={item ? 'Save changes' : kind === 'outage' ? 'Schedule outage' : 'Submit request'} />
  </Phase>;
}
export function ServiceActionEditor({ item, option, role, cancel, onSaved }: Props & { item: ServiceDetail; option: ServiceChoice }) {
  const type = useTypography();
  const operation = useSalesOperation();
  const attachment = useDeskAttachment(operation.setMessage);
  const [requestKey] = useState(submissionKey);
  const [note, setNote] = useState('');
  const [person, setPerson] = useState('');
  const locked = operation.busy || !!operation.problem || attachment.busy;
  function submit() {
    if (operation.busy || operation.problem === 'stale' || attachment.inPicker.current) return;
    if (option.note === 'required' && !note.trim()) { operation.setMessage('Enter a note to continue.'); return; }
    if (option.action === 'assign' && !person) { operation.setMessage('Select an assignee.'); return; }
    void operation.run((grant, signal) => saveService(grant, { kind: item.kind, id: item.id, action: option.action,
      revision: item.revision, requestKey, note: note.trim() || undefined, candidateId: person || undefined,
    }, option.file ? attachment.asset : undefined, role, signal), onSaved, true);
  }
  return <Phase shift={16}>
    <ServiceExit operation={operation} picking={attachment.busy} cancel={cancel} />
    <Text accessibilityRole="header" style={type.title}>{serviceActions[option.action]}</Text>
    <Text style={type.caption}>{item.reference} · {item.title}</Text>
    {option.action === 'assign' ? <DeskChoices label="Assignee" prefix="service-assignee" options={option.people}
      selected={person} disabled={locked} onSelect={({ id }) => setPerson(id)} /> : null}
    {option.note !== 'none' ? <Field label={option.note === 'required' ? 'Note' : 'Note (optional)'} value={note} onChangeText={setNote}
      multiline maxLength={4000} editable={!locked} testID="service-action-note" /> : null}
    {option.file ? <Evidence attachment={attachment} disabled={locked} testID="service-file-pick" /> : null}
    <Submit operation={operation} ready picking={attachment.busy} submit={submit} cancel={cancel} label={serviceActions[option.action]} />
  </Phase>;
}
function ServiceExit({ operation, picking, cancel }: {
  operation: ReturnType<typeof useSalesOperation>; picking: boolean; cancel: () => void;
}) {
  if (operation.problem === 'retry') return null;
  return <TextAction icon={operation.problem === 'stale' ? undefined : 'close'}
    label={operation.problem === 'stale' ? 'Reload record' : 'Cancel'} disabled={picking || operation.busy} onPress={cancel} />;
}

function Submit({ operation, ready, picking, submit, cancel, label, check }: {
  operation: ReturnType<typeof useSalesOperation>; ready: boolean; picking: boolean; submit: () => void; cancel: () => void;
  label: string; check?: () => void;
}) {
  const [showRecovery, setShowRecovery] = useState(false);
  const uncertain = operation.problem === 'retry';
  usePreventRemove(operation.busy || uncertain, () => {
    if (uncertain && !operation.busy) setShowRecovery(true);
  });
  return <View>
    {operation.message ? <FormMessage message={operation.message} /> : null}
    {operation.problem !== 'stale' ? <Action label={operation.problem === 'retry' ? 'Retry same change' : operation.busy ? 'Saving…' : label}
      busy={!ready || picking || operation.busy} onPress={submit} testID="service-submit" /> : null}
    {uncertain ? <>
      <TextAction label="Check for the saved record" disabled={operation.busy} onPress={() => setShowRecovery(true)} />
      {showRecovery && !operation.busy ? <Phase shift={6}>
        <FormMessage message="The earlier save may have succeeded. Check the latest records before submitting again." />
        <TextAction label="Leave and check records" onPress={check ?? cancel} />
      </Phase> : null}
    </> : null}
  </View>;
}
