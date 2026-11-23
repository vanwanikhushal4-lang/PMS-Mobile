import { useCallback, useState } from 'react';
import { Animated, Keyboard, Pressable, Text, View } from 'react-native';
import { AuthError, type Grant } from '../scm/auth-api';
import { authClient, frontendPreview } from '../scm/auth-config';
import { deskSectionCapabilities, deskSectionLabels, helpdeskAccess, helpdeskRoleLabels, helpdeskRoles, queueLabels, type DeskAction,
  type DeskSection, type HelpdeskRole, type TicketDetail, type TicketKind, type TicketLane, type TicketQueue, type TicketTarget } from '../scm/helpdesk-contract';
import { useProtectedRead } from '../scm/protected-read';
import { useSession } from '../scm/session';
import { Phase, SearchField, TextAction } from './Access';
import { WorkspaceHeading } from './Brand';
import { DeskAssets, DeskInbox, DeskKnowledge } from './HelpdeskExtras';
import { useArrival } from './motion';
import { Action, Screen, useTypography } from './Primitives';
import { SalesChoice } from './SalesControls';
import { TicketActionForm, TicketCreateForm } from './TicketForms';
import { DeskPager, DeskReadError, deskDate, TicketRecord } from './TicketRecord';
import { createThemedStyles } from './theme';

type Panel = { type: 'sections' } | { type: 'record'; target: TicketTarget }
  | { type: 'create'; kind: TicketKind } | { type: 'action'; item: TicketDetail; option: DeskAction };

function roleAllows(section: DeskSection, role: HelpdeskRole | undefined) {
  if (!role) return true;
  if (section === 'vip') return role === 'coordinator' || role === 'vip-engineer';
  if (section === 'staff' || section === 'problems') return role === 'coordinator' || role === 'engineer' || role === 'vip-engineer';
  return true;
}
function supportsRoleBehalf(role: HelpdeskRole | undefined) {
  return !role || ['coordinator', 'engineer', 'vip-engineer'].includes(role);
}

export function HelpdeskWorkspace({ initialSection, initialTarget, close }: { initialSection?: DeskSection; initialTarget?: TicketTarget; close: () => void }) {
  const { state } = useSession();
  const type = useTypography();
  const styles = useStyles();
  const arrival = useArrival(45, 14);
  const [previewRole, setRole] = useState<HelpdeskRole>(() =>
    initialSection === 'staff' || initialSection === 'vip' || initialSection === 'problems' ? 'coordinator' : 'requester');
  const [chosen, setChosen] = useState<DeskSection>(initialSection ?? 'personal');
  const [direction, setDirection] = useState(0);
  const [panel, setPanel] = useState<Panel>(initialTarget ? { type: 'record', target: initialTarget } : { type: 'sections' });
  const [confirmation, setConfirmation] = useState('');
  if (state.kind !== 'active') return null;
  const role = frontendPreview ? previewRole : undefined;
  const caps = state.session.identity.capabilities;
  const allowed = (Object.keys(deskSectionCapabilities) as DeskSection[])
    .filter((section) => caps.includes(deskSectionCapabilities[section]) && roleAllows(section, role));
  const section = allowed.includes(chosen) ? chosen : allowed[0];
  const canCreate = caps.includes(helpdeskAccess.create);
  const canBehalf = caps.includes(helpdeskAccess.behalf) && supportsRoleBehalf(role);
  const canCreateProblem = caps.includes(helpdeskAccess.problemCreate) && (!role || role === 'coordinator');
  const lobby = () => { setPanel({ type: 'sections' }); setConfirmation(''); };
  const open = (target: TicketTarget) => {
    const kind = target.kind;
    setPanel({ type: 'record', target: 'id' in target ? { kind, id: target.id } : { kind, reference: target.reference } });
  };
  const finish = (item: TicketDetail) => {
    setConfirmation(item.reference + ' · ' + item.status);
    open(item);
  };
  const navigationVisible = panel.type === 'sections' || panel.type === 'record';
  const targetIsAvailable = (target: TicketTarget) => target.kind === 'problem'
    ? allowed.includes('problems') : allowed.some((item) => item === 'personal' || item === 'staff' || item === 'vip');
  const lanes: readonly string[] = ['personal', 'staff', 'vip', 'problems'];
  const listHeading = section === 'problems' ? 'Raise a problem' : 'Report an incident';

  return <Screen workspace keyboard>
    <WorkspaceHeading title="Service desk" context={state.session.identity.companyName} />
    <Animated.View style={[styles.content, arrival]}>
      {panel.type === 'sections' ? <TextAction label="Service overview" material="glass" testID="desk-overview" onPress={close} /> : null}
      {navigationVisible ? <>
        <View style={styles.wrap}>
          {allowed.map((item, index) => <SalesChoice key={item} label={deskSectionLabels[item]} selected={section === item && panel.type === 'sections'}
            testID={'desk-section-' + item} onPress={() => {
              setDirection(index >= allowed.indexOf(section) ? 14 : -14);
              setChosen(item); lobby();
            }} />)}
        </View>
        {role ? <View style={styles.group}>
          <Text style={type.caption}>Preview role</Text>
          <View style={styles.wrap}>
            {helpdeskRoles.map((item, index) => <SalesChoice key={item} label={helpdeskRoleLabels[index]}
              selected={item === role} testID={'desk-role-' + item} onPress={() => { setRole(item); setConfirmation(''); }} />)}
          </View>
        </View> : null}
      </> : null}
      {confirmation ? <Phase><Text style={styles.success} accessibilityLiveRegion="polite">{confirmation}</Text></Phase> : null}
      {panel.type === 'sections' && section ? <Phase key={section + '-' + role} shift={direction}>
        {lanes.includes(section) ? <>
          {(section === 'problems' ? canCreateProblem : section !== 'vip' && canCreate) ? <Action label={listHeading}
            testID="desk-report" onPress={() => setPanel({ type: 'create', kind: section === 'problems' ? 'problem' : 'incident' })} secondary /> : null}
          <TicketList lane={section as TicketLane} role={role} open={(target) => { setConfirmation(''); open(target); }} />
        </> : null}
        {section === 'inbox' ? <DeskInbox role={role} open={open} /> : null}
        {section === 'knowledge' ? <DeskKnowledge role={role} /> : null}
        {section === 'assets' ? <DeskAssets role={role} /> : null}
      </Phase> : null}
      {panel.type === 'record' ? targetIsAvailable(panel.target) ? <TicketRecord
        key={String(role) + '-' + panel.target.kind + '-' + ('id' in panel.target ? panel.target.id : panel.target.reference)}
        target={panel.target} role={role} back={lobby} open={open} edit={(item, option) => setPanel({ type: 'action', item, option })} /> : <Phase>
        <Text style={type.body}>This ticket is unavailable to your account.</Text><TextAction label="Back to tickets" onPress={lobby} />
      </Phase> : null}
      {panel.type === 'create' ? <TicketCreateForm key={panel.kind} kind={panel.kind} role={role} allowBehalf={canBehalf} cancel={lobby} onSaved={finish} /> : null}
      {panel.type === 'action' ? <TicketActionForm key={panel.item.id + '-' + panel.option.action} item={panel.item} option={panel.option}
        role={role} cancel={() => open(panel.item)} onSaved={finish} /> : null}
    </Animated.View>
  </Screen>;
}

