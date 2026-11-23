import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Animated, I18nManager, Keyboard, Pressable, Text, View } from 'react-native';
import { AuthError, type Grant } from '../scm/auth-api';
import { authClient, frontendPreview } from '../scm/auth-config';
import { helpdeskAccess } from '../scm/helpdesk-contract';
import { useProtectedRead } from '../scm/protected-read';
import { serviceAccess, serviceActions, serviceQueues, serviceRoles, serviceSections, type CatalogItem, type ServiceChoice,
  type ServiceDetail, type ServiceLane, type ServiceNotice, type ServiceQueue, type ServiceRole, type ServiceSection,
  type ServiceTarget } from '../scm/service-contract';
import { openServiceFile } from '../scm/service-transfer';
import { useSession } from '../scm/session';
import { FormMessage, Phase, SearchField, TextAction } from './Access';
import { WorkspaceHeading } from './Brand';
import { useArrival } from './motion';
import { Action, DetailRecord, Screen, useTypography } from './Primitives';
import { SalesChoice, useSalesOperation } from './SalesControls';
import { ServiceActionEditor, ServiceEditor } from './ServiceForms';
import { DeskPager, DeskReadError, deskDate } from './TicketRecord';
import { WorkspaceTabs } from './Workspace';
import { createThemedStyles } from './theme';

type Panel = { type: 'home' } | { type: 'record'; target: ServiceTarget } | { type: 'create'; item: CatalogItem | 'outage' }
  | { type: 'action'; item: ServiceDetail; option: ServiceChoice };
const reviewers: ServiceRole[] = ['manager', 'receiving-manager', 'compliance'];
function previewAllows(section: ServiceSection, role?: ServiceRole) {
  if (!role) return true;
  if (section === 'approvals') return reviewers.includes(role);
  if (section === 'fulfillment') return !reviewers.includes(role) && role !== 'requester' && role !== 'peer';
  return true;
}

