import { isSpecialistId, specialistActions, specialistFields, specialistKinds, specialistQueues, validComplianceFilename, validSpecialistDate,
  type SpecialistAction, type SpecialistContext, type SpecialistDetail, type SpecialistKind, type SpecialistPerson,
  type SpecialistRole } from './specialist-contract.ts';

type PickedFile = { name: string; uri: string; mimeType?: string };
type Actor = SpecialistPerson & { mode: SpecialistRole };
const actors: Actor[] = [
  { id: 11, label: 'Aditi Shah', role: 'Manager', mode: 'manager' },
  { id: 12, label: 'Noor Paul', role: 'Team lead', mode: 'team-lead' },
  { id: 13, label: 'Dev Singh', role: 'Developer', mode: 'developer' },
  { id: 14, label: 'Mira Das', role: 'Tester', mode: 'tester' },
  { id: 15, label: 'Anaya Rao', role: 'Reviewer', mode: 'reviewer' },
  { id: 16, label: 'Ishan Mehta', role: 'Developer', mode: 'developer' },
];
function previewActor(role: unknown) {
  return role === 'alternate-developer' ? actors.find(({ id }) => id === 16) : actors.find(({ mode }) => mode === role);
}
const contexts: SpecialistContext[] = [
  { id: 44, projectId: 44, taskId: null, project: 'Riverside access rollout', customer: 'Riverside Works', suite: 'Service Operations', tool: 'VPN Access' },
  { id: 43, projectId: 43, taskId: null, project: 'Harbor device rollout', customer: 'Harbor Clinic', suite: 'Endpoint Management', tool: 'Asset Inventory' },
  { id: 206, projectId: 44, taskId: 206, project: 'Riverside access rollout', customer: 'Riverside Works', suite: 'Service Operations', tool: 'VPN Access' },
];
const titles = ['Review the VPN access queue', 'Build the access-policy report', 'Prepare the evidence matrix',
  'Validate the audit-log requirement', 'Review pilot team performance', 'Follow up on pilot access'];
const prefixes = ['OP', 'CT', 'RFP', 'CMP', 'FB', 'CF'];
type Item = Omit<SpecialistDetail, 'actions'> & { ownerId: number | null; leadId: number | null; authorId: number; dateRequester?: number };
type ResponseFactory<T> = (body: object, status?: number) => T;
const date = '2026-11-20';
const terminal = ['Close', 'Closed', 'Submitted', 'Removed'];
const fileActions = ['upload-sheet', 'add-evidence'];
const candidateActions: Partial<Record<SpecialistAction, SpecialistRole>> = { assign: 'developer', reassign: 'developer', 'assign-lead': 'team-lead', 'submit-testing': 'tester' };
const noteRequired = ['progress', 'request-date', 'return-date', 'return-test', 'deliver', 'return-compliance', 'remove-compliance', 'follow-up', 'return-review'];

function available(item: Item, actor: Actor): SpecialistAction[] {
  const manages = actor.mode === 'manager' || actor.mode === 'team-lead' && item.leadId === actor.id;
  const owner = actor.id === item.ownerId;
  const checks = manages || actor.mode === 'reviewer';
  const feedback = item.kind.endsWith('feedback');
  if (item.status === 'Close' || item.status === 'Closed') return item.kind === 'operational' && manages ? ['reopen'] : [];
  if (item.kind === 'compliance') {
    if (!checks || item.status === 'Removed') return [];
    return item.status === 'Submitted' ? ['return-compliance'] : ['upload-sheet', 'submit-compliance', 'remove-compliance', 'add-evidence'];
  }
  const actions: SpecialistAction[] = [];
  if (manages && item.status === 'Yet to Assign') {
    actions.push('assign');
    if (actor.mode === 'manager' && item.kind === 'rfp' && item.leadId === null) actions.push('assign-lead');
  }
  if (manages && ['Assigned', 'Returned for development', 'Re-Open', 'In follow-up'].includes(item.status)) actions.push('reassign');
  if (owner && ['Assigned', 'Returned for development', 'Re-Open', 'In follow-up'].includes(item.status)) {
    if (feedback) actions.push('follow-up', 'submit-review');
    else actions.push('progress', 'submit-testing');
  }
  if (owner && actor.mode === 'tester' && item.status === 'Developed') actions.push('pass-test', 'return-test');
  if (feedback && checks && item.status === 'Ready for review') actions.push('close', 'return-review');
  if (!feedback && manages) {
    if (item.status === 'Tested') actions.push('mark-ready');
    if (item.status === 'Ready to Deliver') actions.push('deliver');
    if (item.status === 'Delivered') actions.push('close');
  }
  if (!feedback && item.proposed && checks && item.dateRequester !== actor.id) actions.push('approve-date', 'return-date');
  if (!feedback && !item.proposed && owner) actions.push('request-date');
  if ((owner || manages) && !terminal.includes(item.status)) actions.push('add-evidence');
  return actions;
}