const personalQueues: TicketQueue[] = ['all', 'open', 'resolved', 'closed'];
const problemQueues: TicketQueue[] = ['all', 'intake', 'assigned', 'working', 'resolved', 'closed'];
const staffQueues: TicketQueue[] = ['all', 'intake', 'assigned', 'working', 'hold', 'transfer', 'escalated', 'resolved', 'closed', 'unassigned-closed', 'rejected'];

function TicketList({ lane, role, open }: { lane: TicketLane; role?: HelpdeskRole; open: (target: TicketTarget) => void }) {
  const styles = useStyles();
  const type = useTypography();
  const [queue, setQueue] = useState<TicketQueue>(lane === 'personal' || lane === 'problems' || !role ? 'all' : role === 'coordinator' ? 'intake' : 'assigned');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const queues = lane === 'personal' ? personalQueues : lane === 'problems' ? problemQueues : staffQueues;
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient?.deskTickets(grant, lane, queue, { query, before, previewRole: role }, signal)
    ?? Promise.reject(new AuthError('unavailable')), [before, lane, query, queue, role]);
  const { result, reload } = useProtectedRead(read);
  return <>
    <SearchField label="Search tickets" placeholder="Reference, subject, or status" value={search} onChange={setSearch} testID="desk-search"
      onSubmit={() => { Keyboard.dismiss(); setPages([]); setQuery(search.trim()); }}
      onClear={search || query ? () => { setSearch(''); setPages([]); setQuery(''); } : undefined} />
    <View style={styles.wrap}>
      {queues.map((item) => <SalesChoice key={item} label={queueLabels[item]} selected={queue === item} testID={'desk-queue-' + item}
        onPress={() => { setPages([]); setQueue(item); }} />)}
    </View>
    {result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading tickets…</Text> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {result.kind === 'ready' ? <Phase key={queue + '-' + (before ?? 'first')} shift={queue === 'all' ? -9 : 9}>
      <Text style={type.caption} accessibilityLiveRegion="polite">{result.data.counts[queue]} {result.data.counts[queue] === 1 ? 'ticket' : 'tickets'}</Text>
      {result.data.items.length ? result.data.items.map((item) => <Pressable accessibilityRole="button" key={item.id} testID={'ticket-row-' + item.id}
        onPress={() => open({ kind: item.kind, id: item.id })} style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
        <View style={styles.split}><Text style={type.eyebrow}>{item.reference}</Text><Text style={type.caption}>{item.status}</Text></View>
        <Text style={styles.title}>{item.subject}</Text>
        <Text style={type.caption}>{[item.priority, item.vip && 'VIP', item.escalated && 'Escalated', item.assignedTo, deskDate(item.updatedAt)].filter(Boolean).join(' · ')}</Text>
      </Pressable>) : <Text style={type.body}>{query ? 'No tickets match this search.' : 'This queue is empty.'}</Text>}
      <DeskPager pages={pages} next={result.data.next} setPages={setPages} />
    </Phase> : null}
  </>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 15, marginTop: 12 },
  group: { gap: 7 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 },
  split: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 10 },
  tile: { padding: 14, borderRadius: 16, borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, gap: 5 },
  pressed: { backgroundColor: color.raised },
  title: { color: color.text, fontSize: 17, lineHeight: 23, fontWeight: '700' },
  success: { color: color.success, fontWeight: '700' },
}));
