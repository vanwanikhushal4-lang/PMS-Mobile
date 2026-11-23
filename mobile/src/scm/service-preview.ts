import { deskId, type DeskChoice, type DeskFile } from './helpdesk-contract.ts';
import { validKickoffFilename } from './kickoff-contract.ts';
import { salesRecord as record } from './sales-contract.ts';
import type { createAdminPreview } from './admin-preview.ts';
import type { ReportFact } from './reports-preview.ts';
import {
  isFormKind, isServiceAction, isServiceQueue, isServiceRole, serviceActions, serviceInputProblem, serviceLanes,
  serviceQueues, visibleServiceFields, type CatalogItem, type ServiceAction, type ServiceChoice, type ServiceDetail,
  type ServiceEvent, type ServiceField, type ServiceFilePick, type ServiceForm, type ServiceKind, type ServiceLane, type ServiceNotice,
  type ServiceRole, type ServiceRow, type ServiceState, type ServiceTarget, type ServiceValues,
} from './service-contract.ts';

type Actor = DeskChoice & { role: ServiceRole; department: string; site: string; contact: string };
type StageRole = Exclude<ServiceRole, 'requester' | 'peer' | 'coordinator'>;
type Stage = { label: string; approval: boolean; role: StageRole };
type Item = ServiceTarget & {
  reference: string; title: string; description: string; updatedAt: string; state: ServiceState; revision: string;
  catalogId: string; requester: Actor; reporter: Actor; values: ServiceValues; stages: Stage[]; step: number;
  assigned?: Actor; files: DeskFile[]; events: ServiceEvent[]; participants: Set<string>;
  targets: { policy: string; responseAt: string | null; resolutionAt: string | null } | null;
};

const actor = (role: ServiceRole, label: string, department = 'IT Services', site = 'Mumbai'): Actor => ({
  id: role, label, role, department, site, contact: role + '@example.test',
});
const actors: Actor[] = [
  actor('requester', 'Riya Patel', 'Operations'), actor('peer', 'Samira Roy', 'Finance', 'Pune'),
  actor('manager', 'Aditi Shah', 'Operations'), actor('receiving-manager', 'Rohan Mehta', 'Finance', 'Pune'),
  actor('compliance', 'Leah Rao'), actor('coordinator', 'Noor Paul'), actor('support', 'Dev Singh'),
  actor('nt-admin', 'Mira Das'), actor('mail-admin', 'Arjun Shah'), actor('gal', 'Rhea Kapoor'),
];
const findRole = (role: ServiceRole) => actors.find((entry) => entry.role === role)!;
const catalog: CatalogItem[] = [
  { id: 'remote-access', kind: 'catalog', name: 'Remote access', summary: 'Request time-limited access to a service on an approved device.' },
  { id: 'shared-folder', kind: 'catalog', name: 'Shared folder access', summary: 'Request access to a team folder for your work.' },
  { id: 'software-access', kind: 'software-access', name: 'Software access', summary: 'Request a license or installation on a device or managed server.' },
  { id: 'software-release', kind: 'software-release', name: 'Software release', summary: 'Release a license or remove software you already have.' },
  { id: 'transfer', kind: 'transfer', name: 'Software or server transfer', summary: 'Move an existing allocation to another device, employee or server.' },
  { id: 'business-id', kind: 'business-id', name: 'Business ID and GAL', summary: 'Request a business mailbox or changes to its address-list entry.' },
  { id: 'smtp', kind: 'smtp', name: 'SMTP access', summary: 'Request mail relay access for an application with an approved usage profile.' },
];

const pick = (key: string, label: string, entries: [string, string][], when?: ServiceField['when'], required = true): ServiceField => ({
  key, label, type: 'choice', required, options: entries.map(([id, label]) => ({ id, label })), ...(when ? { when } : {}),
});
const input = (key: string, label: string, type: ServiceField['type'] = 'text', required = true,
               when?: ServiceField['when']): ServiceField => ({ key, label, type, required, options: [], ...(when ? { when } : {}) });
