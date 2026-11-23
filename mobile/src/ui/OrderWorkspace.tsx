import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Animated, Keyboard, Pressable, Text, View } from 'react-native';
import { AuthError, type Grant } from '../scm/auth-api';
import { authClient, frontendPreview } from '../scm/auth-config';
import {
  orderActions, orderCreate, orderExport, orderQueueLabels, orderQueues, orderRoleLabels, orderRoles, type OrderAction,
  type OrderDetail, type OrderExportSpec, type OrderOperation, type OrderQueue, type OrderRole,
} from '../scm/orders-contract';
import { exportOrders } from '../scm/orders-transfer';
import { useProtectedRead } from '../scm/protected-read';
import { salesDate } from '../scm/sales-contract';
import { useSession } from '../scm/session';
import { Field, FormMessage, Phase, SearchField, TextAction } from './Access';
import { WorkspaceHeading } from './Brand';
import { OrderEditor } from './OrderEditor';
import { OrderRecordPanes } from './OrderRecordPanes';
import { Action, Screen, useTypography } from './Primitives';
import { SalesChoice, useSalesOperation } from './SalesControls';
import { WorkspaceTabs } from './Workspace';
import { useArrival } from './motion';
import { createThemedStyles } from './theme';

type Surface = { view: 'list' } | { view: 'record'; id: number } | { view: 'edit'; operation: OrderOperation; detail?: OrderDetail }
  | { view: 'export'; spec: OrderExportSpec; returnTo?: number };

export function OrderWorkspace({ initialId, close }: { initialId?: number; close?: () => void }) {
  const { state } = useSession();
  const type = useTypography();
  const styles = useStyles();
  const arrival = useArrival(60, 12);
  const [previewRole, setRole] = useState<OrderRole>('author');
  const [confirmation, setConfirmation] = useState('');
  const [surface, setSurface] = useState<Surface>(initialId ? { view: 'record', id: initialId } : { view: 'list' });
  if (state.kind !== 'active') return null;
  const role = frontendPreview ? previewRole : undefined;
  const caps = state.session.identity.capabilities;
  const canCreate = caps.includes(orderCreate) && (!role || role === 'author');
  const mayExport = caps.includes(orderExport) && (!role || role === 'collections' || role === 'account');
  const records = () => { setConfirmation(''); setSurface({ view: 'list' }); };
  const open = (id: number) => setSurface({ view: 'record', id });
  const openEditor = (operation: OrderAction, detail: OrderDetail) => setSurface({ view: 'edit', operation, detail });
  return <Screen workspace keyboard>
    <WorkspaceHeading title="Orders and collections" context={state.session.identity.companyName} />
    <Animated.View style={[styles.content, arrival]}>
      {close && surface.view === 'list' ? <TextAction label="Back" material="glass" onPress={close} /> : null}
      {role && (surface.view === 'list' || surface.view === 'record') ? <View style={styles.group}>
        <Text style={type.caption}>Preview role</Text>
        <View style={styles.options}>
          {orderRoles.map((value, index) => <SalesChoice key={value} label={orderRoleLabels[index]} selected={value === role}
            testID={'order-role-' + value} onPress={() => { setRole(value); setConfirmation(''); }} />)}
        </View>
      </View> : null}
      {confirmation ? <Phase><Text style={styles.success} accessibilityLiveRegion="polite">{confirmation}</Text></Phase> : null}
      {surface.view === 'list' ? <OrderList role={role} open={(id) => { setConfirmation(''); open(id); }}
        canCreate={canCreate} create={() => setSurface({ view: 'edit', operation: 'create' })}
        onExport={mayExport ? (spec) => setSurface({ view: 'export', spec }) : undefined} /> : null}
      {surface.view === 'record' ? <OrderDetailScreen key={String(role) + surface.id} id={surface.id} role={role}
        back={records} edit={openEditor} onExport={mayExport ? (spec) => setSurface({ view: 'export', spec, returnTo: surface.id }) : undefined} /> : null}
      {surface.view === 'edit' ? <OrderEditor key={surface.operation + '-' + surface.detail?.id} detail={surface.detail}
        operation={surface.operation} role={role} cancel={() => surface.detail ? open(surface.detail.id) : records()} onSaved={(detail) => {
          setConfirmation(detail.reference + ' · ' + detail.status);
          open(detail.id);
        }} /> : null}
      {surface.view === 'export' ? <OrderExportForm spec={surface.spec} role={role}
        back={() => surface.returnTo !== undefined ? open(surface.returnTo) : records()} /> : null}
    </Animated.View>
  </Screen>;
}

