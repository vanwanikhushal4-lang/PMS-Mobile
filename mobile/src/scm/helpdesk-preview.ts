import { validKickoffFilename } from './kickoff-contract.ts';
import { salesRecord } from './sales-contract.ts';
import type { createAdminPreview } from './admin-preview.ts';
import type { AdminValues } from './admin-contract.ts';
import { workingMinutes, workingTarget } from './admin-preview-helpers.ts';
import type { ReportFact } from './reports-preview.ts';
import {
  deskAction, deskId, deskKind, deskReference, helpdeskLanes, helpdeskQueues, slaFields, stateLabels, ticketActions,
  type DeskAction, type DeskAsset, type DeskCategory, type DeskChannels, type DeskChoice, type DeskGroup, type DeskNotice, type DeskPickedFile,
  type HelpdeskRole, type KnowledgeArticle, type TicketAction, type TicketDetail, type TicketEvent, type TicketKind, type TicketLane,
  type TicketLink, type TicketQueue, type TicketRow, type TicketState,
} from './helpdesk-contract.ts';

type Actor = DeskChoice & { role: HelpdeskRole; vip: boolean };
type Item = Omit<TicketDetail, 'actions' | 'linked'> & {
  requesterId: string; reporterId: string; ownerId: string; links: number[]; events: TicketEvent[]; heldFrom?: TicketState;
  firstAcceptedAt?: string;
  slaClock?: { pause: boolean; calendar: AdminValues };
};
const actors: Actor[] = [
  { id: '1001', label: 'Riya Patel', role: 'requester', vip: false },
  { id: '1002', label: 'Samira Roy', role: 'other-requester', vip: false },
  { id: '21', label: 'Noor Paul', role: 'coordinator', vip: true },
  { id: '31', label: 'Dev Singh', role: 'engineer', vip: false },
  { id: '32', label: 'Mira Das', role: 'vip-engineer', vip: true },
];
const vipUser: DeskChoice & { vip: boolean } = { id: '1003', label: 'Kabir Mehta', vip: true };
const assets: (DeskAsset & { owner: string })[] = [
  { id: 'asset-81', code: 'LT-081', label: 'Assigned laptop', category: 'Laptop', location: 'Mumbai · Floor 3', status: 'In use', owner: '1001' },
  { id: 'asset-82', code: 'LT-082', label: 'Support laptop', category: 'Laptop', location: 'Mumbai · Support desk', status: 'In use', owner: '1002' },
  { id: 'asset-83', code: 'LT-083', label: 'Executive laptop', category: 'Laptop', location: 'Mumbai · Floor 5', status: 'In use', owner: vipUser.id },
];
const articles: KnowledgeArticle[] = [
  { id: 502, title: 'Report a VPN connection problem', summary: 'Collect the details that help the service desk investigate a VPN incident.',
    category: 'Network', steps: ['Confirm that your regular internet connection works.', 'Note the time and the VPN error message.',
      'Raise an incident under Network › VPN and include those details.'],
    files: [{ id: 820, name: 'VPN support checklist.txt', mimeType: 'text/plain', channel: 'public' }] },
  { id: 501, title: 'Find your asset tag', summary: 'Locate the device tag before reporting a hardware issue.',
    category: 'Devices', steps: ['Look for the asset label on the device.', 'Match the tag to your device under Assets.'], files: [] },
];
const closed = ['closed', 'unassigned-closed', 'rejected'];
const noteRequired = ['reply', 'work-note', 'hold', 'request-reassignment', 'escalate', 'resolve', 'close', 'reopen', 'close-unassigned',
  'reject', 'record-rca', 'record-fix', 'resolve-problem'];
const fileActions = ['reply', 'work-note', 'hold', 'resolve', 'reopen', 'record-rca', 'record-fix', 'resolve-problem'];
const assignActions = ['assign', 'reassign'];
const baseClock = Date.UTC(2026, 10, 20, 9);
const stamp = (offset: number) => new Date(baseClock + offset * 60_000).toISOString().replace('.000', '');