const deviceOrServer: [string, string][] = [['device', 'Workstation'], ['server', 'Managed server']];
const software: [string, string][] = [['diagram', 'Diagram Studio'], ['outlook', 'Outlook'], ['terminal', 'Terminal Tools']];
const laptops: Record<string, [string, string][]> = {
  requester: [['lt-081', 'LT-081 · Riya’s laptop'], ['lt-084', 'LT-084 · Spare laptop']],
  peer: [['lt-082', 'LT-082 · Samira’s laptop']],
};
const servers: [string, string][] = [['sv-021', 'SV-021 · Application staging'], ['sv-023', 'SV-023 · Reporting staging']];
const allocations = [
  { id: 'diagram-lt-081', owner: 'requester', label: 'Diagram Studio · LT-081', asset: 'lt-081', server: false },
  { id: 'terminal-sv-023', owner: 'requester', label: 'Terminal Tools · SV-023', asset: 'sv-023', server: true },
  { id: 'outlook-lt-082', owner: 'peer', label: 'Outlook · LT-082', asset: 'lt-082', server: false },
];
const isRequester = (actor: Actor) => actor.role === 'requester' || actor.role === 'peer';
const isCoordinator = (actor: Actor) => actor.role === 'coordinator';
const reviewers = new Set<ServiceRole>(['manager', 'receiving-manager', 'compliance']);
const staff = (actor: Actor) => !isRequester(actor) && !reviewers.has(actor.role);
const team = (label: string, role: StageRole, approval = false) => ({ label, role, approval });
const stagesFor = (kind: ServiceKind, values: ServiceValues, requester: Actor): Stage[] => {
  const manager = team('Manager approval', requester.department === 'Finance' ? 'receiving-manager' : 'manager', true);
  const compliance = team('IT compliance', 'compliance', true);
  const remote = team('Remote support', 'support');
  const mail = team('Mail admin', 'mail-admin');
  const nt = team('NT admin', 'nt-admin');
  switch (kind) {
    case 'outage': return [];
    case 'catalog': return [manager, remote];
    case 'software-access': return [manager, compliance, values.software === 'outlook' ? mail : values.targetType === 'server' ? nt : remote];
    case 'software-release': return [manager, compliance,
      allocations.some(({ id, server }) => server && id === values.allocationId) ? nt : remote];
    case 'transfer': return [manager, ...(values.transferType === 'employee' ? [team('Receiving manager', 'receiving-manager', true)] : []),
      compliance, values.transferType === 'server' ? nt : remote];
    case 'business-id': return [manager, mail, team('Global Address List update', 'gal')];
    case 'smtp': return [manager, mail];
  }
};

