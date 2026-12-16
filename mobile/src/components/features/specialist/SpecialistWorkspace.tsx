import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import { specialistActions, specialistCapability, specialistFields, specialistKinds, specialistLabels, specialistQueueLabels,
  specialistQueues, specialistRoleLabels, specialistRoles, type SpecialistAction, type SpecialistAsset, type SpecialistDetail,
  type SpecialistKind, type SpecialistRole } from '../../../domain/future/specialist-contract';
import { openComplianceTemplate, openSpecialistFile } from '../../../services/files/file-transfer';
import { FormMessage, Phase, SearchField, TextAction } from '../../reusable/Access';
import { Action, DetailRecord, useTypography } from '../../reusable/Primitives';
import { SpecialistActionForm, SpecialistChoice, SpecialistCreateForm, specialistError } from './SpecialistForms';
import { WorkspaceTabs } from '../../reusable/Workspace';
import { createThemedStyles } from '../../../theme/theme';

export function SpecialistWorkspace({ capabilities, close }: { capabilities: readonly string[]; close?: () => void }) {
  const styles = useStyles();
  const type = useTypography();
  const kinds = specialistKinds.filter((kind) => capabilities.includes(specialistCapability(kind, 'read')));
  const [selected, setSelected] = useState<SpecialistKind>(kinds[0]);
  const [role, setRole] = useState<SpecialistRole>('manager');
  const [direction, setDirection] = useState(0);
  const kind = kinds.includes(selected) ? selected : kinds[0];
  if (!kind) return null;
  return <Phase>
    {close ? <TextAction label="General work" material="glass" testID="close-specialist" onPress={close} /> : null}
    <View style={styles.selections}>
      {kinds.map((item, index) => <SpecialistChoice key={item} label={specialistLabels[item]}
        selected={item === kind} testID={'specialist-kind-' + item}
        onPress={() => {
          setDirection(index > kinds.indexOf(kind) ? 14 : -14);
          setSelected(item);
        }} />)}
    </View>
    {false ? <View style={styles.group}>
      <Text style={type.caption}>Preview role</Text>
      <View style={styles.selections}>
        {specialistRoles.map((item, index) => <SpecialistChoice key={item} label={specialistRoleLabels[index]}
          selected={item === role} testID={'specialist-role-' + item} onPress={() => setRole(item)} />)}
      </View>
    </View> : null}
    <Phase key={kind} shift={direction}>
      <SpecialistQueue kind={kind} role={undefined}
        canCreate={capabilities.includes(specialistCapability(kind, 'create'))}
        canDownloadTemplate={capabilities.includes('specialist.compliance.template')} />
    </Phase>
  </Phase>;
}