function staff(actor: Actor) {
  return ['coordinator', 'engineer', 'vip-engineer'].includes(actor.role);
}
function canSee(item: Item, actor: Actor) {
  return actor.role === 'coordinator' || personalIncident(item, actor)
    || (staff(actor) && item.ownerId === actor.id && (!item.vip || actor.vip));
}
function personalIncident(item: Item, actor: Actor) {
  return item.kind === 'incident' && (item.requesterId === actor.id || item.reporterId === actor.id);
}
function available(item: Item, actor: Actor): TicketAction[] {
  if (closed.includes(item.state)) return item.kind === 'incident' && item.state === 'closed' && item.requesterId === actor.id ? ['reopen'] : [];
  const self = actor.id === item.requesterId && item.kind === 'incident';
  if (actor.role === 'coordinator') {
    if (item.state === 'resolved') return item.kind === 'incident' ? ['reply', 'close'] : ['close', 'link-incident', 'unlink-incident'];
    const ownerActions: TicketAction[] = item.ownerId ? ['reassign'] : ['assign'];
    if (item.kind === 'problem') return [...ownerActions, 'link-incident', 'unlink-incident'];
    return [...ownerActions, 'reply', ...(item.state === 'hold' ? ['resume' as const] : ['hold' as const]),
      ...(!item.escalated ? ['escalate' as const] : []),
      ...(!item.ownerId && ['new', 'reopened'].includes(item.state) ? ['close-unassigned' as const, 'reject' as const] : [])];
  }
  if (staff(actor) && item.ownerId === actor.id && canSee(item, actor)) {
    if (item.state === 'resolved') return item.kind === 'incident' ? ['reply'] : [];
    if (item.kind === 'problem') {
      if (item.state === 'assigned') return ['accept'];
      if (item.state === 'rca') return ['record-rca', 'work-note', 'link-incident', 'unlink-incident'];
      if (item.state === 'fix') return ['record-fix', 'work-note', 'link-incident', 'unlink-incident', ...(item.fix ? ['resolve-problem' as const] : [])];
    }
    if (item.state === 'assigned') return ['accept', 'request-reassignment'];
    if (item.state === 'working') return ['reply', 'work-note', 'hold', 'request-reassignment', 'resolve'];
    if (item.state === 'hold') return ['work-note', 'resume', 'request-reassignment'];
  }
  if (self) return item.state === 'resolved' ? ['reply', 'confirm-close', 'reopen'] : ['reply'];
  return [];
}