function detailsFor(kind: ServiceKind, id: string, requester: Actor, softwareChoices = software, published = catalog): ServiceField[] {
  const devices = laptops[requester.id] ?? [];
  const eligibleAllocations = allocations.filter(({ owner }) => owner === requester.id).map<[string, string]>(({ id, label }) => [id, label]);
  const device = { key: 'targetType', value: 'device' };
  const server = { key: 'targetType', value: 'server' };
  const targetFields = [
    pick('targetType', 'Installation target', deviceOrServer), pick('assetId', 'Assigned device', devices, device),
    pick('serverId', 'Approved server', servers, server),
  ];
  const employee = requester.id !== 'peer';
  switch (kind) {
    case 'catalog':
      return id === 'shared-folder' ? [input('folder', 'Folder name'), pick('permission', 'Access level', [['read', 'Read only'], ['edit', 'Edit']]),
        pick('assetId', 'Assigned device', devices, undefined, false)]
        : [pick('service', 'Service', [['vpn', 'Corporate VPN'], ['portal', 'Partner portal']]), pick('assetId', 'Assigned device', devices),
          pick('duration', 'Access duration', [['temporary', 'Temporary'], ['ongoing', 'Ongoing']]),
          input('endOn', 'End date', 'date', true, { key: 'duration', value: 'temporary' })];
    case 'software-access':
      return [pick('software', 'Software', softwareChoices), pick('term', 'License term', [['90d', '90 days'], ['annual', 'One year']]), ...targetFields];
    case 'software-release':
      return [pick('allocationId', 'Software and current asset', eligibleAllocations), input('effectiveOn', 'Release date', 'date')];
    case 'transfer':
      return [
        pick('allocationId', 'Software and current asset', eligibleAllocations),
        pick('transferType', 'Destination type', [['device', 'Another device'], ['server', 'Managed server'],
          ...(employee ? [['employee', 'Another employee'] as [string, string]] : [])]),
        pick('targetAsset', 'Destination device', devices, { key: 'transferType', value: 'device' }),
        ...(employee ? [
          pick('toEmployee', 'Receiving employee', [['peer', 'Samira Roy']], { key: 'transferType', value: 'employee' }),
          pick('employeeAsset', 'Receiving employee’s device', laptops.peer, { key: 'toEmployee', value: 'peer' }),
        ] : []),
        pick('serverId', 'Destination server', servers, { key: 'transferType', value: 'server' }),
        input('effectiveOn', 'Transfer date', 'date'),
      ];
    case 'business-id':
      return [
        pick('requestFor', 'Request type', [['mailbox', 'New business mailbox'], ['gal', 'Change address-list entry']]),
        input('businessId', 'Business ID'), pick('domain', 'Mail domain', [['corp', 'example.test'], ['service', 'service.example.test']]),
        input('displayName', 'Address-list display name'), input('alias', 'Current address-list name', 'text', true, { key: 'requestFor', value: 'gal' }),
        input('endOn', 'Expiry date', 'date', false),
      ];
    case 'smtp':
      return [
        pick('serverId', 'Application server', servers), input('application', 'Application name'),
        pick('serverLocation', 'Server location', [['mumbai', 'Mumbai'], ['pune', 'Pune']]),
        input('mailVolume', 'Messages per day', 'number'), input('maxMessageMb', 'Maximum message size (MB)', 'number'),
        input('endOn', 'Expiry date', 'date'),
      ];
    case 'outage':
      return [
        pick('affectedCatalog', 'Affected service', published.map(({ id, name }) => [id, name])),
        pick('severity', 'Impact', [['degraded', 'Degraded service'], ['unavailable', 'Service unavailable']]),
        input('startsOn', 'Start date', 'date'), input('endsOn', 'Expected end date', 'date'),
        pick('audience', 'Audience', [['company', 'Whole company'], ['site', 'One site'], ['group', 'One department']]),
        pick('site', 'Affected site', [['Mumbai', 'Mumbai'], ['Pune', 'Pune']], { key: 'audience', value: 'site' }),
        pick('department', 'Affected department', [['Operations', 'Operations'], ['Finance', 'Finance'], ['IT Services', 'IT Services']],
          { key: 'audience', value: 'group' }),
        pick('incidentRef', 'Related incident', [['INC-1042', 'INC-1042 · VPN connection drops during sign-in']], undefined, false),
      ];
  }
}

function canSeeOutage(item: Item, actor: Actor) {
  return isCoordinator(actor) || (item.values.audience === 'company' || item.values.site === actor.site || item.values.department === actor.department);
}
const currentStage = (item: Item): Stage | undefined => item.stages[item.step];
function canSee(item: Item, actor: Actor) {
  if (item.kind === 'outage') return canSeeOutage(item, actor);
  return isCoordinator(actor) || actor.id === item.requester.id || actor.id === item.reporter.id
    || item.participants.has(actor.id) || item.assigned?.id === actor.id
    || (item.state === 'approval' && currentStage(item)?.role === actor.role);
}
function internal(item: Item, actor: Actor) {
  return isCoordinator(actor) || (item.kind !== 'outage' && (item.assigned?.id === actor.id
    || (item.state === 'approval' && currentStage(item)?.role === actor.role)));
}
function allowed(item: Item, actor: Actor): ServiceAction[] {
  if (!canSee(item, actor)) return [];
  if (item.kind === 'outage') {
    if (!isCoordinator(actor) || item.state === 'resolved') return [];
    return item.state === 'scheduled' ? ['revise', 'activate'] : ['revise', 'update', 'resolve'];
  }
  const stage = currentStage(item);
  if (actor.id === item.requester.id || actor.id === item.reporter.id) {
    if (item.state === 'returned') return ['resubmit'];
    if (item.state === 'fulfilled') return actor.id === item.requester.id ? ['close', 'reopen'] : [];
    if (item.state === 'closed') return actor.id === item.requester.id ? ['reopen'] : [];
  }
  if (stage?.role === actor.role && item.state === 'approval') return ['approve', 'return', 'reject'];
  if (isCoordinator(actor) && item.state === 'queued' && !item.assigned) return ['assign'];
  if (item.assigned?.id === actor.id && item.state === 'queued') return ['start', 'return'];
  if (item.assigned?.id === actor.id && item.state === 'working') return ['update', 'fulfill', 'return'];
  return [];
}
const noteRequired: ServiceAction[] = ['return', 'reject', 'update', 'fulfill', 'reopen', 'resolve'];
const fileActions: ServiceAction[] = ['resubmit', 'update', 'fulfill', 'reopen'];
const allowedOutageActions = new Set(['revise', 'update', 'activate', 'resolve']);