function OrderList({ role, open, create, canCreate, onExport }: {
  role?: OrderRole; open: (id: number) => void; create: () => void; canCreate: boolean; onExport?: (spec: OrderExportSpec) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const [chosen, setChosen] = useState<{ role?: OrderRole; queue: OrderQueue }>();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<{ key: string; ids: number[] }>({ key: '', ids: [] });
  const queue = chosen?.role === role && chosen ? chosen.queue : role === 'account' ? 'collections' : canCreate ? 'mine' : 'review';
  const key = [role, queue, query].join('/');
  const cursors = pages.key === key ? pages.ids : [];
  const before = cursors.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient?.orderList(grant, queue, { query, before, previewRole: role }, signal)
    ?? Promise.reject(new AuthError('unavailable')), [before, queue, query, role]);
  const { result, reload } = useProtectedRead(read);
  const next = result.kind === 'ready' ? result.data.next : null;
  return <>
    {canCreate ? <Action label="New purchase order" testID="order-create" onPress={create} secondary /> : null}
    <SearchField label="Search orders" placeholder="Order number, customer, or status" value={search} onChange={setSearch} testID="order-search"
      onSubmit={() => { Keyboard.dismiss(); setQuery(search.trim()); }} onClear={search || query ? () => { setSearch(''); setQuery(''); } : undefined} />
    <WorkspaceTabs labels={orderQueueLabels} index={orderQueues.indexOf(queue)} onSelect={(index) => setChosen({ role, queue: orderQueues[index] })} />
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading orders…</Text> : null}
    {result.kind === 'error' ? <OrderReadError code={result.code} reload={reload} /> : null}
    {result.kind === 'ready' ? <Phase key={key + '/' + (before ?? 'first')} shift={queue === 'mine' ? -10 : 10}>
      <View style={styles.split}>
        <Text accessibilityLiveRegion="polite" style={type.caption}>{result.data.counts[queue]} {result.data.counts[queue] === 1 ? 'order' : 'orders'}</Text>
        {onExport ? <TextAction label="Export orders" material="glass" testID="orders-export" onPress={() => onExport({ format: 'xlsx', queue, query })} /> : null}
      </View>
      {result.data.items.map((row) => <Pressable key={row.id} testID={'order-row-' + row.id} accessibilityRole="button"
        onPress={() => open(row.id)} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
        <View style={styles.split}>
          <Text style={type.eyebrow}>{row.reference}</Text><Text style={type.caption}>{row.status}</Text>
        </View>
        <Text style={styles.title}>{row.customer}</Text>
        <Text style={type.caption}>{[row.number, row.kind === 'manual' && 'Manual PO', queue === 'collections' && row.balance && row.currency + ' ' + row.balance + ' due']
          .filter(Boolean).join(' · ')}</Text>
      </Pressable>)}
      {!result.data.items.length ? <Text style={type.body}>{query ? 'No orders match this search.' : 'This queue is empty.'}</Text> : null}
      {before || next ? <View style={styles.options}>
        {before ? <TextAction label="Previous page" onPress={() => setPages({ key, ids: cursors.slice(0, -1) })} /> : null}
        {next ? <TextAction label="Next page" onPress={() => setPages({ key, ids: [...cursors, next] })} /> : null}
      </View> : null}
    </Phase> : null}
  </>;
}

