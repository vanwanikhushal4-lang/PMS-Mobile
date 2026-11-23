import { useCallback, useState } from 'react';
import { Animated, I18nManager, Keyboard, Pressable, Text, View } from 'react-native';
import { adminActions, adminGroups, adminRoles, type AdminAction, type AdminDetail, type AdminGroup,
  type AdminResource, type AdminRole } from '../scm/admin-contract';
import { AuthError, type Grant } from '../scm/auth-api';
import { authClient, frontendPreview } from '../scm/auth-config';
import { useProtectedRead } from '../scm/protected-read';
import { useSession } from '../scm/session';
import { Phase, SearchField, TextAction } from './Access';
import { AdminEditor, AdminIntegrationTest, AdminSimulation } from './AdminEditors';
import { AdminImportJob, AdminImports } from './AdminImports';
import { WorkspaceHeading } from './Brand';
import { useArrival } from './motion';
import { Action, DetailRecord, Screen, useTypography } from './Primitives';
import { SalesChoice } from './SalesControls';
import { DeskPager, DeskReadError, deskDate } from './TicketRecord';
import { WorkspaceTabs } from './Workspace';
import { createThemedStyles } from './theme';

type Panel = { type: 'home' } | { type: 'list'; resource: AdminResource } | { type: 'detail'; resource: AdminResource; id: number }
  | { type: 'edit'; resource: AdminResource; item?: AdminDetail; operation: AdminAction }
  | { type: 'simulate'; resource: AdminResource; item: AdminDetail } | { type: 'import'; resource: string };
const states = { all: 'All', enabled: 'Enabled', disabled: 'Disabled' } as const;

export function AdminWorkspace({ close }: { close: () => void }) {
  const { state } = useSession();
  const type = useTypography();
  const styles = useStyles();
  const arrival = useArrival(36, 19);
  const [previewRole, setRole] = useState<AdminRole>('admin');
  const [showRoles, setShowRoles] = useState(false);
  const [selection, setSelection] = useState<AdminGroup>('people');
  const [shift, setShift] = useState(0);
  const [panel, setPanel] = useState<Panel>({ type: 'home' });
  const [feedback, setFeedback] = useState('');
  const role = frontendPreview ? previewRole : undefined;
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    authClient?.adminResources(grant, role, signal) ?? Promise.reject(new AuthError('unavailable')), [role]);
  const { result, reload } = useProtectedRead(read);
  if (state.kind !== 'active') return null;
  const caps = state.session.identity.capabilities;
  const resources = result.kind === 'ready' ? result.data.filter(({ group }) => caps.includes(adminGroups[group][1])) : [];
  const imports = result.kind === 'ready' && caps.includes(adminGroups.imports[1]) ? result.data.filter(({ canImport }) => canImport) : [];
  const groups = (Object.keys(adminGroups) as AdminGroup[]).filter((group) => group === 'imports'
    ? caps.includes(adminGroups.imports[1]) && imports.length > 0 : resources.some((resource) => resource.group === group));
  const group = groups.includes(selection) ? selection : groups[0];
  const home = () => { setPanel({ type: 'home' }); setFeedback(''); };
  const list = (resource: AdminResource) => setPanel({ type: 'list', resource });
  const detail = (resource: AdminResource, id: number) => setPanel({ type: 'detail', resource, id });
  return <Screen workspace keyboard>
    <WorkspaceHeading title="Administration" context={role ? state.session.identity.companyName + ' · Sample data' : state.session.identity.companyName} />
    <Animated.View style={[styles.content, arrival]}>
      {panel.type === 'home' ? <>
        <TextAction label="Back to Profile" material="glass" onPress={close} />
        {role ? <>
          <TextAction label={'Preview role · ' + adminRoles[role]} testID="admin-preview-role" onPress={() => setShowRoles(!showRoles)} />
          {showRoles ? <Phase shift={7}><View style={styles.wrap}>{(Object.keys(adminRoles) as AdminRole[]).map((entry) =>
            <SalesChoice key={entry} label={adminRoles[entry]} selected={role === entry} testID={'admin-role-' + entry} onPress={() => {
              setRole(entry); setShowRoles(false); home();
            }} />)}</View></Phase> : null}
        </> : null}
        {result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading administration…</Text> : null}
        {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
        {result.kind === 'ready' && groups.length ? <>
          <View style={styles.wrap}>{groups.map((entry, index) => <SalesChoice key={entry} label={adminGroups[entry][0]} selected={group === entry}
            testID={'admin-group-' + entry} onPress={() => {
              setSelection(entry);
              setShift(15 * (index > groups.indexOf(group) ? 1 : -1) * (I18nManager.isRTL ? -1 : 1));
            }} />)}</View>
          <Phase key={group + '-' + role} shift={shift}>
            {group === 'imports' ? <AdminImports resources={imports} open={(resource) => setPanel({ type: 'import', resource })} />
              : resources.filter((entry) => entry.group === group).map((resource) => <AdminCard key={resource.key} title={resource.label}
                caption={resource.summary} testID={'admin-resource-' + resource.key} onPress={() => list(resource)} />)}
          </Phase>
        </> : result.kind === 'ready' ? <Text style={type.body}>No administration workspaces are available.</Text> : null}
      </> : null}
      {feedback ? <Phase shift={6}><Text style={styles.success} accessibilityLiveRegion="polite">{feedback}</Text></Phase> : null}
      {panel.type === 'list' ? <RecordList resource={panel.resource} role={role} back={home}
        add={() => { setFeedback(''); setPanel({ type: 'edit', resource: panel.resource, operation: 'create' }); }}
        open={(id) => { setFeedback(''); detail(panel.resource, id); }} /> : null}
      {panel.type === 'detail' ? <RecordDetail key={panel.resource.key + '-' + panel.id} resource={panel.resource} id={panel.id} role={role}
        back={() => { setFeedback(''); list(panel.resource); }} edit={(item, operation) => {
          setFeedback(''); setPanel({ type: 'edit', resource: panel.resource, item, operation });
        }} simulate={(item) => setPanel({ type: 'simulate', resource: panel.resource, item })} /> : null}
      {panel.type === 'edit' ? <AdminEditor resource={panel.resource} role={role} item={panel.item} operation={panel.operation}
        cancel={() => panel.item ? detail(panel.resource, panel.item.id) : list(panel.resource)}
        saved={(item) => {
          setFeedback(panel.operation === 'delete' ? 'Record deleted.' : 'Record saved.');
          if (panel.operation === 'delete') list(panel.resource); else detail(panel.resource, item.id);
        }} /> : null}
      {panel.type === 'simulate' ? <AdminSimulation item={panel.item} role={role} back={() => detail(panel.resource, panel.item.id)} /> : null}
      {panel.type === 'import' ? <AdminImportJob key={panel.resource} resource={panel.resource} role={role} back={home} /> : null}
    </Animated.View>
  </Screen>;
}

