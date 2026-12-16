import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import { AuthError } from '../../domain/errors';
import type { Grant } from '../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../services/api/client';
import { useProtectedRead } from '../../state/useProtectedRead';
import { canOpenOrders } from '../../domain/future/orders-contract';
import {
  isRevision, revisedKind, salesCapability, salesKinds, salesLabels, salesQueueLabels, salesQueues,
  type SalesKey, type SalesKind, type SalesRole,
} from '../../domain/future/sales-contract';
import { useSession } from '../../state/session';
import { FormMessage, Phase, SearchField, TextAction } from '../../components/reusable/Access';
import { WorkspaceHeading } from '../../components/reusable/Brand';
import { Action, Screen, useTypography } from '../../components/reusable/Primitives';
import { OrderWorkspace } from '../../components/features/orders/OrderWorkspace';
import { SalesChoice, salesError } from '../../components/features/sales/SalesControls';
import { SalesForm, type SalesFormMode } from '../../components/features/sales/SalesForm';
import { SalesRecord } from '../../components/features/sales/SalesRecord';
import { WorkspaceTabs } from '../../components/reusable/Workspace';
import { createThemedStyles } from '../../theme/theme';

type Surface = { view: 'list' } | { view: 'record'; target: SalesKey } | { view: 'form'; mode: SalesFormMode };

export default function SalesScreen() {
  const { state } = useSession();
  const styles = useStyles();

  const capabilities = state.kind === 'active' ? state.session.identity.capabilities : [];
  const kinds = salesKinds.filter((kind) => capabilities.includes(salesCapability(kind, 'read')));
  const [selected, setSelected] = useState<SalesKind>('registration');
  const [direction, setDirection] = useState(0);

  const [surface, setSurface] = useState<Surface>({ view: 'list' });
  const kind = kinds.includes(selected) ? selected : kinds[0];
  const role: SalesRole | undefined = undefined;
  if (state.kind !== 'active') return null;
  const canSeeOrders = canOpenOrders(capabilities);
  if (!kind) return canSeeOrders ? <OrderWorkspace /> : null;
  const open = ({ kind, id }: SalesKey) => setSurface({ view: 'record', target: { kind, id } });
  const canCreate = capabilities.includes(salesCapability(kind, 'create')) && !isRevision(kind) && (!role || role === 'author');
  const begin = (mode: SalesFormMode) => setSurface({ view: 'form', mode });
  function cancelForm(mode: SalesFormMode) {
    if (mode.record) open(mode.record);
    else setSurface({ view: 'list' });
  }
  return <Screen workspace keyboard contentKey={surface.view === 'record' ? surface.target.id : surface.view} header={<WorkspaceHeading title="Sales" />}>
    <View style={styles.content}>
      {canSeeOrders && surface.view === 'list' ? <TextAction label="Orders and collections" material="glass" testID="open-orders"
        onPress={() => router.push('/orders')} /> : null}
      {surface.view === 'list' ? <>
        <View accessibilityLabel="Sales registers" style={styles.choices}>
          {kinds.map((item, index) => <SalesChoice key={item} label={salesLabels[item]} selected={item === kind}
            testID={'sales-kind-' + item} onPress={() => {
              setDirection(index >= kinds.indexOf(kind) ? 12 : -12);
              setSelected(item);
              setSurface({ view: 'list' });
            }} />)}
        </View>





      </> : null}
      {surface.view === 'form' ? <SalesForm key={surface.mode.kind + '-' + surface.mode.operation + '-' + surface.mode.record?.id}
        mode={surface.mode} role={role} cancel={() => cancelForm(surface.mode)} onSaved={open} />
        : surface.view === 'record' ? <SalesRecord key={(role ?? 'live') + '-' + surface.target.kind + '-' + surface.target.id}
          target={surface.target} role={role} canRead={(value) => kinds.includes(value)} open={open}
          back={() => { setSelected(surface.target.kind); setSurface({ view: 'list' }); }}
          onRepair={(record) => begin({ kind: record.kind, operation: 'repair', record })}
          onRevise={(record) => begin({ kind: revisedKind(record.kind), operation: 'revise', record })}
          onLicense={(record) => begin({ kind: 'license', operation: 'create', record })} />
          : <Phase key={kind} shift={direction}>
          {canCreate ? <Action label={kind === 'registration' ? 'New registration' : kind === 'license' ? 'New license' : 'New quote'}
            testID="sales-create" secondary onPress={() => begin({ kind, operation: 'create' })} /> : null}
          <SalesRegister kind={kind} role={role} open={open} />
        </Phase>}
    </View>
  </Screen>;
}

