import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../../services/api/client';
import { slaFields, ticketActions, type DeskAction, type DeskFile, type HelpdeskRole, type TicketDetail, type TicketKind, type TicketTarget } from '../../../domain/helpdesk/helpdesk-contract';
import { openDeskFile } from '../../../services/files/file-transfer';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { FormMessage, Phase, TextAction } from '../../reusable/Access';
import { DetailRecord, useTypography } from '../../reusable/Primitives';
import { salesError, useSalesOperation } from '../sales/SalesControls';
import { WorkspaceTabs } from '../../reusable/Workspace';
import { createThemedStyles } from '../../../theme/theme';

const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const deskDate = (value: string) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : value;
};

export function DeskReadError({ code, reload }: { code?: AuthError['code']; reload: () => void }) {
  const blocked = code === 'forbidden' || code === 'not-found';
  return <>
    <FormMessage message={blocked ? 'This item is unavailable to your account.' : salesError(code)} />
    {!blocked ? <TextAction label="Try again" onPress={reload} /> : null}
  </>;
}

export function TicketRecord({ target, role, back, open, edit }: {
  target: TicketTarget; role?: HelpdeskRole; back: () => void; open: (target: TicketTarget) => void;
  edit: (item: TicketDetail, option: DeskAction) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient?.deskTicket(grant, target, role, signal)
    ?? Promise.reject(new AuthError('unavailable')), [role, target]);
  const { result, reload } = useProtectedRead(read);
  const item = result.kind === 'ready' ? result.data : null;
  return <Phase shift={12}>
    <TextAction icon="back" label="Back to tickets" testID="ticket-back" onPress={back} />
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading ticket…</Text> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {item ? <>
      <View style={styles.group}>
        <View style={styles.wrap}><Text style={type.eyebrow}>{item.reference}</Text><Text style={type.caption}>{item.status}</Text>
          {item.vip ? <Text style={type.eyebrow}>VIP</Text> : null}
          {item.escalated ? <Text style={type.eyebrow}>Escalated</Text> : null}
        </View>
        <Text accessibilityRole="header" style={styles.heading}>{item.subject}</Text>
        {item.description ? <Text style={type.body}>{item.description}</Text> : null}
      </View>
      {item.actions.length ? <View style={styles.wrap}>
        {item.actions.map((option) => <TextAction key={option.action} label={ticketActions[option.action]} material="glass"
          testID={'ticket-action-' + option.action} onPress={() => edit(item, option)} />)}
      </View> : null}
      {item.resolution ? <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.title}>Resolution</Text>
        <Text style={type.body}>{item.resolution}</Text>
      </View> : null}
      <TicketPanes item={item} role={role} open={open} />
    </> : null}
  </Phase>;
}

function TicketPanes({ item, role, open }: { item: TicketDetail; role?: HelpdeskRole; open: (target: TicketTarget) => void }) {
  const styles = useStyles();
  const type = useTypography();
  const tabs = item.kind === 'incident' ? ['Details', 'Replies', 'History', 'Files'] : ['Details', 'History', 'Files'];
  const [view, setView] = useState({ index: 0, shift: 0 });
  const tab = tabs[view.index];
  return <>
    <WorkspaceTabs labels={tabs} index={view.index} onSelect={(index) => setView((old) =>
      old.index === index ? old : { index, shift: index > old.index ? 12 : -12 })} />
    <Phase key={tab} shift={view.shift}>
      {tab === 'Details' ? <>
        <DetailRecord rows={[
          ['Requester', item.requester], ['Reported by', item.reportedBy], ['Assigned to', item.assignedTo || 'Unassigned'],
          ['Category', [item.category, item.subcategory, item.classification].filter(Boolean).join(' › ')],
          ['Priority', item.priority], ['Severity', item.severity],
        ]} />
        {item.asset ? <>
          <Text accessibilityRole="header" style={styles.title}>Related asset</Text>
          <DetailRecord rows={[[item.asset.code, item.asset.label], ['Location', item.asset.location], ['Status', item.asset.status]]} />
        </> : null}
        {item.sla ? <>
          <View style={styles.card}>
            <Text accessibilityRole="header" style={styles.title}>Service targets</Text>
            <Text style={type.caption}>{item.sla.policy} · {item.sla.state}</Text>
          </View>
          <DetailRecord rows={slaFields.filter(([key]) => item.sla!.times[key]).map(([key, label]) => [label, deskDate(item.sla!.times[key])] as const)} />
        </> : null}
        {item.cause || item.fix || item.workaround ? <>
          <Text accessibilityRole="header" style={styles.title}>Problem analysis</Text>
          <DetailRecord rows={([['Root cause', item.cause], ['Fix', item.fix], ['Workaround', item.workaround]] as const).filter(([, value]) => value)} />
        </> : null}
        {item.linked.length ? <>
          <Text accessibilityRole="header" style={styles.title}>Related tickets</Text>
          {item.linked.map((row) => <TextAction key={row.kind + '-' + row.id} label={row.reference + ' · ' + row.subject}
            testID={'ticket-link-' + row.id} onPress={() => open({ kind: row.kind, id: row.id })} />)}
        </> : null}
      </> : null}
      {tab === 'History' || tab === 'Replies' ? <TicketEvents kind={item.kind} id={item.id} role={role} feed={tab === 'Replies' ? 'conversation' : 'history'} /> : null}
      {tab === 'Files' ? <DeskFiles kind={item.kind} id={item.id} role={role} files={item.files} /> : null}
    </Phase>
  </>;
}