export function ServiceWorkspace({ initialSection, initialTarget, close }: {
  initialSection?: ServiceSection; initialTarget?: ServiceTarget; close: () => void;
}) {
  const { state } = useSession();
  const styles = useStyles();
  const type = useTypography();
  const arrival = useArrival(35, 22);
  const [chosen, setChosen] = useState<ServiceSection>(initialSection ?? 'catalog');
  const [shift, setShift] = useState(0);
  const [previewRole, setRole] = useState<ServiceRole>(initialSection === 'approvals' ? 'manager'
    : initialSection === 'fulfillment' ? 'coordinator' : 'requester');
  const [chooseRole, setChooseRole] = useState(false);
  const [panel, setPanel] = useState<Panel>(initialTarget ? { type: 'record', target: initialTarget } : { type: 'home' });
  const [feedback, setFeedback] = useState('');
  if (state.kind !== 'active') return null;
  const caps = state.session.identity.capabilities;
  const role = frontendPreview ? previewRole : undefined;
  const sections = (Object.keys(serviceSections) as ServiceSection[]).filter((entry) =>
    caps.includes(serviceSections[entry][1]) && previewAllows(entry, role));
  const section = sections.includes(chosen) ? chosen : sections[0];
  const canManage = caps.includes(serviceAccess.manageOutages) && (!role || role === 'coordinator');
  const open = ({ kind, id }: ServiceTarget) => { setFeedback(''); setPanel({ type: 'record', target: { kind, id } }); };
  const saved = (item: ServiceDetail) => { open(item); setFeedback(item.reference + ' · ' + item.status); };
  const goHome = () => { setFeedback(''); setPanel({ type: 'home' }); };
  const canSeeIncident = caps.some((cap) => cap === helpdeskAccess.incidents || cap === helpdeskAccess.staff || cap === helpdeskAccess.vip);
  const navigation = panel.type === 'home' || panel.type === 'record';

  return <Screen workspace keyboard>
    <WorkspaceHeading title="Requests and outages" context={role ? state.session.identity.companyName + ' · Sample data' : state.session.identity.companyName} />
    <Animated.View style={[styles.body, arrival]}>
      {panel.type === 'home' ? <TextAction label="Service overview" material="glass" testID="service-overview" onPress={close} /> : null}
      {navigation ? <>
        <View style={styles.wrap}>
          {sections.map((entry, index) => <SalesChoice key={entry} label={serviceSections[entry][0]}
            testID={'service-section-' + entry} selected={panel.type === 'home' && section === entry} onPress={() => {
              setShift((index >= sections.indexOf(section) ? 14 : -14) * (I18nManager.isRTL ? -1 : 1));
              setChosen(entry); goHome();
            }} />)}
        </View>
        {role ? <>
          <TextAction label={'Preview role · ' + serviceRoles[role]} testID="service-preview-role" onPress={() => setChooseRole(!chooseRole)} />
          {chooseRole ? <Phase shift={10}><View style={styles.wrap}>
            {(Object.keys(serviceRoles) as ServiceRole[]).map((entry) => <SalesChoice key={entry} label={serviceRoles[entry]}
              selected={entry === role} testID={'service-role-' + entry} onPress={() => {
                setChooseRole(false); setFeedback(''); setRole(entry);
              }} />)}
          </View></Phase> : null}
        </> : null}
      </> : null}
      {feedback ? <Phase><Text style={styles.success} accessibilityLiveRegion="polite">{feedback}</Text></Phase> : null}
      {panel.type === 'home' && section ? <Phase key={section + '-' + role} shift={shift}>
        {section === 'catalog' ? <RequestCatalog role={role} pick={(item) => setPanel({ type: 'create', item })}
          canCreate={caps.includes(serviceAccess.create)} /> : section === 'inbox' ? <ServiceInbox role={role} open={open} /> : <>
          {section === 'outages' && canManage ? <Action label="Schedule an outage" testID="service-new-outage" secondary
            onPress={() => setPanel({ type: 'create', item: 'outage' })} /> : null}
          <ServiceQueueView lane={section} role={role} open={open} />
        </>}
      </Phase> : null}
      {panel.type === 'record' ? <ServiceRecord key={panel.target.kind + '-' + panel.target.id + '-' + role}
        target={panel.target} role={role} open={open} back={goHome} canSeeIncident={canSeeIncident}
        edit={(item, option) => { setFeedback(''); setPanel({ type: 'action', item, option }); }} /> : null}
      {panel.type === 'create' ? <ServiceEditor role={role} cancel={goHome} onSaved={saved}
        check={() => { setChosen(panel.item === 'outage' ? 'outages' : 'personal'); goHome(); }} editor={panel.item === 'outage'
        ? { kind: 'outage', catalogId: 'outage', name: 'Schedule an outage', allowBehalf: false }
        : { kind: panel.item.kind, catalogId: panel.item.id, name: panel.item.name, allowBehalf: panel.item.kind === 'catalog'
          && caps.includes(serviceAccess.behalf) && (!role || role === 'coordinator') }} /> : null}
      {panel.type === 'action' ? panel.option.action === 'resubmit' || panel.option.action === 'revise'
        ? <ServiceEditor role={role} cancel={() => open(panel.item)} onSaved={saved} editor={{ kind: panel.item.kind, catalogId: panel.item.catalogId,
          name: serviceActions[panel.option.action], allowBehalf: false, item: panel.item, option: panel.option }} />
        : <ServiceActionEditor item={panel.item} option={panel.option} role={role} cancel={() => open(panel.item)} onSaved={saved} /> : null}
      {panel.type === 'home' && !section ? <Text style={type.body}>No service workspaces are available for this account.</Text> : null}
    </Animated.View>
  </Screen>;
}

function RequestCatalog({ role, pick, canCreate }: { role?: ServiceRole; pick: (item: CatalogItem) => void; canCreate: boolean }) {
  const type = useTypography();
  const styles = useStyles();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient?.serviceCatalog(grant, { query, previewRole: role }, signal)
    ?? Promise.reject(new AuthError('unavailable')), [query, role]);
  const { result, reload } = useProtectedRead(read);
  return <>
    <SearchField label="Search the catalog" placeholder="Service or form name" value={search} onChange={setSearch} testID="service-catalog-search"
      onSubmit={() => { Keyboard.dismiss(); setQuery(search.trim()); }}
      onClear={search || query ? () => { setSearch(''); setQuery(''); } : undefined} />
    {result.kind === 'loading' ? <Text style={type.caption}>Loading catalog…</Text> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {result.kind === 'ready' && !result.data.length ? <Text style={type.body}>No services match this search.</Text> : null}
    {result.kind === 'ready' ? [true, false].map((general) => {
      const entries = result.data.filter(({ kind }) => (kind === 'catalog') === general);
      return entries.length ? <Phase key={String(general)} shift={general ? 10 : 16}>
        <Text accessibilityRole="header" style={styles.heading}>{general ? 'Service catalog' : 'E-forms'}</Text>
        {entries.map((entry) => <Pressable key={entry.id} testID={'service-catalog-' + entry.id} accessibilityRole="button"
          disabled={!canCreate} accessibilityState={{ disabled: !canCreate }}
          style={({ pressed }) => [styles.card, pressed && styles.pressed]} onPress={() => pick(entry)}>
          <Text style={styles.heading}>{entry.name}</Text><Text style={type.caption}>{entry.summary}</Text>
        </Pressable>)}
      </Phase> : null;
    }) : null}
  </>;
}

