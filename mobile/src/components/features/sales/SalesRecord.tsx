import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import {
  licenseModes, quotePriceFields, registrationCategories, saleQuoteTypes, salesActions, salesFiles, visibleSalesFields,
  type SalesAction, type SalesAsset, type SalesDecision, type SalesDetail, type SalesFileSlot, type SalesKey, type SalesKind, type SalesRole,
} from '../../../domain/future/sales-contract';
import { openSalesFile } from '../../../services/files/file-transfer';
import { useSession } from '../../../state/session';
import { Field, FormMessage, Phase, TextAction } from '../../reusable/Access';
import { Action, DetailRecord, useTypography } from '../../reusable/Primitives';
import { salesError, SalesTotalsCard, useSalesOperation } from './SalesControls';
import { createThemedStyles } from '../../../theme/theme';

type Props = {
  target: SalesKey; role?: SalesRole; canRead: (kind: SalesKind) => boolean;
  back: () => void; open: (target: SalesKey) => void;
  onRepair: (record: SalesDetail) => void; onRevise: (record: SalesDetail) => void; onLicense: (record: SalesDetail) => void;
};
export function SalesRecord({ target, role, canRead, back, open, onRepair, onRevise, onLicense }: Props) {
  const styles = useStyles();
  const type = useTypography();
  const [decision, setDecision] = useState<SalesDecision>();
  const [confirmation, setConfirmation] = useState('');
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient
    ? authClient.salesDetail(grant, target, role, signal) : Promise.reject(new AuthError('unavailable')), [target, role]);
  const { result, reload } = useProtectedRead(read);
  const refresh = () => { setDecision(undefined); reload(); };
  const detail = result.kind === 'ready' ? result.data : null;
  if (detail && decision && detail.actions.includes(decision)) return <SalesDecisionForm key={decision + '-' + detail.revision}
    detail={detail} action={decision} role={role} cancel={refresh} complete={(updated) => {
      setConfirmation(updated.status);
      refresh();
    }} />;

  function choose(action: SalesAction, detail: SalesDetail) {
    if (action === 'repair') onRepair(detail);
    else if (action === 'revise') onRevise(detail);
    else if (action === 'create-license') onLicense(detail);
    else setDecision(action);
  }
  return <Phase shift={14}>
    <TextAction icon="back" label="Back to register" testID="sales-back" onPress={back} />
    {confirmation ? <Text accessibilityLiveRegion="polite" style={styles.confirmation}>{confirmation}</Text> : null}
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading record…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={salesError(result.code)} />
      {result.code !== 'forbidden' && result.code !== 'not-found' ? <TextAction label="Try again" onPress={reload} /> : null}
    </> : null}
    {detail ? <Phase key={detail.revision}>
      <View style={styles.group}>
        <View style={styles.line}><Text style={type.eyebrow}>{detail.reference}</Text><Text style={type.caption}>{detail.status}</Text></View>
        <Text accessibilityRole="header" style={styles.heading}>{detail.title}</Text>
        {detail.customer !== detail.title ? <Text style={type.body}>{detail.customer}</Text> : null}
        {detail.eligibleForOrder ? <Text style={styles.confirmation}>Eligible for purchasing</Text> : null}
      </View>
      {detail.actions.length ? <View style={styles.line}>
        {detail.actions.map((action) => <TextAction key={action} label={salesActions[action]} material="glass" testID={'sales-action-' + action}
          onPress={() => choose(action, detail)} />)}
      </View> : null}
      {detail.money ? <SalesTotalsCard totals={detail.money} /> : null}
      <SalesDetailFields detail={detail} />
      {detail.source || detail.versions.length ? <View style={styles.group}>
        <Text accessibilityRole="header" style={styles.title}>Related records</Text>
        {[...(detail.source ? [detail.source] : []), ...detail.versions.filter((entry) =>
          entry.id !== detail.source?.id || entry.kind !== detail.source.kind)].map((entry) => (
          canRead(entry.kind) ? <TextAction key={entry.kind + '-' + entry.id} label={entry.reference + ' · ' + entry.status}
            testID={'sales-related-' + entry.id} onPress={() => open({ kind: entry.kind, id: entry.id })} />
            : <Text key={entry.kind + '-' + entry.id} style={type.caption}>{entry.reference} · {entry.status}</Text>
        ))}
      </View> : null}
      {detail.files.length ? <SalesDocuments target={target} role={role} files={detail.files} /> : null}
      {detail.deliveries.length ? <View style={styles.group}>
        <Text accessibilityRole="header" style={styles.title}>Delivery attempts</Text>
        {detail.deliveries.map((entry) => <View key={entry.id} style={styles.card}>
          <Text style={styles.title}>{entry.state === 'sent' ? 'Sent' : entry.state === 'failed' ? 'Failed' : 'Queued'}</Text>
          <Text style={type.caption}>{entry.to} · {entry.at}</Text>
          {entry.note ? <Text style={type.body}>{entry.note}</Text> : null}
        </View>)}
      </View> : null}
      <View style={styles.group}>
        <Text accessibilityRole="header" style={styles.title}>History</Text>
        {detail.history.length ? detail.history.map((entry) => <View key={entry.id} style={styles.card}>
          <Text style={styles.title}>{entry.action}</Text>
          <Text style={type.caption}>{entry.actor} · {entry.at} · {entry.status}</Text>
          {entry.note ? <Text style={type.body}>{entry.note}</Text> : null}
        </View>) : <Text style={type.caption}>No recorded changes.</Text>}
      </View>
    </Phase> : null}
  </Phase>;
}