type QueueProps = { kind: SpecialistKind; role?: SpecialistRole; canCreate: boolean; canDownloadTemplate: boolean };
function SpecialistQueue({ kind, role, canCreate, canDownloadTemplate }: QueueProps) {
  const styles = useStyles();
  const type = useTypography();
  const [index, setIndex] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [cursors, setCursors] = useState<number[]>([]);
  const [screen, setScreen] = useState<{ type: 'queue' } | { type: 'new' } | { type: 'detail'; id: number }>({ type: 'queue' });
  const [confirmation, setConfirmation] = useState<{ text: string; role?: SpecialistRole }>();
  const queue = specialistQueues[index];
  const before = cursors.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient
    ? authClient.specialistList(grant, kind, queue, { query, before, previewRole: role }, signal)
    : Promise.reject(new AuthError('unavailable')), [kind, queue, query, before, role]);
  const { result, reload } = useProtectedRead(read);
  const next = result.kind === 'ready' ? result.data.next : null;
  const back = () => { setScreen({ type: 'queue' }); reload(); };
  if (screen.type === 'new' && canCreate) return <SpecialistCreateForm key={role ?? 'live'} kind={kind} role={role} cancel={back}
    onSaved={(detail) => {
      setConfirmation({ text: detail.reference + ' created', role });
      setScreen({ type: 'detail', id: detail.id });
      reload();
    }} />;
  return <>
    {confirmation?.role === role && confirmation ? <Phase><Text accessibilityLiveRegion="polite" style={styles.success}>{confirmation.text}</Text></Phase> : null}
    {screen.type === 'detail' ? <SpecialistRecord key={String(role) + '-' + screen.id} kind={kind} id={screen.id}
      role={role} back={back} onSaved={(detail, action) => {
        setConfirmation({ text: detail.reference + ' updated · ' + specialistActions[action], role });
        reload();
      }} /> : <>
      {canCreate ? <Action secondary label="Create record" testID="specialist-open-create" onPress={() => {
        setConfirmation(undefined); setScreen({ type: 'new' });
      }} /> : null}
      {kind === 'compliance' && canDownloadTemplate ? <SpecialistFiles kind={kind} files={[]} /> : null}
      <SearchField label="Search specialist records" placeholder="Reference, customer, or owner" testID="specialist-search"
        value={search} onChange={setSearch} onSubmit={() => { Keyboard.dismiss(); setQuery(search.trim()); setCursors([]); }}
        onClear={search || query ? () => { setSearch(''); setQuery(''); setCursors([]); } : undefined} />
      <WorkspaceTabs labels={specialistQueueLabels} index={index} onSelect={(position) => {
        if (position !== index) { setIndex(position); setCursors([]); setConfirmation(undefined); }
      }} />
      {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading records…</Text> : null}
      {result.kind === 'error' ? <>
        <FormMessage message={specialistError(result.code)} />
        {result.code === 'forbidden' ? null : <TextAction label="Try again" onPress={reload} />}
      </> : null}
      {result.kind === 'ready' ? <Phase key={queue + '-' + (before ?? 'first')} shift={index ? 10 : 0}>
        <Text accessibilityLiveRegion="polite" style={type.caption}>
          {result.data.counts[queue]} {result.data.counts[queue] === 1 ? 'record' : 'records'}
        </Text>
        {result.data.items.length ? <View style={styles.group}>
          {result.data.items.map((record) => <Pressable key={record.id} accessibilityRole="button" testID={'specialist-record-' + record.id}
            onPress={() => {
              setConfirmation(undefined);
              setScreen({ type: 'detail', id: record.id });
            }} style={({ pressed }) => [styles.record, pressed && styles.pressed]}>
            <View style={styles.refLine}><Text style={type.eyebrow}>{record.reference}</Text><Text style={type.eyebrow}>{record.status}</Text></View>
            <Text style={styles.title}>{record.title}</Text>
            <Text style={type.caption}>{record.context.customer} · {record.context.project}</Text>
            {record.owner || record.due ? <Text style={type.caption}>{[record.owner, record.due].filter(Boolean).join(' · ')}</Text> : null}
          </Pressable>)}
        </View> : <Text style={type.body}>{query ? 'No records match this search.' : 'This queue is empty.'}</Text>}
        {before || next ? <View style={styles.selections}>
          {before ? <TextAction label="Previous page" onPress={() => setCursors((pages) => pages.slice(0, -1))} /> : null}
          {next ? <TextAction label="Next page" onPress={() => setCursors((pages) => [...pages, next])} /> : null}
        </View> : null}
      </Phase> : null}
    </>}
  </>;
}

