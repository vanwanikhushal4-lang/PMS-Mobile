import { usePreventRemove } from 'expo-router';
import { useCallback, useState } from 'react';
import { Keyboard, Text, View } from 'react-native';
import { isAdminKey, validateAdminFields, type AdminAction, type AdminDetail, type AdminDiagnostic, type AdminResource,
  type AdminRole, type AdminSimulationResult, type AdminValues } from '../../../domain/future/admin-contract';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import type { DeskChoice } from '../../../domain/helpdesk/helpdesk-contract';
import { Field, FormMessage, Phase, SearchField, TextAction } from '../../reusable/Access';
import { Action, DetailRecord, useTypography } from '../../reusable/Primitives';
import { useSalesOperation } from '../sales/SalesControls';
import { DeskChoices } from '../helpdesk/TicketForms';
import { DeskReadError, deskDate } from '../helpdesk/TicketRecord';

const verbs: Record<AdminAction, string> = {
  create: 'Create record', update: 'Save changes', enable: 'Enable record', disable: 'Disable record', delete: 'Delete record',
};
export function AdminEditor({ resource, item, operation, role, cancel, saved }: {
  resource: AdminResource; item?: AdminDetail; operation: AdminAction; role?: AdminRole;
  cancel: () => void; saved: (item: AdminDetail) => void;
}) {
  const type = useTypography();
  const save = useSalesOperation();
  const [requestKey] = useState(submissionKey);
  const [code, setCode] = useState(item?.code ?? '');
  const [values, setValues] = useState<AdminValues>(item?.fields ?? {});
  const [reason, setReason] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Record<string, DeskChoice>>({});
  const editing = operation === 'create' || operation === 'update';
  const read = useCallback((grant: Grant, signal: AbortSignal) => editing
    ? authClient?.adminFields(grant, resource.key, item?.id, role, signal, query || undefined) ?? Promise.reject(new AuthError('unavailable'))
    : Promise.resolve([]), [editing, item?.id, query, resource.key, role]);
  const { result, reload } = useProtectedRead(read);
  const fields = result.kind === 'ready' ? result.data.map((field) => {
    const choice = picked[field.key];
    return choice && !field.options.some(({ id }) => id === choice.id) ? { ...field, options: [choice, ...field.options] } : field;
  }) : [];
  const locked = save.busy || !!save.problem;
  usePreventRemove(save.busy || save.problem === 'retry');
  function submit() {
    if (!authClient || save.busy || save.problem === 'stale' || result.kind !== 'ready') return;
    const problem = operation === 'create' && !isAdminKey(code.trim()) ? 'Enter a code with lowercase letters, numbers or hyphens.'
      : editing ? validateAdminFields(fields, values) : '';
    if (problem) { save.setMessage(problem); return; }
    const filtered = editing ? Object.fromEntries(fields.flatMap(({ key }) => values[key]?.trim() ? [[key, values[key].trim()]] : [])) : undefined;
    void save.run((grant, signal) => authClient!.adminWrite(grant, {
      resource: resource.key, operation, requestKey, code: operation === 'create' ? code.trim() : undefined,
      id: item?.id, revision: item?.revision, fields: filtered, reason: reason.trim() || undefined,
    }, role, signal), saved, true);
  }
  return <Phase shift={18}>
    <TextAction icon="back" label={save.problem === 'stale' || save.problem === 'retry' ? 'Check the saved record' : 'Cancel'}
      disabled={save.busy} onPress={cancel} />
    <Text accessibilityRole="header" style={type.title}>{verbs[operation]}</Text>
    <Text style={type.caption}>{item ? item.name + ' · ' + resource.label : resource.label}</Text>
    {editing && operation === 'create' ? <Field label="Code" value={code} onChangeText={setCode} autoCapitalize="none"
      editable={!locked} maxLength={64} testID="admin-create-code" /> : null}
    {result.kind === 'loading' ? <Text style={type.caption}>Loading fields…</Text> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {editing && !locked && (search || query || fields.some(({ options }) => options.length > 20)) ? <SearchField
      label="Find a choice" placeholder="Option name or code" value={search} onChange={setSearch} testID="admin-options-search"
      onSubmit={() => { Keyboard.dismiss(); setQuery(search.trim()); }}
      onClear={search || query ? () => { setSearch(''); setQuery(''); } : undefined} /> : null}
    {fields.map((field) => field.type === 'choice' ? <DeskChoices key={field.key}
      label={field.required ? field.label : field.label + ' (optional)'} prefix={'admin-field-' + field.key}
      options={field.options} selected={values[field.key]} disabled={locked} onSelect={(choice) => {
        setPicked((old) => ({ ...old, [field.key]: choice }));
        setValues((old) => ({ ...old, [field.key]: !field.required && old[field.key] === choice.id ? '' : choice.id }));
      }} /> : <Field key={field.key} label={field.required ? field.label : field.label + ' (optional)'}
      value={values[field.key] ?? ''} onChangeText={(value) => setValues((old) => ({ ...old, [field.key]: value }))}
      editable={!locked} multiline={field.type === 'long'} maxLength={field.type === 'long' ? 4096 : 160}
      keyboardType={field.type === 'number' ? 'decimal-pad' : 'default'} testID={'admin-field-' + field.key} />)}
    {!editing ? <>
      <Text style={type.body}>{operation === 'delete' ? 'Delete this record from Administration.'
        : operation === 'disable' ? 'Remove this record from new selections. Existing records keep their history.'
          : 'Make this record available to authorized workflows.'}</Text>
      <Field label="Reason (optional)" value={reason} onChangeText={setReason} editable={!locked} maxLength={300} />
    </> : null}
    {save.message ? <FormMessage message={save.message} /> : null}
    {save.problem !== 'stale' ? <Action label={save.problem === 'retry' ? 'Retry same change' : verbs[operation]}
      busy={save.busy || result.kind !== 'ready'} testID="admin-submit" onPress={submit} /> : null}
  </Phase>;
}

export function AdminSimulation({ item, role, back }: { item: AdminDetail; role?: AdminRole; back: () => void }) {
  const type = useTypography();
  const task = useSalesOperation();
  const [start, setStart] = useState(role ? '2026-11-20T16:30:00Z' : '');
  const [holdUntil, setHold] = useState('');
  const [asOf, setAsOf] = useState('');
  const [resolvedAt, setResolved] = useState('');
  const [result, setResult] = useState<AdminSimulationResult>();
  const format = (value: string | null) => value ? deskDate(value) + ' · ' + value : 'Unavailable';
  function simulate() {
    if (!authClient) return;
    setResult(undefined);
    void task.run((grant, signal) => authClient!.adminSimulate(grant, { resource: item.resource, id: item.id,
      start: start.trim(), holdUntil: holdUntil.trim() || undefined, asOf: asOf.trim() || undefined,
      resolvedAt: resolvedAt.trim() || undefined }, role, signal), setResult);
  }
  return <Phase shift={16}>
    <TextAction icon="back" label="Back to policy" onPress={back} />
    <Text accessibilityRole="header" style={type.title}>Test service targets</Text>
    <Text style={type.body}>Enter ISO timestamps with a time zone, such as 2026-11-20T16:30:00Z.</Text>
    <Field label="Start time" value={start} onChangeText={setStart} editable={!task.busy} maxLength={40} testID="admin-sla-start" />
    <Field label="Initial hold until (optional)" value={holdUntil} onChangeText={setHold} editable={!task.busy} maxLength={40} testID="admin-sla-hold" />
    <Field label="Evaluate at (optional)" value={asOf} onChangeText={setAsOf} editable={!task.busy} maxLength={40} testID="admin-sla-asof" />
    <Field label="Resolved at (optional)" value={resolvedAt} onChangeText={setResolved} editable={!task.busy} maxLength={40} />
    <Action label="Calculate targets" busy={task.busy} onPress={simulate} testID="admin-sla-simulate" />
    {task.message ? <FormMessage message={task.message} /> : null}
    {result ? <Phase shift={9}>
      <DetailRecord rows={[
        ['Policy', result.policy], ['Response', format(result.responseAt)], ['Resolution', format(result.resolutionAt)],
      ]} />
      {result.actions.length ? result.actions.map((action, index) => <Text key={index} style={type.body}>{action}</Text>)
        : <Text style={type.caption}>No actions would run at the selected time.</Text>}
    </Phase> : null}
  </Phase>;
}

export function AdminIntegrationTest({ item, role }: { item: AdminDetail; role?: AdminRole }) {
  const type = useTypography();
  const operation = useSalesOperation();
  const [requestKey, setRequestKey] = useState(submissionKey);
  const [result, setResult] = useState<AdminDiagnostic>();
  function test() {
    if (!authClient) return;
    setResult(undefined);
    void operation.run((grant, signal) => authClient!.adminIntegrationTest(grant, item.id, item.revision, requestKey, role, signal),
      (data) => { setResult(data); setRequestKey(submissionKey()); }, true);
  }
  return <View>
    <TextAction label={operation.problem === 'retry' ? 'Retry same connection test' : 'Test staging connection'}
      disabled={operation.busy || operation.problem === 'stale'} onPress={test} testID="admin-integration-test" material="glass" />
    {operation.message ? <FormMessage message={operation.message} /> : null}
    {result ? <Phase shift={9}>
      <Text accessibilityLiveRegion="polite" style={type.body}>{result.outcome === 'passed' ? 'Connection passed' : 'Connection failed'}</Text>
      <Text style={type.caption}>{result.summary} · {deskDate(result.at)}</Text>
    </Phase> : null}
  </View>;
}