function options(item: Item, actor: Actor) {
  return available(item, actor).map((action) => ({
    action, note: noteRequired.includes(action) ? 'required' : 'optional',
    dates: action === 'request-date' || action === 'follow-up', file: fileActions.includes(action),
    candidates: actors.filter(({ mode, id }) => mode === candidateActions[action] && (action !== 'reassign' || id !== item.ownerId)),
  }));
}

export function createSpecialistPreview() {
  let counter = 7000;
  const token = () => String(++counter).padEnd(43, '_');
  const items: Item[] = specialistKinds.map((kind, index) => ({
    id: 620 + index, kind, title: titles[index], status: kind === 'compliance' ? 'Draft' : 'Yet to Assign', owner: '',
    reference: prefixes[index] + '-' + (620 + index), due: '2026-11-27', context: contexts[0],
    description: 'Confirm the pilot requirements with the team.', revision: token(), history: [], files: [], fields: {},
    ownerId: null, leadId: null, authorId: 11, proposed: null,
  }));
  const fileData = new Map<number, PickedFile>();
  const receipts = new Map<string, { fingerprint: string; detail: object }>();
  const detail = (item: Item, actor: Actor) => {
    const { id, kind, title, status, owner, reference, due, context, description, revision, fields, history, files, proposed } = item;
    return { id, kind, title, status, owner, reference, due, context, description, revision, fields, history, files, proposed,
      type: 'specialist-detail', actions: options(item, actor) };
  };
  const assignedName = (id: number | null) => actors.find((actor) => actor.id === id)?.label ?? '';
  const isVisible = (item: Item, actor: Actor) => actor.mode === 'manager' || actor.mode === 'reviewer' ||
    item.ownerId === actor.id || item.leadId === actor.id || item.authorId === actor.id;
  function log(item: Item, actor: Actor, action: SpecialistAction | 'create', note: string) {
    item.revision = token();
    item.history = [{ id: counter, actor: actor.label, action, status: item.status, note, at: date }, ...item.history].slice(0, 30);
  }

  function handle<T>(path: string | undefined, input: Record<string, unknown>, respond: ResponseFactory<T>) {
    if (!path?.startsWith('specialist/')) return null;
    const reject = (status: number, reason = 'invalid-specialist') => respond({ type: 'rejected', kind: 'rejected', reason }, status);
    const actor = previewActor(input.previewRole ?? 'manager');
    const kind = input.kind as SpecialistKind;
    if (!actor || !specialistKinds.includes(kind)) return reject(400);
    const item = items.find((row) => row.kind === kind && row.id === input.id && isVisible(row, actor));
    const canCreate = actor.mode === 'manager' || actor.mode === 'team-lead';
    const query = String(input.query ?? '').trim().toLowerCase();
    if (path === 'specialist/options') {
      if (!canCreate) return reject(403);
      return respond({ type: 'specialist-options', kind, contexts: contexts.filter((entry) => [entry.project, entry.customer, entry.tool, entry.taskId ?? '']
        .join(' ').toLowerCase().includes(query)), subjects: actors.filter(({ mode }) => mode === 'developer' || mode === 'tester') });
    }
    if (path === 'specialist/list') {
      const queue = input.queue as typeof specialistQueues[number];
      if (!specialistQueues.includes(queue)) return reject(400);
      const matches = items.filter((entry) => entry.kind === kind && isVisible(entry, actor) &&
        [entry.reference, entry.title, entry.context.project, entry.context.customer, entry.context.suite, entry.context.tool,
          entry.owner, entry.status, entry.fields.teamLead, entry.fields.developer]
          .join(' ').toLowerCase().includes(query));
      const groups = {
        all: matches, mine: matches.filter((entry) => entry.ownerId === actor.id || entry.authorId === actor.id || entry.leadId === actor.id),
        inbox: matches.filter((entry) => available(entry, actor).some((action) => action !== 'add-evidence' && action !== 'reopen')),
        closed: matches.filter((entry) => terminal.includes(entry.status)),
      };
      const rows = groups[queue].filter(({ id }) => input.before === undefined || id < Number(input.before));
      const page = rows.slice(0, 30);
      return respond({ type: 'specialist-list', kind, queue, items: page, next: rows.length > 30 ? page.at(-1)?.id : null,
        counts: Object.fromEntries(specialistQueues.map((key) => [key, groups[key].length])) });
    }
    if (path === 'specialist/detail') return item ? respond(detail(item, actor)) : reject(404, 'specialist-not-found');

    const key = typeof input.requestKey === 'string' && input.requestKey ? [actor.id, path, input.requestKey].join(':') : null;
    if (!key) return reject(400);
    const fingerprint = JSON.stringify(input);
    const receipt = receipts.get(key);
    if (receipt) return receipt.fingerprint === fingerprint ? respond(receipt.detail) : reject(409, 'specialist-conflict');
    const saved = (row: Item) => {
      const result = detail(row, actor);
      receipts.set(key!, { fingerprint, detail: JSON.parse(JSON.stringify(result)) as object });
      return respond(result);
    };
    if (path === 'specialist/create') {
      if (!canCreate) return reject(403);
      const context = contexts.find(({ id }) => id === input.contextId);
      const fields = input.fields as Record<string, string> | null;
      const subject = actors.find(({ id, mode }) => id === input.subjectId && (mode === 'developer' || mode === 'tester'));
      if (!context || typeof input.title !== 'string' || !input.title.trim() || typeof input.description !== 'string'
        || !input.description.trim() || !fields || (kind === 'internal-feedback' && (!subject || !/^[1-5]$/.test(fields.rating)))
        || (input.due !== undefined && (typeof input.due !== 'string' || !validSpecialistDate(input.due)))
        || Object.entries(fields).some(([key, value]) => !specialistFields[kind].some(([allowed]) => key === allowed)
          || typeof value !== 'string' || value.length > 16_384)) return reject(400);
      const id = ++counter;
      const record: Item = { id, kind, title: input.title.trim(), description: input.description.trim(), fields: { ...fields,
        ...(subject ? { subject: subject.label } : {}) }, status: kind === 'compliance' ? 'Draft' : 'Yet to Assign',
      context, due: input.due as string ?? '', owner: '', ownerId: null, leadId: actor.mode === 'team-lead' ? actor.id : null, authorId: actor.id,
      reference: prefixes[specialistKinds.indexOf(kind)] + '-' + id, revision: '', history: [], files: [], proposed: null };
      log(record, actor, 'create', ''); items.unshift(record);
      return saved(record);
    }
    if (path !== 'specialist/apply' || !item) return reject(404, 'specialist-not-found');
    if (input.revision !== item.revision) return reject(409, 'specialist-conflict');
    const action = input.action as SpecialistAction;
    const option = options(item, actor).find((entry) => entry.action === action);
    if (!option || !Object.hasOwn(specialistActions, action)) return reject(403);
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    const file = input.file as PickedFile | undefined;
    const candidate = option.candidates.find(({ id }) => id === input.candidateId);
    const due = typeof input.due === 'string' ? input.due : '';
    const start = typeof input.start === 'string' ? input.start : '';
    if (note.length > 4096 || (option.note === 'required' && !note)
      || (candidateActions[action] && !candidate) || (option.dates && (!validSpecialistDate(due) || (start && (!validSpecialistDate(start) || start > due))))
      || (option.file && (!file?.uri || !file.name || (action === 'upload-sheet' && !validComplianceFilename(file.name))))
      || (action === 'submit-compliance' && !item.fields.sheet)
      || (!option.file && file) || (input.candidateId !== undefined && !isSpecialistId(input.candidateId))) return reject(400);
    const owner = (id: number | null) => { item.ownerId = id; item.owner = assignedName(id); };
    switch (action) {
      case 'assign-lead': item.leadId = candidate!.id; item.fields.teamLead = candidate!.label; break;
      case 'assign': case 'reassign': owner(candidate!.id); if (action === 'assign') item.status = 'Assigned'; break;
      case 'submit-testing':
        item.fields.developer = item.owner;
        item.fields.developerId = String(item.ownerId);
        owner(candidate!.id); item.status = 'Developed'; break;
      case 'return-test': owner(Number(item.fields.developerId)); item.status = 'Returned for development'; break;
      case 'pass-test': item.status = 'Tested'; break;
      case 'mark-ready': item.status = 'Ready to Deliver'; break;
      case 'deliver': item.status = 'Delivered'; item.fields.delivery = note; break;
      case 'close': item.status = item.kind.endsWith('feedback') ? 'Closed' : 'Close'; break;
      case 'reopen': item.status = 'Re-Open'; break;
      case 'request-date': item.proposed = { start, due, reason: note, by: actor.label }; item.dateRequester = actor.id; break;
      case 'approve-date':
        item.due = item.proposed!.due;
        if (item.proposed!.start) item.fields.start = item.proposed!.start;
        item.proposed = null; delete item.dateRequester; break;
      case 'return-date': item.proposed = null; delete item.dateRequester; break;
      case 'upload-sheet':
      case 'add-evidence':
        fileData.set(++counter, file!);
        item.files = [{ id: counter, name: file!.name, mimeType: file!.mimeType || 'application/octet-stream' }, ...item.files].slice(0, 30);
        if (action === 'upload-sheet') item.fields.sheet = file!.name;
        break;
      case 'submit-compliance': item.status = 'Submitted'; break;
      case 'return-compliance': item.status = 'Draft'; break;
      case 'remove-compliance': item.status = 'Removed'; break;
      case 'follow-up': item.status = 'In follow-up'; item.due = due; item.fields.followUp = note; break;
      case 'submit-review': item.status = 'Ready for review'; break;
      case 'return-review': item.status = 'In follow-up'; break;
    }
    log(item, actor, action, note);
    return saved(item);
  }

  function attachment(kind: SpecialistKind, id: number, fileId: number, role: SpecialistRole) {
    const actor = previewActor(role);
    const item = items.find((row) => row.kind === kind && row.id === id);
    return actor && item && isVisible(item, actor) && item.files.some((file) => file.id === fileId) ? fileData.get(fileId) : undefined;
  }

  return { handle, attachment };
}