function OrderDetailScreen({ id, role, back, edit, onExport }: {
  id: number; role?: OrderRole; back: () => void; edit: (action: OrderAction, detail: OrderDetail) => void;
  onExport?: (spec: OrderExportSpec) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient?.orderDetail(grant, id, role, signal)
    ?? Promise.reject(new AuthError('unavailable')), [id, role]);
  const { result, reload } = useProtectedRead(read);
  return <Phase shift={12}>
    <TextAction label="Back to order register" onPress={back} testID="order-back" />
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading order…</Text> : null}
    {result.kind === 'error' ? <OrderReadError code={result.code} reload={reload} /> : null}
    {result.kind === 'ready' ? <>
      <View style={styles.group}>
        <View style={styles.split}><Text style={type.eyebrow}>{result.data.reference}</Text><Text style={type.caption}>{result.data.status}</Text></View>
        <Text accessibilityRole="header" style={styles.heading}>{result.data.customer}</Text>
        <Text style={type.body}>{result.data.number} · {result.data.suite}</Text>
      </View>
      {result.data.actions.length ? <View style={styles.options}>
        {result.data.actions.map((action) => <TextAction key={action} material="glass" label={orderActions[action]}
          testID={'order-action-' + action} onPress={() => edit(action, result.data)} />)}
      </View> : null}
      <OrderRecordPanes detail={result.data} role={role}
        onProject={result.data.project ? () => router.push({ pathname: '/projects/[id]', params: { id: String(result.data.project!.id) } }) : undefined}
        onRecords={result.data.project && result.data.canInspectRecords ? () => router.push({
          pathname: '/projects/[id]', params: { id: String(result.data.project!.id), view: 'records' },
        }) : undefined}
        onExport={onExport ? () => onExport({ format: 'xlsx', queue: 'mine', id }) : undefined} />
    </> : null}
  </Phase>;
}

function OrderExportForm({ spec, role, back }: { spec: OrderExportSpec; role?: OrderRole; back: () => void }) {
  const styles = useStyles();
  const type = useTypography();
  const [format, setFormat] = useState(spec.format);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [message, setMessage] = useState('');
  const operation = useSalesOperation();
  function submit() {
    if ((from && !salesDate(from)) || (to && !salesDate(to)) || (from && to && from > to)) {
      operation.setMessage('Enter a valid date range in YYYY-MM-DD format.');
      return;
    }
    setMessage('');
    void operation.run((grant, signal) => exportOrders(grant, { ...spec, from: from || undefined, to: to || undefined, format }, role, signal,
      (value) => { if (!signal.aborted) setMessage(value === null ? 'Preparing export…' : 'Preparing export… ' + value + '%'); },
      () => { if (!signal.aborted) setMessage(''); }), () => setMessage(''));
  }
  return <Phase shift={12}>
    <Text accessibilityRole="header" style={styles.heading}>{spec.id ? 'Export order' : 'Export purchase orders'}</Text>
    <View style={styles.options}>
      {(['xlsx', 'zip'] as const).map((option) => <SalesChoice key={option} label={option === 'xlsx' ? 'Excel workbook' : 'ZIP archive'}
        selected={format === option} disabled={operation.busy} onPress={() => setFormat(option)} />)}
    </View>
    {!spec.id ? <>
      <Field label="From date (optional)" placeholder="YYYY-MM-DD" value={from} onChangeText={setFrom} maxLength={10} editable={!operation.busy} />
      <Field label="To date (optional)" placeholder="YYYY-MM-DD" value={to} onChangeText={setTo} maxLength={10} editable={!operation.busy} />
    </> : null}
    {message && operation.busy ? <Text style={type.caption} accessibilityLiveRegion="polite">{message}</Text> : null}
    {operation.message ? <FormMessage message={operation.message} /> : null}
    <Action label={operation.busy ? 'Preparing…' : 'Open export'} testID="order-confirm-export" busy={operation.busy} onPress={submit} />
    <TextAction label="Cancel" disabled={operation.busy} onPress={back} />
  </Phase>;
}

function OrderReadError({ code, reload }: { code?: AuthError['code']; reload: () => void }) {
  const missing = code === 'not-found' || code === 'forbidden';
  return <>
    <FormMessage message={missing ? 'This order is unavailable to your account.' : 'Couldn’t load orders. Check your connection and try again.'} />
    {!missing ? <TextAction label="Try again" onPress={reload} /> : null}
  </>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 15, marginTop: 14 },
  group: { gap: 8 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'flex-start' },
  split: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', columnGap: 10 },
  title: { color: color.text, fontSize: 18, lineHeight: 23, fontWeight: '700' },
  heading: { color: color.text, fontSize: 25, lineHeight: 32, fontWeight: '700' },
  success: { color: color.success, fontWeight: '700' },
  card: { borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, borderRadius: 16, padding: 14, gap: 5 },
  pressed: { backgroundColor: color.raised },
}));