export function createHelpdeskPreview(admin: ReturnType<typeof createAdminPreview>) {
  let counter = 2000;
  const items: Item[] = [];
  const attachments = new Map<number, DeskPickedFile>();
  const receipts = new Map<string, { fingerprint: string; item: Item }>();
  const inbox = new Map<string, DeskNotice[]>();
  const channels: DeskChannels = { email: false, push: false, available: { email: false, push: false } };
  const updated = () => stamp(counter - 2000);
  const next = () => ++counter;
  const revision = () => String(counter).padEnd(43, '_');
  const choices = (resource: string, parent?: [string, string]): DeskChoice[] => admin.active(resource)
    .filter(({ fields }) => !parent || fields[parent[0]] === parent[1]).map(({ code, fields }) => ({ id: code, label: fields.name })).slice(0, 50);
  const intake = (problem = false) => ({
    subjects: choices('subjects'),
    categories: choices(problem ? 'problem-categories' : 'incident-categories').map<DeskCategory>((category) => ({
      ...category, subcategories: problem ? [] : choices('incident-subcategories', ['category', category.id]).slice(0, 40)
        .map((subcategory) => ({ ...subcategory, children: choices('incident-classifications', ['parent', subcategory.id]) })),
    })),
    priorities: choices('priorities').slice(0, 30).map<DeskGroup>((priority) => ({
      ...priority, children: choices('severities', ['priority', priority.id]),
    })),
  });
  const publishedKnowledge = () => [...articles, ...admin.active('knowledge').filter(({ fields }) => fields.body.trim())
    .map(({ id, fields }) => ({ id, title: fields.name, summary: fields.summary, category: fields.category,
      steps: fields.body.split('\n').filter((line) => !!line.trim()).slice(0, 30), files: [] }))];
  const serviceTargets = (item: Item) => {
    const targets = admin.targets(updated(), item.vip ? 'vip' : 'incident');
    if (!item.sla) return;
    item.sla.policy = targets?.policy ?? 'No active service target';
    item.sla.times.respondBy = targets?.responseAt ?? '';
    item.sla.times.resolveBy = targets?.resolutionAt ?? '';
    item.slaClock = targets?.clock;
  };
  function endHold(item: Item) {
    const times = item.sla?.times;
    if (!times?.holdSince) return;
    const clock = item.slaClock;
    if (clock?.pause) {
      const elapsed = workingMinutes(times.holdSince, updated(), clock.calendar);
      if (elapsed > 0) for (const key of ['respondBy', 'resolveBy'] as const) {
        if (Date.parse(times[key]) > Date.parse(times.holdSince)) times[key] = workingTarget(times[key], elapsed, clock.calendar) ?? times[key];
      }
    }
    times.holdSince = '';
  }
  const pickActor = (role: unknown) => actors.find((actor) => actor.role === (role ?? 'requester'));
  const choicesOnBehalf = (actor: Actor) => actor.role === 'coordinator' ? [actors[0], actors[1], vipUser]
    : actor.role === 'engineer' ? [actors[0]] : actor.role === 'vip-engineer' ? [vipUser] : [];
  const sanitizedAsset = ({ id, label, code, category, location, status }: DeskAsset): DeskAsset => ({ id, label, code, category, location, status });
  const ownAssets = (id: string) => assets.filter((asset) => asset.owner === id).map(sanitizedAsset);
  const link = ({ kind, id, reference, subject, status }: Item): TicketLink => ({ kind, id, reference, subject, status });
  const row = (item: Item): TicketRow => ({ ...link(item), requester: item.requester, assignedTo: item.assignedTo,
    priority: item.priority, vip: item.vip, escalated: item.escalated, updatedAt: item.updatedAt, state: item.state });
  const options = (item: Item, actor: Actor): DeskAction[] => available(item, actor).map<DeskAction>((action) => ({
    action, note: noteRequired.includes(action) ? 'required' : action === 'accept' ? 'none' : 'optional', file: fileActions.includes(action),
    people: assignActions.includes(action) ? actors.filter((entry) => (entry.role === 'engineer' || entry.role === 'vip-engineer')
      && (!item.vip || entry.vip) && entry.id !== item.ownerId).map(({ id, label }) => ({ id, label })) : [],
    incidents: action === 'link-incident' || action === 'unlink-incident' ? items.filter((entry) => entry.kind === 'incident'
      && canSee(entry, actor) && (action === 'link-incident' ? !item.links.includes(entry.id) : item.links.includes(entry.id)))
      .slice(0, 50).map(link) : [],
  })).filter(({ action, people, incidents }) => {
    if (assignActions.includes(action)) return people.length > 0;
    return (action !== 'link-incident' && action !== 'unlink-incident') || incidents.length > 0;
  });
  const staffView = (item: Item, actor: Actor) => staff(actor) && (actor.role === 'coordinator' || item.ownerId === actor.id);
  function snapshot(item: Item, actor: Actor) {
    const internal = staffView(item, actor);
    const { description, category, subcategory, classification, severity, reportedBy, asset, sla, resolution } = item;
    return { ...row(item), type: 'ticket-detail', revision: item.revision, description, category, subcategory, classification, severity, reportedBy,
      asset, sla, resolution, cause: internal ? item.cause : '', fix: internal ? item.fix : '', workaround: internal ? item.workaround : '',
      files: item.files.filter(({ channel }) => channel === 'public' || internal),
      linked: items.filter((entry) => item.links.includes(entry.id) && canSee(entry, actor)).slice(0, 50).map(link), actions: options(item, actor) };
  }
  function notice(item: Item, to: string, title: string, message: string) {
    if (!to) return;
    const data = inbox.get(to) ?? [];
    inbox.set(to, [{ id: next(), at: updated(), title, message, read: false, target: link(item) }, ...data]);
  }
  function visibleNotices(actor: Actor) {
    return (inbox.get(actor.id) ?? []).filter(({ target }) => items.some((item) =>
      item.kind === target.kind && item.id === target.id && canSee(item, actor)));
  }
  function emit(item: Item, actor: Actor, action: string, note: string, channel: TicketEvent['channel']) {
    next();
    item.status = stateLabels[item.state];
    item.revision = revision();
    item.updatedAt = updated();
    item.events = [{ id: counter, action, at: updated(), actor: actor.label, note, status: item.status, channel }, ...item.events];
    if (item.sla) {
      item.sla.state = item.state === 'hold' && item.slaClock?.pause ? 'Paused' : item.state === 'resolved' || closed.includes(item.state) ? 'Finished'
        : item.escalated ? 'Escalated' : 'Active';
    }
  }
  function base(kind: TicketKind, id: number, subject: string, requester: DeskChoice, reporter: Actor, vip = false): Item {
    const times = Object.fromEntries(slaFields.map(([key]) => [key, ''])) as NonNullable<Item['sla']>['times'];
    times.createdAt = updated();
    times.respondBy = stamp(counter - 2000 + (vip ? 15 : 60));
    times.resolveBy = stamp(counter - 2000 + (vip ? 60 : 240));
    return {
      kind, id, reference: (kind === 'problem' ? 'PRB-' : 'INC-') + id, subject, requester: requester.label, requesterId: requester.id, reporterId: reporter.id,
      assignedTo: '', ownerId: '', state: 'new', status: 'New', priority: vip ? 'High' : 'Standard', vip, escalated: false, updatedAt: updated(),
      revision: revision(), description: 'Review the reported service issue.', category: 'Network', subcategory: 'VPN', classification: '',
      severity: 'Single user', reportedBy: reporter.label, asset: null, sla: kind === 'incident' ? { policy: vip ? 'Sample VIP policy' : 'Sample service policy',
        state: 'Active', times } : null, cause: '', fix: '', workaround: '', resolution: '', events: [], links: [], files: [],
    };
  }
  function seed(kind: TicketKind, id: number, subject: string, requester: DeskChoice, state: TicketState, vip = false, owner?: Actor) {
    const reporter = actors.find(({ id }) => id === requester.id) ?? actors[2];
    const item = base(kind, id, subject, requester, reporter, vip);
    serviceTargets(item);
    item.state = state;
    item.ownerId = owner?.id ?? '';
    item.assignedTo = owner?.label ?? '';
    const times = item.sla?.times;
    if (times && owner) times.assignedAt = updated();
    if (times && (state === 'working' || state === 'resolved')) item.firstAcceptedAt = times.acceptedAt = updated();
    if (state === 'resolved') {
      item.resolution = 'The requester confirmed that the connection works.';
      if (times) times.resolvedAt = updated();
    }
    emit(item, actors[2], 'Ticket recorded', 'Review the reported issue.', kind === 'problem' ? 'staff' : 'public');
    items.push(item);
    return item;
  }
  seed('incident', 1035, 'Accounting portal connection restored', actors[0], 'resolved', false, actors[3]);
  seed('incident', 1036, 'Video call connection restored', actors[0], 'resolved', false, actors[4]);
  seed('incident', 1037, 'Intermittent office Wi-Fi', actors[0], 'working', false, actors[3]);
  seed('incident', 1038, 'Cannot reach network printer', actors[0], 'working', false, actors[4]);
  seed('incident', 1039, 'Shared drive is unavailable', actors[0], 'new');
  seed('incident', 1040, 'Cannot connect to the guest network', actors[0], 'new');
  seed('incident', 1041, 'Dashboard fails to load on VPN', actors[0], 'new');
  seed('problem', 1090, 'Recurring VPN interruptions', actors[2], 'assigned', false, actors[3]);
  seed('incident', 1045, 'Executive connection interrupted', vipUser, 'new', true);
  seed('incident', 1044, 'Docking station disconnected', actors[1], 'new');
  const resolved = seed('incident', 1043, 'Laptop update completed', actors[0], 'resolved', false, actors[3]);
  const primary = seed('incident', 1042, 'VPN connection drops during sign-in', actors[0], 'new');
  primary.asset = ownAssets(actors[0].id)[0];
  notice(primary, actors[2].id, 'New incident', 'A new incident is ready for intake.');
  notice(resolved, actors[0].id, 'Incident resolved', resolved.resolution);

  function laneItems(lane: TicketLane, actor: Actor, query: string) {
    return items.filter((item) => canSee(item, actor) && (lane === 'personal' ? personalIncident(item, actor)
      : (actor.role === 'coordinator' || item.ownerId === actor.id) &&
        (lane === 'problems' ? item.kind === 'problem' : item.kind === 'incident' && item.vip === (lane === 'vip')))
      && [item.reference, item.subject, item.status, item.requester, item.assignedTo].join(' ').toLowerCase().includes(query));
  }
  function queueMatches(item: Item, queue: TicketQueue) {
    switch (queue) {
      case 'all': return true;
      case 'open': return !closed.includes(item.state) && item.state !== 'resolved';
      case 'intake': return item.state === 'new' || item.state === 'reopened';
      case 'closed': return closed.includes(item.state);
      case 'working': return ['working', 'rca', 'fix'].includes(item.state);
      case 'escalated': return item.escalated && !closed.includes(item.state) && item.state !== 'resolved';
      default: return item.state === queue;
    }
  }
  function recent<T extends { id: number }>(items: T[], before: unknown) {
    const rows = items.filter(({ id }) => !deskId(before) || id < before).sort((a, b) => b.id - a.id);
    const page = rows.slice(0, 30);
    return { items: page, next: rows.length > 30 ? page.at(-1)?.id : null };
  }
  const authorizedRecipient = (id: unknown, actor: Actor) => id === undefined || id === actor.id
    ? actor : choicesOnBehalf(actor).find((entry) => entry.id === id);
  const fileFrom = (value: unknown): DeskPickedFile | null => {
    const { uri, name, mimeType } = salesRecord(value) ?? {};
    return typeof uri === 'string' && !!uri && typeof name === 'string' && validKickoffFilename(name)
      && typeof mimeType === 'string' && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mimeType) ? { uri, name, mimeType } : null;
  };
  function saveFile(item: Item, file: DeskPickedFile, channel: TicketEvent['channel']) {
    const id = next();
    attachments.set(id, file);
    item.files = [{ id, name: file.name, mimeType: file.mimeType, channel }, ...item.files];
  }

  function handle<T>(path: string | undefined, input: Record<string, unknown>, respond: (body: object, status?: number) => T) {
    if (!path?.startsWith('helpdesk/')) return null;
    const reject = (status = 400, reason = 'invalid-ticket') => respond({ kind: 'rejected', reason }, status);
    const actor = pickActor(input.previewRole);
    if (!actor) return reject(403);
    const query = typeof input.query === 'string' ? input.query.trim().toLowerCase() : '';
    const fits = (text: string) => text.toLowerCase().includes(query);
    if (path === 'helpdesk/options') {
      const recipient = authorizedRecipient(input.requesterId, actor);
      if (!recipient) return reject(403);
      return respond({ type: 'desk-options', ...intake(input.kind === 'problem'), assets: ownAssets(recipient.id).filter((asset) => fits(asset.label + ' ' + asset.code)),
        requesters: choicesOnBehalf(actor).filter((entry) => fits(entry.label)).map(({ id, label }) => ({ id, label })) });
    }
    if (path === 'helpdesk/tickets/list') {
      const lane = input.lane as TicketLane, queue = input.queue as TicketQueue;
      if (!helpdeskLanes.includes(lane) || !helpdeskQueues.includes(queue)) return reject();
      if ((lane !== 'personal' && !staff(actor)) || (lane === 'vip' && !actor.vip)) return reject(403);
      const scoped = laneItems(lane, actor, query);
      return respond({ type: 'ticket-list', lane, queue, ...recent(scoped.filter((item) => queueMatches(item, queue)).map(row), input.before),
        counts: Object.fromEntries(helpdeskQueues.map((key) => [key, scoped.filter((item) => queueMatches(item, key)).length])) });
    }
    const kind = input.kind;
    const current = items.find((item) => item.kind === kind && (deskId(input.id) ? item.id === input.id : deskReference(input.reference) && item.reference === input.reference));
    if (path === 'helpdesk/tickets/detail') {
      return current && canSee(current, actor) ? respond(snapshot(current, actor)) : reject(404, 'ticket-not-found');
    }
    if (path === 'helpdesk/tickets/events') {
      if (!current || !canSee(current, actor)) return reject(404, 'ticket-not-found');
      if (input.feed !== 'history' && input.feed !== 'conversation') return reject();
      const items = current.events.filter((event) => event.channel === 'public' || (input.feed === 'history' && staffView(current, actor)));
      return respond({ type: 'ticket-events', id: current.id, kind, feed: input.feed, ...recent(items, input.before) });
    }
    if (path === 'helpdesk/inbox') {
      const notices = visibleNotices(actor);
      return respond({ type: 'desk-inbox', ...recent(notices, input.before), unread: notices.filter(({ read }) => !read).length });
    }
    if (path === 'helpdesk/inbox/read') {
      const notices = visibleNotices(actor);
      const selected = notices.find(({ id }) => id === input.id);
      if (!selected) return reject(404, 'ticket-not-found');
      if (typeof input.read !== 'boolean') return reject();
      selected.read = input.read;
      return respond({ type: 'desk-notice-read', id: selected.id, read: selected.read, unread: notices.filter(({ read }) => !read).length });
    }
    if (path === 'helpdesk/channels') return respond({ type: 'desk-channels', ...channels });
    if (path === 'helpdesk/channels/save') return reject(403);
    if (path === 'helpdesk/knowledge/list') {
      const rows = publishedKnowledge().filter((item) => fits([item.title, item.summary, item.category].join(' ')))
        .map(({ id, title, summary, category }) => ({ id, title, summary, category }));
      return respond({ type: 'desk-knowledge', ...recent(rows, input.before) });
    }
    if (path === 'helpdesk/knowledge/detail') {
      const article = publishedKnowledge().find(({ id }) => id === input.id);
      return article ? respond({ type: 'desk-article', ...article }) : reject(404, 'ticket-not-found');
    }
    if (path === 'helpdesk/assets/list') {
      return respond({ type: 'desk-assets', items: ownAssets(actor.id).filter((asset) => fits([asset.code, asset.label, asset.category].join(' '))) });
    }
    if (path !== 'helpdesk/tickets/create' && path !== 'helpdesk/tickets/write') return reject(404, 'ticket-not-found');
    if (!deskKind(kind) || typeof input.requestKey !== 'string' || !input.requestKey || input.requestKey.length > 128) return reject();
    const key = actor.id + ':' + path + ':' + input.requestKey;
    const fingerprint = JSON.stringify(input);
    const prior = receipts.get(key);
    if (prior) {
      if (!canSee(prior.item, actor)) return reject(404, 'ticket-not-found');
      return prior.fingerprint === fingerprint ? respond(snapshot(prior.item, actor)) : reject(409, 'ticket-conflict');
    }
    const file = fileFrom(input.file);
    if (input.file !== undefined && !file) return reject();
    const finish = (item: Item) => {
      receipts.set(key, { fingerprint, item });
      return respond(snapshot(item, actor));
    };

    if (path === 'helpdesk/tickets/create') {
      if (kind === 'problem' && actor.role !== 'coordinator') return reject(403);
      const recipient = authorizedRecipient(input.requesterId, actor);
      if (!recipient) return reject(403);
      const { categories, priorities, subjects } = intake(kind === 'problem');
      const cat = categories.find(({ id }) => id === input.categoryId);
      const sub = cat?.subcategories.find(({ id }) => id === input.subcategoryId);
      const classification = sub?.children.find(({ id }) => id === input.classificationId);
      const priority = priorities.find(({ id }) => id === input.priorityId);
      const severity = priority?.children.find(({ id }) => id === input.severityId);
      const selectedAsset = ownAssets(recipient.id).find(({ id }) => id === input.assetId);
      const subject = typeof input.subject === 'string' ? input.subject.trim() : '';
      const description = typeof input.description === 'string' ? input.description.trim() : '';
      if (!subject || subject.length > 200 || !description || description.length > 4096 || !cat || !priority || !severity
        || (input.subjectId !== undefined && !subjects.some(({ id }) => id === input.subjectId))
        || (input.subcategoryId !== undefined && !sub) || (input.classificationId !== undefined && !classification)
        || (input.assetId !== undefined && !selectedAsset)) return reject();
      const item = base(kind, next(), subject, recipient, actor, kind === 'incident' && recipient.vip);
      serviceTargets(item);
      Object.assign(item, { description, category: cat.label, subcategory: sub?.label ?? '', classification: classification?.label ?? '',
        priority: priority.label, severity: severity.label, asset: selectedAsset ?? null });
      if (file) saveFile(item, file, kind === 'incident' ? 'public' : 'staff');
      items.unshift(item);
      admin.retain(kind === 'problem' ? 'problem-categories' : 'incident-categories', cat.id);
      admin.retain('priorities', priority.id);
      admin.retain('severities', severity.id);
      if (sub) admin.retain('incident-subcategories', sub.id);
      if (classification) admin.retain('incident-classifications', classification.id);
      if (typeof input.subjectId === 'string') admin.retain('subjects', input.subjectId);
      emit(item, actor, kind === 'incident' ? 'Incident raised' : 'Problem raised', description, kind === 'incident' ? 'public' : 'staff');
      const owner = kind === 'incident' ? admin.assignedOwner(cat.id) : undefined;
      const assigned = owner === 'dev' && !item.vip ? actors[3] : owner === 'mira' ? actors[4] : null;
      if (assigned) {
        item.ownerId = assigned.id;
        item.assignedTo = assigned.label;
        item.state = 'assigned';
        if (item.sla) item.sla.times.assignedAt = updated();
        emit(item, actors[2], 'Assigned by service policy', '', 'public');
        notice(item, assigned.id, 'Assignment updated', item.subject);
      } else if (actor.role !== 'coordinator') notice(item, actors[2].id, 'New incident', 'A new incident is ready for intake.');
      if (kind === 'incident' && recipient.id !== actor.id) notice(item, recipient.id, 'Incident raised for you', item.subject);
      return finish(item);
    }

    const item = current;
    if (!item || !canSee(item, actor)) return reject(404, 'ticket-not-found');
    if (input.revision !== item.revision) return reject(409, 'ticket-conflict');
    const action = input.action;
    if (!deskAction(action)) return reject();
    const option = options(item, actor).find((entry) => entry.action === action);
    if (!option) return reject(403);
    const text = typeof input.note === 'string' ? input.note.trim() : '';
    const workaround = typeof input.workaround === 'string' ? input.workaround.trim() : '';
    const assignee = option.people.find(({ id }) => id === input.candidateId);
    const related = option.incidents.find(({ id }) => id === input.incidentId);
    if (text.length > 4096 || workaround.length > 4096 || (option.note === 'required' && !text) || (file && (!option.file || item.files.length >= 40))
      || (assignActions.includes(action) && !assignee) || (['link-incident', 'unlink-incident'].includes(action) && !related)) return reject();
    const internal = item.kind === 'problem' || ['work-note', 'hold', 'request-reassignment', 'escalate'].includes(action);
    const times = item.sla?.times;
    const setOwner = (owner?: DeskChoice) => {
      item.ownerId = owner?.id ?? '';
      item.assignedTo = owner?.label ?? '';
    };
    switch (action) {
      case 'assign': case 'reassign':
        endHold(item);
        setOwner(assignee);
        item.state = 'assigned';
        if (times) { times.assignedAt = updated(); times.acceptedAt = ''; times.holdSince = ''; }
        break;
      case 'accept':
        item.state = item.kind === 'problem' ? 'rca' : 'working';
        if (times) { times.acceptedAt = updated(); item.firstAcceptedAt ??= times.acceptedAt; }
        break;
      case 'hold':
        item.heldFrom = item.state;
        item.state = 'hold';
        if (times) times.holdSince = updated();
        break;
      case 'resume':
        item.state = item.heldFrom ?? (item.ownerId ? 'working' : 'new');
        endHold(item);
        break;
      case 'request-reassignment':
        item.state = 'transfer';
        endHold(item);
        break;
      case 'escalate':
        item.escalated = true;
        if (times) times.escalatedAt = updated();
        break;
      case 'resolve': case 'resolve-problem':
        item.state = 'resolved';
        item.resolution = text;
        if (times) times.resolvedAt = updated();
        break;
      case 'confirm-close': case 'close': case 'close-unassigned': case 'reject':
        item.state = action === 'close-unassigned' ? 'unassigned-closed' : action === 'reject' ? 'rejected' : 'closed';
        if (times) times.closedAt = updated();
        break;
      case 'reopen':
        setOwner();
        item.state = 'reopened';
        item.escalated = false;
        item.resolution = '';
        if (times) {
          for (const key of ['assignedAt', 'acceptedAt', 'holdSince', 'escalatedAt', 'resolvedAt', 'closedAt'] as const) times[key] = '';
          serviceTargets(item);
        }
        break;
      case 'record-rca':
        item.cause = text;
        item.state = 'fix';
        break;
      case 'record-fix':
        item.fix = text;
        item.workaround = workaround;
        break;
      case 'link-incident':
        item.links = [related!.id, ...item.links];
        break;
      case 'unlink-incident':
        item.links = item.links.filter((id) => id !== related!.id);
        break;
    }
    if (file) saveFile(item, file, internal ? 'staff' : 'public');
    const eventNote = related ? [related.reference, text].filter(Boolean).join(' · ') : text;
    emit(item, actor, ticketActions[action], eventNote, internal ? 'staff' : 'public');
    if (assignee) notice(item, assignee.id, 'Assignment updated', item.subject);
    if (['request-reassignment', 'reopen', 'escalate', 'resolve-problem'].includes(action) && actor.role !== 'coordinator') {
      notice(item, actors[2].id, ticketActions[action], item.subject);
    }
    if (!internal && item.kind === 'incident' && actor.id !== item.requesterId && ['reply', 'resolve', 'close', 'close-unassigned', 'reject'].includes(action)) {
      notice(item, item.requesterId, action === 'resolve' ? 'Incident resolved' : ticketActions[action], text || item.subject);
    }
    if (action === 'reply' && actor.id === item.requesterId) {
      notice(item, item.ownerId || actors[2].id, 'Requester replied', text);
    }
    return finish(item);
  }

  function attachment(kind: TicketKind | 'knowledge', id: number, fileId: number, role: HelpdeskRole) {
    const actor = pickActor(role);
    if (!actor) return undefined;
    if (kind === 'knowledge') {
      const article = articles.find((row) => row.id === id && row.files.some((file) => file.id === fileId));
      return article ? { text: article.title + '\n\n' + article.steps.map((step, i) => (i + 1) + '. ' + step).join('\n') } : undefined;
    }
    const item = items.find((row) => row.kind === kind && row.id === id && canSee(row, actor));
    return item?.files.some((file) => file.id === fileId && (file.channel === 'public' || staffView(item, actor))) ? attachments.get(fileId) : undefined;
  }
  function summary() {
    const personal = items.filter((item) => item.kind === 'incident' && item.requesterId === actors[0].id);
    const totals = new Map<string, number>();
    for (const row of personal) totals.set(row.status, (totals.get(row.status) ?? 0) + 1);
    return {
      kind: 'workspace', statuses: [...totals].map(([status, count]) => ({ status, count })),
      activity: [...personal].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 20).map((item) => {
        const event = item.events.find(({ channel }) => channel === 'public');
        return { incidentId: item.reference, date: event?.at.replace(/Z$/, '') ?? null,
          status: event?.status ?? null, message: event?.note || event?.action || null };
      }),
    };
  }
  function reportFacts(kind: TicketKind): ReportFact[] {
    return items.filter((item) => item.kind === kind).map((item) => {
      const times = item.sla?.times;
      const reported = times?.createdAt || item.events.at(-1)?.at || item.updatedAt;
      const resolvedAt = times?.resolvedAt || item.events.find(({ action }) => action === 'Resolve problem')?.at;
      const vendor = item.id === 1043 ? 'Device support partner' : item.id === 1036 ? 'Collaboration support partner' : '';
      return { id: item.id, reference: item.reference, title: item.subject, at: reported, startAt: reported,
        endedAt: closed.includes(item.state) || item.state === 'resolved' ? item.updatedAt : undefined,
        responseAt: item.firstAcceptedAt, resolvedAt, respondBy: times?.respondBy, resolveBy: times?.resolveBy,
        owner: item.assignedTo, requester: item.requester, target: { type: kind, id: item.id },
        values: { status: item.status, category: item.category, priority: item.priority, group: item.vip ? 'VIP support' : kind === 'problem'
          ? 'Problem management' : 'Service desk', engineer: item.assignedTo, requester: item.requester,
          'close-mode': item.state === 'unassigned-closed' ? 'Without assignment' : item.state === 'closed' ? 'Closed after work' : '',
          vendor, policy: item.sla?.policy ?? '' },
      };
    });
  }
  return { handle, attachment, summary, reportFacts };
}