function SpecialistRecord({ kind, id, role, back, onSaved }: {
  kind: SpecialistKind; id: number; role?: SpecialistRole; back: () => void;
  onSaved: (detail: SpecialistDetail, action: SpecialistAction) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const [action, setAction] = useState<SpecialistAction>();
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient
    ? authClient.specialistDetail(grant, kind, id, role, signal)
    : Promise.reject(new AuthError('unavailable')), [kind, id, role]);
  const { result, reload } = useProtectedRead(read);
  const record = result.kind === 'ready' ? result.data : null;
  const option = record?.actions.find((entry) => entry.action === action);
  const refresh = () => { setAction(undefined); reload(); };
  if (record && option) return <SpecialistActionForm key={option.action} detail={record} option={option} role={role}
    cancel={refresh} refresh={refresh} onSaved={(saved) => {
      refresh();
      onSaved(saved, option.action);
    }} />;
  return <Phase shift={16}>
    <TextAction icon="back" label="Back to records" testID="specialist-back" onPress={back} />
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading record…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={specialistError(result.code)} />
      {['forbidden', 'not-found'].includes(result.code ?? '') ? null : <TextAction label="Try again" onPress={reload} />}
    </> : null}
    {record ? <Phase key={record.revision}>
      <View style={styles.group}>
        <View style={styles.refLine}><Text style={type.eyebrow}>{record.reference}</Text><Text style={type.eyebrow}>{record.status}</Text></View>
        <Text accessibilityRole="header" style={styles.heading}>{record.title}</Text>
        {record.description ? <Text style={type.body}>{record.description}</Text> : null}
      </View>
      {record.actions.length ? <View style={styles.selections}>
        {record.actions.map((entry) => <TextAction key={entry.action} label={specialistActions[entry.action]} material="glass"
          testID={'specialist-action-' + entry.action} onPress={() => setAction(entry.action)} />)}
      </View> : null}
      <DetailRecord rows={[
        ['Project', record.context.project], ['Customer', record.context.customer],
        ['Product suite', record.context.suite], ['Product tool', record.context.tool],
        ...(record.context.taskId ? [['Linked task', 'T-' + record.context.taskId]] as const : []),
        ['Assigned to', record.owner || 'Unassigned'], ...(record.due ? [['Due date', record.due]] as const : []),
        ...([...specialistFields[kind], ['subject', 'Employee'], ['teamLead', 'Team lead'], ['developer', 'Developer'], ['start', 'Start date'],
          ['delivery', 'Delivery note'], ['followUp', 'Follow-up note']] as const)
          .filter(([key]) => record.fields[key]).map(([key, label]) => [label, record.fields[key], key] as const),
      ]} />
      {record.proposed ? <View style={styles.group}>
        <Text accessibilityRole="header" style={styles.title}>Revised dates awaiting approval</Text>
        <DetailRecord rows={[[ 'Requested by', record.proposed.by ], ['Proposed due date', record.proposed.due],
          ...(record.proposed.start ? [['Proposed start date', record.proposed.start]] as const : []), ['Reason', record.proposed.reason]]} />
      </View> : null}
      {record.files.length ? <SpecialistFiles kind={kind} id={id} role={role} files={record.files} /> : null}
      <View style={styles.group}>
        <Text accessibilityRole="header" style={styles.title}>History</Text>
        {record.history.length ? record.history.map((entry) => <View key={entry.id} style={styles.record}>
          <Text style={styles.title}>{entry.action === 'create' ? 'Record created' : specialistActions[entry.action]}</Text>
          <Text style={type.caption}>{entry.actor} · {entry.at} · {entry.status}</Text>
          {entry.note ? <Text style={type.body}>{entry.note}</Text> : null}
        </View>) : <Text style={type.caption}>No recorded changes.</Text>}
      </View>
    </Phase> : null}
  </Phase>;
}

function SpecialistFiles({ kind, id, role, files }: { kind: SpecialistKind; id?: number; role?: SpecialistRole; files: SpecialistAsset[] }) {
  const { state, expire } = useSession();
  const styles = useStyles();
  const type = useTypography();
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function open(asset?: SpecialistAsset) {
    if (request.current || state.kind !== 'active') return;
    const operation = new AbortController();
    request.current = operation;
    setPending(true);
    setStatus('Preparing file…');
    setError('');
    const progress = (percent: number | null) => {
      if (!operation.signal.aborted && percent !== null) setStatus('Preparing file… ' + percent + '%');
    };
    const ready = () => { if (!operation.signal.aborted) setStatus(''); };
    try {
      if (asset && id) await openSpecialistFile(state.grant, role, kind, id, asset, operation.signal, progress, ready);
      else await openComplianceTemplate(state.grant, operation.signal, progress, ready);
    } catch (error) {
      if (operation.signal.aborted) return;
      const code = error instanceof AuthError ? error.code : undefined;
      if (code === 'expired') expire(state.grant.sessionToken);
      else setError(specialistError(code));
    } finally {
      request.current = null;
      if (!operation.signal.aborted) { setPending(false); setStatus(''); }
    }
  }
  return <View style={styles.group}>
    {files.length ? <>
      <Text accessibilityRole="header" style={styles.title}>Files</Text>
      {files.map((asset) => <TextAction key={asset.id} label={asset.name} disabled={pending}
        testID={'specialist-file-' + asset.id} onPress={() => void open(asset)} />)}
    </> : <TextAction label="Download compliance template" disabled={pending} onPress={() => void open()} />}
    {status ? <Text accessibilityLiveRegion="polite" style={type.caption}>{status}</Text> : null}
    {error ? <FormMessage message={error} /> : null}
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  selections: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 },
  group: { gap: 8 },
  record: { padding: 13, gap: 4, borderRadius: 14, borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel },
  pressed: { backgroundColor: color.raised },
  refLine: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 14 },
  title: { color: color.text, fontSize: 17, lineHeight: 23, fontWeight: '700' },
  heading: { color: color.text, fontSize: 24, lineHeight: 31, fontWeight: '700' },
  success: { color: color.success, fontSize: 15, lineHeight: 20, fontWeight: '700' },
}));