const queuesByLane: Record<ServiceLane, ServiceQueue[]> = {
  personal: ['all', 'approval', 'queued', 'working', 'returned', 'rejected', 'fulfilled', 'closed'],
  approvals: ['approval'], fulfillment: ['all', 'queued', 'working'], outages: ['all', 'scheduled', 'active', 'resolved'],
};
function ServiceQueueView({ lane, role, open }: { lane: ServiceLane; role?: ServiceRole; open: (item: ServiceTarget) => void }) {
  const type = useTypography();
  const styles = useStyles();
  const queues = queuesByLane[lane];
  const [queue, setQueue] = useState<ServiceQueue>(queues[0]);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    authClient?.serviceList(grant, lane, queue, { before, query, previewRole: role }, signal)
    ?? Promise.reject(new AuthError('unavailable')), [before, lane, query, queue, role]);
  const { result, reload } = useProtectedRead(read);
  return <>
    <SearchField label={lane === 'outages' ? 'Search outages' : 'Search requests'} placeholder="Title, reference, or status" value={search}
      onChange={setSearch} testID="service-list-search" onSubmit={() => { Keyboard.dismiss(); setPages([]); setQuery(search.trim()); }}
      onClear={search || query ? () => { setSearch(''); setQuery(''); setPages([]); } : undefined} />
    {queues.length > 1 ? <View style={styles.wrap}>{queues.map((entry) => <SalesChoice key={entry} selected={entry === queue}
      label={serviceQueues[entry]} testID={'service-queue-' + entry} onPress={() => { setPages([]); setQueue(entry); }} />)}</View> : null}
    {result.kind === 'loading' ? <Text style={type.caption}>Loading {lane === 'outages' ? 'outages' : 'requests'}…</Text> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {result.kind === 'ready' ? <Phase key={queue + '-' + (before ?? 'first')} shift={queue === 'all' ? -9 : 9}>
      {result.data.items.length ? result.data.items.map((item) => <Pressable key={item.id} accessibilityRole="button" testID={'service-row-' + item.id}
        onPress={() => open(item)} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
        <View style={styles.split}>
          <Text style={type.eyebrow}>{item.reference}</Text><Text style={type.caption}>{item.status}</Text>
        </View>
        <Text style={styles.heading}>{item.title}</Text>
        <Text style={type.caption}>{[item.stage, item.assignedTo || item.requester, deskDate(item.updatedAt)].filter(Boolean).join(' · ')}</Text>
        {item.affected ? <Text style={styles.impact}>Affected by an active outage</Text> : null}
      </Pressable>) : <Text style={type.body}>{query ? 'No matching records.' : 'There are no records in this queue.'}</Text>}
      <DeskPager pages={pages} next={result.data.next} setPages={setPages} />
    </Phase> : null}
  </>;
}