function RecordList({ resource, role, back, add, open }: { resource: AdminResource; role?: AdminRole; back: () => void;
  add: () => void; open: (id: number) => void }) {
  const type = useTypography();
  const styles = useStyles();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<number[]>([]);
  const [state, setState] = useState<keyof typeof states>('all');
  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    authClient?.adminList(grant, resource.key, { query, state, before, previewRole: role }, signal)
    ?? Promise.reject(new AuthError('unavailable')), [before, query, resource.key, role, state]);
  const { result, reload } = useProtectedRead(read);
  return <Phase shift={14}>
    <TextAction label="Back to administration" onPress={back} testID="admin-back" />
    <Text accessibilityRole="header" style={styles.title}>{resource.label}</Text>
    <SearchField label={'Search ' + resource.label.toLowerCase()} placeholder="Name or code" value={search} onChange={setSearch}
      onSubmit={() => { setQuery(search.trim()); setPages([]); Keyboard.dismiss(); }}
      onClear={search || query ? () => { setSearch(''); setQuery(''); setPages([]); } : undefined} testID="admin-record-search" />
    <View style={styles.wrap}>{(Object.keys(states) as (keyof typeof states)[]).map((entry) => <SalesChoice key={entry} label={states[entry]}
      selected={entry === state} onPress={() => { setPages([]); setState(entry); }} />)}</View>
    {resource.canCreate ? <Action label="New record" secondary onPress={add} testID="admin-create" /> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading records…</Text> : null}
    {result.kind === 'ready' ? <Phase key={state + '-' + (before ?? 'first')} shift={state === 'all' ? -9 : 9}>
      {result.data.items.length ? result.data.items.map((item) => <AdminCard key={item.id} title={item.name} testID={'admin-row-' + item.id}
        caption={item.code + ' · ' + (item.enabled ? 'Enabled' : 'Disabled') + (item.references ? ' · In use' : '')}
        onPress={() => open(item.id)} />) : <Text style={type.body}>No records match this view.</Text>}
      <DeskPager pages={pages} next={result.data.next} setPages={setPages} />
    </Phase> : null}
  </Phase>;
}