function SalesRegister({ kind, role, open }: { kind: SalesKind; role?: SalesRole; open: (target: SalesKey) => void }) {

  const styles = useStyles();
  const type = useTypography();
  const [selection, setSelection] = useState<{ role?: SalesRole; position: number }>();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<{ role?: SalesRole; cursors: number[] }>({ role, cursors: [] });
  const position = selection?.role === role && selection ? selection.position : role && role !== 'author' ? 0 : 1;
  const queue = salesQueues[position];
  const cursors = pages.role === role ? pages.cursors : [];
  const before = cursors.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient
    ? authClient.salesList(grant, kind, queue, { query, before, previewRole: role }, signal) : Promise.reject(new AuthError('unavailable')),
  [kind, queue, query, before, role]);
  const { result, reload } = useProtectedRead(read);
  const next = result.kind === 'ready' ? result.data.next : null;
  return <>
    <SearchField label="Search sales records" placeholder="Reference, customer, or status" testID="sales-search" value={search}
      onChange={setSearch} onSubmit={() => {
        Keyboard.dismiss();
        setQuery(search.trim()); setPages({ role, cursors: [] });
      }} onClear={search || query ? () => {
        setSearch(''); setQuery(''); setPages({ role, cursors: [] });
      } : undefined} />
    <WorkspaceTabs labels={salesQueueLabels} index={position} onSelect={(index) => {
      setSelection({ role, position: index }); setPages({ role, cursors: [] });
    }} />
    {result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading sales records…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={salesError(result.code)} />
      {result.code !== 'forbidden' ? <TextAction label="Try again" onPress={reload} /> : null}
    </> : null}
    {result.kind === 'ready' ? <Phase key={queue + '-' + (before ?? 'first')} shift={position === 0 ? -10 : 10}>
      <Text accessibilityLiveRegion="polite" style={type.caption}>{result.data.counts[queue]} {result.data.counts[queue] === 1 ? 'record' : 'records'}</Text>
      {result.data.items.length ? <View style={styles.group}>{result.data.items.map((item) => <Pressable key={item.id}
        testID={'sales-record-' + item.id} accessibilityRole="button" onPress={() => open({ kind: item.kind, id: item.id })}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
        <View style={styles.status}>
          <Text style={type.eyebrow}>{item.reference}</Text><Text style={type.caption}>{item.status}</Text>
        </View>
        <Text style={styles.title}>{item.title}</Text>
        {item.title !== item.customer ? <Text style={type.caption}>{item.customer}</Text> : null}
      </Pressable>)}</View> : <Text style={type.body}>{query ? 'No records match this search.' : 'This register is empty.'}</Text>}
      {before || next ? <View style={styles.choices}>
        {before ? <TextAction label="Previous page" onPress={() => setPages({ role, cursors: cursors.slice(0, -1) })} /> : null}
        {next ? <TextAction label="Next page" onPress={() => setPages({ role, cursors: [...cursors, next] })} /> : null}
      </View> : null}
    </Phase> : null}
  </>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 15, marginTop: 14 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'flex-start' },
  group: { gap: 8 },
  row: { gap: 4, padding: 14, borderRadius: 16, borderColor: color.edge, borderWidth: 1, backgroundColor: color.panel },
  pressed: { backgroundColor: color.raised },
  status: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 12 },
  title: { color: color.text, fontSize: 18, lineHeight: 24, fontWeight: '700' },
}));