function SalesDetailFields({ detail }: { detail: SalesDetail }) {
  const styles = useStyles();
  const type = useTypography();
  const { fields, lines, directors } = detail.inputs;
  const display = (options: readonly { id: string; label: string }[], value: string) => options.find(({ id }) => id === value)?.label ?? value;
  const detailRows: [string, string][] = [
    ['Updated', detail.updatedAt],
    ...(fields.category ? [['Category', display(registrationCategories, fields.category)] as [string, string]] : []),
    ...(fields.quoteType ? [['Quote type', display(saleQuoteTypes, fields.quoteType)] as [string, string]] : []),
    ...(fields.licenseMode ? [['License document', display(licenseModes, fields.licenseMode)] as [string, string]] : []),
    ...([['product', 'Product'], ['reviewer1', detail.kind === 'registration' ? 'Finance authorizer' : 'First approver'],
      ['reviewer2', 'Second approver']] as const)
      .filter(([key]) => detail.choiceLabels[key]).map(([key, label]) => [label, detail.choiceLabels[key]] as [string, string]),
    ...([['msmed', 'MSMED registered'], ['gemPortal', 'Registered on GeM'], ['paymentReceived', 'Payment received']] as const)
      .filter(([key]) => fields[key]).map(([key, label]) => [label, fields[key]] as [string, string]),
    ...([...visibleSalesFields(detail.kind, fields), ...quotePriceFields] as const)
      .filter(([key]) => !['name', 'title'].includes(key) && fields[key]).map(([key, label]) => [label, fields[key]] as [string, string]),
  ];
  return <>
    <DetailRecord rows={detailRows} />
    {lines.length ? <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.title}>{detail.kind === 'license' ? 'Licensed products' : 'Line items'}</Text>
      {lines.map((line, index) => <View key={index} style={styles.card}>
        <Text style={styles.title}>{line.description}</Text>
        <Text style={type.caption}>{line.section === 'secondary' ? 'Perpetual · ' : ''}{line.quantity}{line.rate ? ' × ' + line.rate : ''}</Text>
      </View>)}
    </View> : null}
    {directors.length ? <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.title}>Directors</Text>
      {directors.map((person, index) => <View key={index} style={styles.card}>
        <Text style={styles.title}>{person.name}</Text>
        <Text style={type.caption}>{[person.designation, person.identification, person.email].filter(Boolean).join(' · ')}</Text>
      </View>)}
    </View> : null}
  </>;
}