function RecordDetail({ resource, id, role, back, edit, simulate }: { resource: AdminResource; id: number; role?: AdminRole;
  back: () => void; edit: (item: AdminDetail, operation: AdminAction) => void; simulate: (item: AdminDetail) => void }) {
  const type = useTypography();
  const styles = useStyles();
  const [pane, setPane] = useState(0);
  const read = useCallback(async (grant: Grant, signal: AbortSignal) => {
    if (!authClient) throw new AuthError('unavailable');
    const item = await authClient.adminDetail(grant, resource.key, id, role, signal);
    const fields = await authClient.adminFields(grant, resource.key, id, role, signal);
    return { item, fields };
  }, [id, resource.key, role]);
  const { result, reload } = useProtectedRead(read);
  const data = result.kind === 'ready' ? result.data : null;
  return <Phase shift={13}>
    <TextAction label={'Back to ' + resource.label.toLowerCase()} onPress={back} testID="admin-record-back" />
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {result.kind === 'loading' ? <Text style={type.caption}>Loading record…</Text> : null}
    {data ? <>
      <View style={styles.wrap}><Text style={type.eyebrow}>{data.item.code}</Text>
        <Text style={type.caption}>{data.item.enabled ? 'Enabled' : 'Disabled'}</Text></View>
      <Text accessibilityRole="header" style={styles.title}>{data.item.name}</Text>
      {data.item.references ? <Text style={type.caption} testID="admin-record-in-use">
        Referenced by {data.item.references} {data.item.references === 1 ? 'record' : 'records'}
      </Text> : null}
      <View style={styles.wrap}>{data.item.actions.map((operation) => <TextAction key={operation} label={adminActions[operation]}
        material="glass" testID={'admin-action-' + operation} onPress={() => edit(data.item, operation)} />)}</View>
      {resource.operation === 'simulate' ? <TextAction label="Test service targets" onPress={() => simulate(data.item)}
        material="glass" testID="admin-open-simulation" /> : null}
      {resource.operation === 'diagnose' && data.item.enabled ? <AdminIntegrationTest item={data.item} role={role} /> : null}
      <WorkspaceTabs labels={['Details', 'History']} index={pane} onSelect={setPane} />
      <Phase key={pane} shift={pane ? 14 : -14}>
        {pane ? data.item.history.length ? data.item.history.map((entry) => <View key={entry.id} style={styles.card}>
          <Text style={styles.heading}>{entry.action}</Text><Text style={type.caption}>{entry.by} · {deskDate(entry.at)}</Text>
        </View>) : <Text style={type.caption}>No recorded changes.</Text>
          : <DetailRecord rows={data.fields.flatMap(({ key, label, options }) => {
            const value = data.item.fields[key];
            return key === 'name' || !value ? [] : [[label, options.find(({ id }) => id === value)?.label ?? value] as const];
          })} />}
      </Phase>
    </> : null}
  </Phase>;
}

function AdminCard({ title, caption, testID, onPress }: { title: string; caption: string; testID: string; onPress: () => void }) {
  const type = useTypography();
  const styles = useStyles();
  return <Pressable accessibilityRole="button" style={({ pressed }) => [styles.card, pressed && styles.pressed]} onPress={onPress} testID={testID}>
    <Text style={styles.heading}>{title}</Text><Text style={type.caption}>{caption}</Text>
  </Pressable>;
}
const useStyles = createThemedStyles((color) => ({
  content: { gap: 15, marginTop: 12 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, alignItems: 'center' },
  title: { color: color.text, fontSize: 25, lineHeight: 32, fontWeight: '700' },
  heading: { color: color.text, fontSize: 17, lineHeight: 23, fontWeight: '700' },
  card: { borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, borderRadius: 16, padding: 14, gap: 5 },
  pressed: { backgroundColor: color.raised },
  success: { color: color.success, fontWeight: '700' },
}));