function ServiceRecord({ target, role, back, open, edit, canSeeIncident }: { target: ServiceTarget; role?: ServiceRole; back: () => void;
  open: (target: ServiceTarget) => void; edit: (item: ServiceDetail, option: ServiceChoice) => void; canSeeIncident: boolean }) {
  const type = useTypography();
  const styles = useStyles();
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    authClient?.serviceDetail(grant, target, role, signal) ?? Promise.reject(new AuthError('unavailable')), [target, role]);
  const { result, reload } = useProtectedRead(read);
  const [view, setView] = useState({ index: 0, shift: 0 });
  const panes = target.kind === 'outage' ? ['Details', 'History'] : ['Details', 'History', 'Files'];
  const item = result.kind === 'ready' ? result.data : null;
  return <Phase shift={14}>
    <TextAction label="Back to requests" testID="service-record-back" onPress={back} />
    {result.kind === 'loading' ? <Text style={type.caption}>Loading record…</Text> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {item ? <>
      <View style={styles.split}><Text style={type.eyebrow}>{item.reference}</Text>
        <Text style={type.caption} accessibilityLiveRegion="polite">{item.status}</Text></View>
      <Text accessibilityRole="header" style={styles.title}>{item.title}</Text>
      <Text style={type.body}>{item.description}</Text>
      {item.outage ? <View style={styles.card}>
        <Text style={styles.impact}>Affected by an active outage</Text>
        <TextAction label={item.outage.title} testID="service-linked-outage" onPress={() => open({ kind: 'outage', id: item.outage!.id })} />
      </View> : null}
      {item.actions.length ? <View style={styles.wrap}>{item.actions.map((option) => <TextAction key={option.action}
        label={serviceActions[option.action]} material="glass" testID={'service-action-' + option.action} onPress={() => edit(item, option)} />)}</View> : null}
      <WorkspaceTabs labels={panes} index={view.index} onSelect={(index) => setView((old) => index === old.index ? old
        : { index, shift: (index > old.index ? 14 : -14) * (I18nManager.isRTL ? -1 : 1) })} />
      <Phase key={view.index} shift={view.shift}>
        {view.index === 0 ? <>
          {item.route.length ? <ServiceProgress item={item} /> : null}
          <DetailRecord rows={[
            ...(item.requester ? [['Requester', item.requester], ['Reported by', item.reportedBy]] as const : []),
            ...(item.assignedTo ? [['Assigned to', item.assignedTo]] as const : []),
            ...item.fields.map(({ label, value }) => [label, value] as const),
          ]} />
          {canSeeIncident && item.incident ? <TextAction label={'Related incident · ' + item.incident} testID="service-linked-incident" onPress={() =>
            router.push({ pathname: '/helpdesk', params: { section: 'staff', kind: 'incident', reference: item.incident } })} /> : null}
        </> : view.index === 1 ? <ServiceHistory target={target} role={role} /> : <ServiceEvidence item={item} role={role} />}
      </Phase>
    </> : null}
  </Phase>;
}
function ServiceProgress({ item }: { item: ServiceDetail }) {
  const type = useTypography();
  const styles = useStyles();
  const last = item.route.at(-1);
  const current = item.route.find(({ state }) => state === 'current');
  const finished = item.route.filter(({ state }) => state === 'complete').length;
  return <Phase key={item.state + '-' + item.stage} shift={11}>
    <View style={styles.progress} accessibilityLabel={finished + ' of ' + item.route.length + ' stages complete'}>
      <Text style={styles.heading} accessibilityRole="header">{item.stage}</Text>
      {item.route.map((stage, index) => <View key={index} style={styles.stage}>
        <View style={[styles.stageMark, stage.state === 'complete' && styles.stageComplete, stage.state === 'current' && styles.stageCurrent]} />
        <Text style={[type.body, stage === current && styles.current]}>{stage.label}</Text>
        {stage.state === 'complete' || (stage === last && item.state === 'closed') ? <Text style={type.caption}>Complete</Text>
          : stage.state === 'current' ? <Text style={type.caption}>Current</Text> : null}
      </View>)}
    </View>
  </Phase>;
}
function ServiceHistory({ target, role }: { target: ServiceTarget; role?: ServiceRole }) {
  const styles = useStyles();
  const type = useTypography();
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    authClient?.serviceEvents(grant, target, before, role, signal) ?? Promise.reject(new AuthError('unavailable')), [before, target, role]);
  const { result, reload } = useProtectedRead(read);
  if (result.kind === 'loading') return <Text style={type.caption}>Loading history…</Text>;
  if (result.kind === 'error') return <DeskReadError code={result.code} reload={reload} />;
  return <Phase key={before ?? 'first'} shift={8}>
    {result.data.items.length ? result.data.items.map((event) => <View key={event.id} style={styles.card}>
      <Text style={styles.heading}>{event.label}</Text>
      <Text style={type.caption}>{event.actor} · {deskDate(event.at)}{event.channel === 'staff' ? ' · Staff only' : ''}</Text>
      {event.note ? <Text style={type.body}>{event.note}</Text> : null}
    </View>) : <Text style={type.body}>No activity is available yet.</Text>}
    <DeskPager pages={pages} next={result.data.next} setPages={setPages} />
  </Phase>;
}
function ServiceEvidence({ item, role }: { item: ServiceDetail; role?: ServiceRole }) {
  const type = useTypography();
  const operation = useSalesOperation();
  const [progress, setProgress] = useState('');
  if (!item.files.length) return <Text style={type.body}>No files are attached.</Text>;
  return <>
    {item.files.map((file) => <View key={file.id}>
      {file.channel === 'staff' ? <Text style={type.caption}>Staff only</Text> : null}
      <TextAction label={file.name} testID={'service-file-' + file.id} disabled={operation.busy} onPress={() => {
        setProgress('Preparing attachment…');
        void operation.run((grant, signal) => openServiceFile(grant, item, file, role, signal, (value) => {
          if (!signal.aborted && value !== null) setProgress('Preparing attachment… ' + value + '%');
        }, () => { if (!signal.aborted) setProgress(''); }), () => setProgress(''));
      }} />
    </View>)}
    {operation.busy && progress ? <Text style={type.caption} accessibilityLiveRegion="polite">{progress}</Text> : null}
    {operation.message ? <FormMessage message={operation.message} /> : null}
  </>;
}
function ServiceInbox({ role, open }: { role?: ServiceRole; open: (target: ServiceTarget) => void }) {
  const type = useTypography();
  const styles = useStyles();
  const operation = useSalesOperation();
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    authClient?.serviceInbox(grant, before, role, signal) ?? Promise.reject(new AuthError('unavailable')), [before, role]);
  const { result, reload } = useProtectedRead(read);
  function select(notice: ServiceNotice, openRecord: boolean) {
    if (!authClient || operation.busy) return;
    void operation.run(async (grant, signal) => {
      if (openRecord) {
        await authClient!.serviceDetail(grant, notice.target, role, signal);
        if (notice.read) return;
      }
      await authClient!.markServiceNotice(grant, notice.id, openRecord || !notice.read, role, signal);
    }, () => { if (openRecord) open(notice.target); else reload(); });
  }
  return <Phase shift={10}>
    {operation.message ? <FormMessage message={operation.message} /> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {result.kind === 'loading' ? <Text style={type.caption}>Loading updates…</Text> : null}
    {result.kind === 'ready' ? <>
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.heading}>{result.data.unread} unread</Text>
      {result.data.items.length ? result.data.items.map((notice) => <View style={styles.card} key={notice.id}>
        <View style={styles.split}><Text style={styles.heading}>{notice.title}</Text>{!notice.read ? <Text style={type.eyebrow}>Unread</Text> : null}</View>
        <Text style={type.caption}>{notice.message} · {deskDate(notice.at)}</Text>
        <View style={styles.wrap}>
          <TextAction label="Open record" disabled={operation.busy} testID={'service-notice-' + notice.id} onPress={() => select(notice, true)} />
          <TextAction label={notice.read ? 'Mark unread' : 'Mark read'} disabled={operation.busy} onPress={() => select(notice, false)} />
        </View>
      </View>) : <Text style={type.body}>You have no service updates.</Text>}
      <DeskPager pages={pages} next={result.data.next} setPages={setPages} />
    </> : null}
  </Phase>;
}
const useStyles = createThemedStyles((color) => ({
  body: { gap: 12, marginTop: 14 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 7 },
  split: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 },
  card: { backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1, borderRadius: 17, padding: 14, gap: 5 },
  pressed: { backgroundColor: color.raised },
  progress: { backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1, borderRadius: 18, padding: 16, gap: 9 },
  stage: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stageMark: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.edge },
  stageComplete: { backgroundColor: color.success },
  stageCurrent: { backgroundColor: color.blue },
  current: { color: color.blue, fontWeight: '700' },
  impact: { color: color.blue, fontWeight: '700' },
  success: { color: color.success, fontWeight: '700' },
  heading: { color: color.text, fontSize: 17, lineHeight: 23, fontWeight: '700' },
  title: { color: color.text, fontSize: 25, lineHeight: 32, fontWeight: '700' },
}));