function SalesDecisionForm({ detail, action, role, cancel, complete }: {
  detail: SalesDetail; action: SalesDecision; role?: SalesRole; cancel: () => void; complete: (updated: SalesDetail) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const [note, setNote] = useState('');
  const [requestKey] = useState(submissionKey);
  const request = useSalesOperation();
  const delivery = action === 'deliver' || action === 'retry-delivery';
  function submit() {
    if (!authClient || request.busy || request.problem === 'stale') return;
    if (action === 'reject' && !note.trim()) { request.setMessage('Enter the reason this record needs changes.'); return; }
    if (delivery && !detail.deliveryTo) { request.setMessage('This license has no eligible delivery recipient.'); return; }
    void request.run((grant, signal) => authClient!.salesDecision(grant, {
      target: { kind: detail.kind, id: detail.id }, revision: detail.revision, action, note: note.trim() || undefined, requestKey,
    }, role, signal), complete, true);
  }
  return <Phase shift={16}>
    <TextAction icon="close" label="Cancel" disabled={request.busy} onPress={cancel} />
    <Text accessibilityRole="header" style={styles.heading}>{salesActions[action]}</Text>
    <Text style={type.body}>{detail.reference} · {detail.title}</Text>
    {delivery ? <DetailRecord rows={[
      ['Recipient', detail.deliveryTo], ['Documents', detail.files.filter((item) => item.active).map((item) => item.name).join(', ')],
    ]} /> : null}

    {!delivery ? <Field label={action === 'reject' ? 'Reason' : 'Approval note (optional)'} multiline
      testID="sales-decision-note" value={note} onChangeText={setNote} maxLength={4096} editable={!request.busy && !request.problem} /> : null}
    {request.message ? <FormMessage message={request.message} /> : null}
    {request.problem === 'stale' ? <Action label="Reload record" onPress={cancel} icon="refresh" secondary /> : <Action
      label={request.problem === 'retry' ? 'Retry same change' : salesActions[action]} testID="sales-confirm-decision"
      busy={request.busy} onPress={submit} />}
  </Phase>;
}

function SalesDocuments({ target, role, files }: { target: SalesKey; role?: SalesRole; files: SalesAsset[] }) {
  const { state, expire } = useSession();
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState('');
  const [message, setMessage] = useState('');
  const request = useRef<AbortController | null>(null);
  const styles = useStyles();
  const type = useTypography();
  useEffect(() => () => request.current?.abort(), []);
  async function openFile(file: SalesAsset) {
    if (state.kind !== 'active' || request.current) return;
    const transfer = new AbortController();
    request.current = transfer;
    setWorking(true);
    setProgress('Preparing document…');
    setMessage('');
    try {
      await openSalesFile(state.grant, role, target, file, transfer.signal, (percent) => {
        if (!transfer.signal.aborted && percent !== null) setProgress('Preparing document… ' + percent + '%');
      }, () => { if (!transfer.signal.aborted) setProgress(''); });
    } catch (error) {
      if (transfer.signal.aborted) return;
      const code = error instanceof AuthError ? error.code : undefined;
      if (code === 'expired') expire(state.grant.sessionToken);
      else setMessage(salesError(code));
    } finally {
      request.current = null;
      if (!transfer.signal.aborted) { setWorking(false); setProgress(''); }
    }
  }
  return <View style={styles.group}>
    <Text accessibilityRole="header" style={styles.title}>Documents</Text>
    {files.map((file) => <View key={file.id} style={styles.file}>
      <Text style={type.caption}>{salesFiles[file.slot as SalesFileSlot] ?? file.slot}{file.active ? '' : ' · Earlier version'}</Text>
      <TextAction label={file.name} disabled={working} testID={'sales-document-' + file.id} onPress={() => void openFile(file)} />
    </View>)}
    {progress ? <Text style={type.caption} accessibilityLiveRegion="polite">{progress}</Text> : null}
    {message ? <FormMessage message={message} /> : null}
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  group: { gap: 8 },
  line: { gap: 8, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' },
  card: { backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1, borderRadius: 16, padding: 14, gap: 5 },
  file: { backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1, borderRadius: 16, paddingTop: 10, paddingHorizontal: 14 },
  title: { color: color.text, fontSize: 17, lineHeight: 23, fontWeight: '700' },
  heading: { color: color.text, fontSize: 25, lineHeight: 32, fontWeight: '700' },
  confirmation: { color: color.success, fontSize: 15, lineHeight: 20, fontWeight: '700' },
}));