function TicketEvents({ kind, id, role, feed }: { kind: TicketKind; id: number; role?: HelpdeskRole; feed: 'conversation' | 'history' }) {
  const styles = useStyles();
  const type = useTypography();
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient?.deskEvents(grant, kind, id, feed, before, role, signal)
    ?? Promise.reject(new AuthError('unavailable')), [before, feed, id, kind, role]);
  const { result, reload } = useProtectedRead(read);
  if (result.kind === 'loading') return <Text style={type.caption}>Loading updates…</Text>;
  if (result.kind === 'error') return <DeskReadError code={result.code} reload={reload} />;
  return <Phase key={before ?? 'first'} shift={6}>
    {result.data.items.length ? result.data.items.map((event) => <View key={event.id} style={styles.card}>
      <View style={styles.wrap}><Text style={styles.title}>{event.action}</Text>{event.channel === 'staff' ? <Text style={type.caption}>Staff only</Text> : null}</View>
      <Text style={type.caption}>{event.actor} · {deskDate(event.at)} · {event.status}</Text>
      {event.note ? <Text selectable style={type.body}>{event.note}</Text> : null}
    </View>) : <Text style={type.body}>No updates are available.</Text>}
    <DeskPager pages={pages} next={result.data.next} setPages={setPages} />
  </Phase>;
}

export function DeskFiles({ kind, id, role, files }: { kind: TicketKind | 'knowledge'; id: number; role?: HelpdeskRole; files: DeskFile[] }) {
  const type = useTypography();
  const styles = useStyles();
  const request = useSalesOperation();
  const [progress, setProgress] = useState('');
  if (!files.length) return <Text style={type.body}>No files are attached.</Text>;
  return <View style={styles.group}>
    {files.map((file) => <View key={file.id} style={styles.file}>
      {file.channel === 'staff' ? <Text style={type.caption}>Staff only</Text> : null}
      <TextAction label={file.name} disabled={request.busy} testID={'ticket-file-' + file.id}
        onPress={() => {
          setProgress('Preparing attachment…');
          void request.run((grant, signal) => openDeskFile(grant, kind, id, file, role, signal, (value) => {
            if (!signal.aborted && value !== null) setProgress('Preparing attachment… ' + value + '%');
          }, () => { if (!signal.aborted) setProgress(''); }), () => setProgress(''));
        }} />
    </View>)}
    {request.busy && progress ? <Text style={type.caption} accessibilityLiveRegion="polite">{progress}</Text> : null}
    {request.message ? <FormMessage message={request.message} /> : null}
  </View>;
}

export function DeskPager({ pages, next, setPages }: { pages: number[]; next: number | null; setPages: (pages: number[]) => void }) {
  const styles = useStyles();
  if (!pages.length && !next) return null;
  return <View style={styles.wrap}>
    {pages.length ? <TextAction label="Previous page" onPress={() => setPages(pages.slice(0, -1))} /> : null}
    {next ? <TextAction label="Next page" onPress={() => setPages([...pages, next])} /> : null}
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  group: { gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  card: { borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, borderRadius: 15, padding: 14, gap: 6 },
  file: { borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, borderRadius: 14, paddingHorizontal: 12 },
  heading: { color: color.text, fontSize: 25, lineHeight: 32, fontWeight: '700' },
  title: { color: color.text, fontSize: 18, lineHeight: 24, fontWeight: '700' },
}));