export function createServicePreview(admin: ReturnType<typeof createAdminPreview>) {
  let sequence = 3000;
  const cases: Item[] = [];
  const files = new Map<number, ServiceFilePick>();
  const inbox = new Map<string, ServiceNotice[]>();
  const receipts = new Map<string, { signature: string; item: Item }>();
  const next = () => ++sequence;
  const now = () => new Date(Date.UTC(2026, 10, 20, 9, sequence - 3000)).toISOString();
  const recent = <T extends { id: number }>(items: T[], before: unknown) => {
    const eligible = items.filter(({ id }) => !deskId(before) || id < before).sort((left, right) => right.id - left.id);
    const rows = eligible.slice(0, 30);
    return { items: rows, next: eligible.length > rows.length ? rows.at(-1)!.id : null };
  };
  const identified = (item: Item): ServiceTarget => ({ id: item.id, kind: item.kind });
  const published = (): CatalogItem[] => admin.active('service-catalog').flatMap(({ code, fields }) => isFormKind(fields.form)
    ? [{ id: code, name: fields.name, summary: fields.summary ?? '', kind: fields.form }] : []);
  const schema = (kind: ServiceKind, id: string, requester: Actor) => detailsFor(kind, id, requester,
    admin.active('software').map(({ code, fields }) => [code, fields.name]), published());
  const formItem = (id: unknown) => id === 'outage' ? { id: 'outage', name: 'Publish outage', kind: 'outage' as const }
    : published().find((item) => item.id === id);
  function route(kind: ServiceKind, catalogId: string, values: ServiceValues, requester: Actor) {
    const standard = stagesFor(kind, values, requester);
    if (kind !== 'catalog') return standard;
    const flow = admin.active('service-flows').find(({ fields }) => fields.catalog === catalogId);
    if (!flow) return standard;
    const role = flow.fields.team as 'support' | 'nt-admin' | 'mail-admin';
    return [...(flow.fields.approval === 'yes' ? standard.filter(({ approval }) => approval) : []),
      team(role === 'support' ? 'Remote support' : role === 'nt-admin' ? 'NT admin' : 'Mail admin', role)];
  }
  const requestersFor = (actor: Actor) => isCoordinator(actor) ? actors.filter(isRequester) : [];
  const resolveRequester = (actor: Actor, value: unknown) => value === undefined || value === actor.id ? actor
    : requestersFor(actor).find(({ id }) => id === value);
  const scopedNotices = (actor: Actor) => (inbox.get(actor.id) ?? []).filter(({ target }) => cases.some((item) =>
    item.kind === target.kind && item.id === target.id && canSee(item, actor)));
  function notify(item: Item, actor: Actor, title: string, message = item.title) {
    const notices = inbox.get(actor.id) ?? [];
    inbox.set(actor.id, [{ id: next(), at: now(), title, message, read: false, target: identified(item) }, ...notices]);
  }
  function event(item: Item, actor: Actor, label: string, note: string, channel: DeskFile['channel'] = 'public') {
    const id = next();
    item.revision = String(id).padEnd(43, '_');
    item.updatedAt = now();
    item.events.unshift({ id, actor: actor.label, at: item.updatedAt, label, note, channel });
  }
  function outageFor(item: Item, viewer: Actor) {
    return item.kind !== 'outage' ? cases.find((outage) => outage.kind === 'outage' && outage.state === 'active'
      && (outage.values.affectedCatalog === item.catalogId) && canSeeOutage(outage, viewer) && canSeeOutage(outage, item.requester)) : undefined;
  }
  function row(item: Item, viewer: Actor): ServiceRow {
    const stage = currentStage(item);
    return {
      ...identified(item), reference: item.reference, title: item.title, status: serviceQueues[item.state], state: item.state,
      stage: item.kind === 'outage' ? 'Service outage' : ['fulfilled', 'closed'].includes(item.state) ? 'Requester confirmation'
        : item.state === 'returned' ? 'Requester changes' : item.state === 'rejected' ? 'Review completed' : stage?.label ?? 'Fulfillment',
      requester: item.kind === 'outage' ? '' : item.requester.label, assignedTo: item.assigned?.label ?? '',
      updatedAt: item.updatedAt, affected: !!outageFor(item, viewer),
    };
  }
  function snapshot(item: Item, viewer: Actor): ServiceDetail & { type: string } {
    const actions: ServiceChoice[] = allowed(item, viewer).map((action) => ({
      action, note: noteRequired.includes(action) ? 'required' : action === 'start' || action === 'resubmit' || action === 'revise' ? 'none' : 'optional',
      file: item.kind !== 'outage' && fileActions.includes(action),
      people: action === 'assign' && currentStage(item) ? [findRole(currentStage(item)!.role)].map(({ id, label }) => ({ id, label })) : [],
    }));
    const outage = outageFor(item, viewer);
    const fields = visibleServiceFields(schema(item.kind, item.catalogId, item.requester), item.values).flatMap(({ key, label, options }) => {
      const value = item.values[key];
      if (!value || key === 'incidentRef') return [];
      return [{ key, label, value: options.find(({ id }) => id === value)?.label ?? value }];
    });
    const editable = actions.some(({ action }) => action === 'resubmit' || action === 'revise');
    const isResolved = item.state === 'fulfilled' || item.state === 'closed';
    return {
      ...row(item, viewer), type: 'service-detail', catalogId: item.catalogId, revision: item.revision, description: item.description,
      requesterId: editable && item.kind !== 'outage' && item.requester.id !== viewer.id ? item.requester.id : '', reportedBy: item.reporter.label,
      fields: [...fields, ...(item.targets ? [
        { key: 'sla-policy', label: 'Service policy', value: item.targets.policy },
        ...(item.targets.responseAt ? [{ key: 'sla-response', label: 'Response target', value: item.targets.responseAt }] : []),
        ...(item.targets.resolutionAt ? [{ key: 'sla-resolution', label: 'Resolution target', value: item.targets.resolutionAt }] : []),
      ] : [])], editable: editable ? item.values : {}, actions,
      files: item.files.filter(({ channel }) => channel === 'public' || internal(item, viewer)),
      outage: outage ? { id: outage.id, reference: outage.reference, title: outage.title, status: serviceQueues[outage.state] } : null,
      incident: item.kind === 'outage' && isCoordinator(viewer) ? item.values.incidentRef ?? '' : '',
      route: [...item.stages.map((stage, index) => ({ label: stage.label,
        state: index < item.step || isResolved ? 'complete' as const : index === item.step && item.state !== 'returned' && item.state !== 'rejected'
          ? 'current' as const : 'pending' as const })), ...(item.kind === 'outage' ? [] : [{
          label: 'Requester confirmation', state: item.state === 'closed' ? 'complete' as const : isResolved ? 'current' as const : 'pending' as const,
        }])],
    };
  }
  function validateValues(kind: ServiceKind, id: string, requester: Actor, raw: unknown) {
    const entries = record(raw);
    if (!entries || Object.keys(entries).length > 30 || !Object.values(entries).every((value) => typeof value === 'string')) return null;
    const values = Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, (value as string).trim()]));
    const fields = schema(kind, id, requester);
    const visible = visibleServiceFields(fields, values);
    if (Object.keys(values).some((key) => !visible.some((field) => field.key === key)) || serviceInputProblem(fields, values)) return null;
    if (kind === 'outage' && values.endsOn < values.startsOn) return null;
    if (kind === 'transfer') {
      const source = allocations.find(({ id, owner }) => id === values.allocationId && owner === requester.id);
      if (!source || [values.targetAsset, values.serverId, values.employeeAsset].includes(source.asset)) return null;
    }
    if (kind === 'business-id' && !/^[a-z0-9][a-z0-9._-]{1,63}$/i.test(values.businessId)) return null;
    return values;
  }
  function parseFile(value: unknown): ServiceFilePick | undefined {
    const { uri, name, mimeType } = record(value) ?? {};
    return typeof uri === 'string' && !!uri && typeof name === 'string' && validKickoffFilename(name)
      && typeof mimeType === 'string' && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mimeType) ? { uri, name, mimeType } : undefined;
  }
  function addFile(item: Item, picked: ServiceFilePick, channel: DeskFile['channel']) {
    const id = next();
    files.set(id, picked);
    item.files.unshift({ id, name: picked.name, mimeType: picked.mimeType, channel });
  }
  function forStage(item: Item) {
    const stage = currentStage(item);
    item.assigned = undefined;
    item.state = stage?.approval ? 'approval' : 'queued';
    if (stage?.approval) notify(item, findRole(stage.role), 'Approval requested');
    else notify(item, findRole('coordinator'), 'Ready to assign');
  }
  function alertOutage(item: Item, title: string) {
    for (const actor of actors.filter((entry) => canSeeOutage(item, entry))) notify(item, actor, title);
  }
  function saved(item: Item, signature: string, key: string) {
    receipts.set(key, { signature, item });
  }
  function build(kind: ServiceKind, id: number, catalogId: string, title: string, description: string, requester: Actor, reporter: Actor,
                 values: ServiceValues): Item {
    const prefix = kind === 'outage' ? 'OUT' : kind === 'catalog' ? 'SR' : 'EF';
    return { kind, id, title, catalogId, reference: prefix + '-' + id, description, requester, reporter, values,
      stages: route(kind, catalogId, values, requester), targets: kind === 'outage' ? null : admin.targets(now(), 'service'),
      step: 0, state: kind === 'outage' ? 'scheduled' : 'approval', events: [], files: [], participants: new Set(), revision: '', updatedAt: now() };
  }

  const initial = build('catalog', 300, 'remote-access', 'VPN access for a project handoff', 'Access is needed to complete the handoff.',
    findRole('requester'), findRole('requester'), { service: 'vpn', assetId: 'lt-081', duration: 'ongoing' });
  cases.push(initial);
  event(initial, initial.reporter, 'Request submitted', '');
  forStage(initial);

  const pilotOutage = build('outage', 301, 'outage', 'VPN maintenance window', 'The network team is preparing gateway maintenance.',
    findRole('coordinator'), findRole('coordinator'), { affectedCatalog: 'remote-access', severity: 'degraded', startsOn: '2026-11-21',
      endsOn: '2026-11-22', audience: 'site', site: 'Mumbai', incidentRef: 'INC-1042' });
  cases.push(pilotOutage);
  event(pilotOutage, pilotOutage.reporter, 'Outage scheduled', '');
  alertOutage(pilotOutage, 'Outage scheduled');

  function handle<T>(path: string | undefined, input: Record<string, unknown>, respond: (data: object, status?: number) => T): T | null {
    if (!path?.startsWith('services/')) return null;
    const reject = (status = 400, reason = 'invalid-service') => respond({ kind: 'rejected', reason }, status);
    const role = input.previewRole ?? 'requester';
    if (!isServiceRole(role)) return reject(403);
    const actor = findRole(role);
    const query = typeof input.query === 'string' ? input.query.trim().toLowerCase() : '';
    const matches = (text: string) => text.toLowerCase().includes(query);
    if (path === 'services/catalog') return respond({ type: 'service-catalog', items: published().filter(({ name, summary }) => matches(name + ' ' + summary)).slice(0, 80) });
    if (path === 'services/form') {
      const menu = formItem(input.catalogId);
      if (!menu) return reject(404, 'service-not-found');
      if (menu.kind === 'outage' && !isCoordinator(actor)) return reject(403);
      if (menu.kind !== 'catalog' && input.requesterId !== undefined) return reject(403);
      const requester = resolveRequester(actor, input.requesterId);
      if (!requester) return reject(403);
      const { label, department, site, contact } = requester;
      const form: ServiceForm = { kind: menu.kind, catalogId: menu.id, label: menu.name,
        requester: menu.kind === 'outage' ? null : { label, department, site, contact },
        requesters: menu.kind === 'catalog' ? requestersFor(actor).filter(({ label }) => matches(label)).map(({ id, label }) => ({ id, label })) : [],
        fields: schema(menu.kind, menu.id, requester), canAttach: menu.kind !== 'outage' };
      return respond({ type: 'service-form', ...form });
    }
    if (path === 'services/list') {
      const lane = input.lane as ServiceLane;
      if (!serviceLanes.includes(lane) || !isServiceQueue(input.queue)) return reject();
      if ((lane === 'approvals' && !reviewers.has(role)) || (lane === 'fulfillment' && !staff(actor))) return reject(403);
      const data = cases.filter((item) => {
        if (!canSee(item, actor) || (input.queue !== 'all' && input.queue !== item.state)
          || !matches(item.title + ' ' + item.reference + ' ' + serviceQueues[item.state])) return false;
        if (lane === 'outages') return item.kind === 'outage';
        if (item.kind === 'outage') return false;
        if (lane === 'personal') return item.requester.id === actor.id || item.reporter.id === actor.id;
        if (lane === 'approvals') return item.state === 'approval' && currentStage(item)?.role === role;
        return (item.state === 'queued' || item.state === 'working') && (isCoordinator(actor) || item.assigned?.id === actor.id);
      });
      return respond({ type: 'service-list', lane, queue: input.queue, ...recent(data.map((item) => row(item, actor)), input.before) });
    }
    if (path === 'services/inbox' || path === 'services/inbox/read') {
      const notices = scopedNotices(actor);
      if (path === 'services/inbox') return respond({ type: 'service-inbox', ...recent(notices, input.before), unread: notices.filter(({ read }) => !read).length });
      const notice = notices.find(({ id }) => id === input.id);
      if (!notice) return reject(404, 'service-not-found');
      if (typeof input.read !== 'boolean') return reject();
      notice.read = input.read;
      return respond({ type: 'service-notice-read', id: notice.id, read: notice.read, unread: notices.filter(({ read }) => !read).length });
    }
    const current = cases.find(({ id, kind }) => id === input.id && kind === input.kind);
    if (path === 'services/detail' || path === 'services/events') {
      if (!current || !canSee(current, actor)) return reject(404, 'service-not-found');
      if (path === 'services/detail') return respond(snapshot(current, actor));
      return respond({ type: 'service-events', ...identified(current), ...recent(current.events.filter(({ channel }) =>
        channel === 'public' || internal(current, actor)), input.before) });
    }
    if (path !== 'services/create' && path !== 'services/write') return reject(404, 'service-not-found');
    if (typeof input.requestKey !== 'string' || !input.requestKey || input.requestKey.length > 128) return reject();
    const key = actor.id + ':' + path + ':' + input.requestKey;
    const signature = JSON.stringify(input);
    const previous = receipts.get(key);
    if (previous) {
      if (!canSee(previous.item, actor)) return reject(404, 'service-not-found');
      return previous.signature === signature ? respond(snapshot(previous.item, actor)) : reject(409, 'service-conflict');
    }
    const picked = parseFile(input.file);
    if (input.file !== undefined && !picked) return reject();
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    const validHeader = !!title && title.length <= 200 && !!description && description.length <= 4096;
    if (path === 'services/create') {
      const menu = formItem(input.catalogId);
      if (!menu || menu.kind !== input.kind || !validHeader) return reject();
      if (menu.kind === 'outage' && (!isCoordinator(actor) || picked)) return reject(403);
      if (input.requesterId !== undefined && menu.kind !== 'catalog') return reject(403);
      const requester = resolveRequester(actor, input.requesterId);
      if (!requester) return reject(403);
      const values = validateValues(menu.kind, menu.id, requester, input.values);
      if (!values) return reject();
      const item = build(menu.kind, next(), menu.id, title, description, requester, actor, values);
      cases.unshift(item);
      if (menu.kind !== 'outage') admin.retain('service-catalog', menu.id);
      if (menu.kind === 'software-access') admin.retain('software', values.software);
      if (menu.kind === 'outage') admin.retain('service-catalog', values.affectedCatalog);
      if (picked) addFile(item, picked, 'public');
      event(item, actor, item.kind === 'outage' ? 'Outage scheduled' : 'Request submitted', '');
      if (item.kind === 'outage') alertOutage(item, 'Outage scheduled');
      else {
        forStage(item);
        if (requester.id !== actor.id) notify(item, requester, 'Request submitted for you');
      }
      saved(item, signature, key);
      return respond(snapshot(item, actor));
    }

    const item = current;
    const action = input.action;
    if (!item || !canSee(item, actor)) return reject(404, 'service-not-found');
    if (input.revision !== item.revision) return reject(409, 'service-conflict');
    if (!isServiceAction(action) || !allowed(item, actor).includes(action)) return reject(403);
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (note.length > 4000 || (noteRequired.includes(action) && !note)
      || (picked && (item.kind === 'outage' || !fileActions.includes(action) || item.files.length >= 40))) return reject();
    let audienceBefore: Actor[] = [];
    if (action === 'revise' || action === 'resubmit') {
      const values = validateValues(item.kind, item.catalogId, item.requester, input.values);
      if (!validHeader || !values) return reject();
      if (action === 'revise') audienceBefore = actors.filter((entry) => canSeeOutage(item, entry));
      Object.assign(item, { title, description, values });
      if (action === 'resubmit') {
        item.stages = route(item.kind, item.catalogId, values, item.requester);
        item.step = 0;
        forStage(item);
      }
    }
    switch (action) {
      case 'approve':
        item.step++;
        forStage(item);
        break;
      case 'assign': {
        const stage = currentStage(item);
        if (!stage || input.candidateId !== findRole(stage.role).id) return reject();
        item.assigned = findRole(stage.role);
        item.state = 'queued';
        notify(item, item.assigned, 'Work assigned');
        break;
      }
      case 'start': item.state = 'working'; break;
      case 'return': item.state = 'returned'; item.assigned = undefined; break;
      case 'reject': item.state = 'rejected'; break;
      case 'fulfill':
        if (item.step + 1 < item.stages.length) { item.step++; forStage(item); }
        else item.state = 'fulfilled';
        break;
      case 'close': item.state = 'closed'; break;
      case 'reopen': forStage(item); break;
      case 'activate': item.state = 'active'; break;
      case 'resolve': item.state = 'resolved'; break;
    }
    const privateFile = action === 'update' && item.kind !== 'outage';
    item.participants.add(actor.id);
    if (picked) addFile(item, picked, privateFile ? 'staff' : 'public');
    event(item, actor, serviceActions[action], note, privateFile ? 'staff' : 'public');
    if (item.kind === 'outage' && allowedOutageActions.has(action)) {
      alertOutage(item, 'Outage ' + (action === 'resolve' ? 'resolved' : 'updated'));
      for (const entry of audienceBefore) {
        if (!canSeeOutage(item, entry)) inbox.set(entry.id, (inbox.get(entry.id) ?? []).filter(({ target }) => target.id !== item.id));
      }
    } else if (['approve', 'return', 'reject', 'fulfill'].includes(action)) {
      notify(item, item.requester, item.state === 'fulfilled' ? 'Request fulfilled' : serviceActions[action]);
    }
    saved(item, signature, key);
    return respond(snapshot(item, actor));
  }

  function attachment(target: ServiceTarget, fileId: number, role: ServiceRole) {
    const item = cases.find(({ kind, id }) => kind === target.kind && id === target.id);
    const actor = findRole(role);
    return item && canSee(item, actor) && item.files.some(({ id, channel }) => id === fileId && (channel === 'public' || internal(item, actor)))
      ? files.get(fileId) : undefined;
  }
  function reportFacts(): ReportFact[] {
    return cases.filter(({ kind }) => kind !== 'outage').map((item) => {
      const createdAt = item.events.at(-1)?.at ?? item.updatedAt;
      const complete = item.state === 'fulfilled' || item.state === 'closed';
      return { id: item.id, reference: item.reference, title: item.title, at: createdAt, startAt: createdAt,
        endedAt: complete || item.state === 'rejected' ? item.updatedAt : undefined,
        responseAt: item.events.findLast(({ label }) => label === serviceActions.start)?.at,
        resolvedAt: complete ? item.events.find(({ label }) => label === serviceActions.fulfill)?.at : undefined,
        respondBy: item.targets?.responseAt ?? undefined, resolveBy: item.targets?.resolutionAt ?? undefined,
        requester: item.requester.label, owner: item.assigned?.label, target: { type: 'service', kind: item.kind, id: item.id },
        values: { status: serviceQueues[item.state], category: item.kind === 'catalog' ? 'Service catalog' : 'E-form', priority: '',
          group: currentStage(item)?.label ?? '', engineer: item.assigned?.label ?? '', requester: item.requester.label,
          'close-mode': item.state === 'closed' ? 'Requester confirmed' : '',
          'impacted-service': formItem(item.catalogId)?.name ?? item.catalogId, policy: item.targets?.policy ?? '' },
      };
    });
  }
  return { handle, attachment, reportFacts };
}
