import { ENDPOINTS } from '../../config/endpoints.ts';
import type { Grant } from '../../domain/auth/auth.contract.ts';
import { decodeMobileProfile } from '../../domain/auth/capabilities.ts';
import { asList, asRecord, firstStr, posInt, str } from '../../domain/common/parsers.ts';
import { AuthError } from '../../domain/errors.ts';
import {
  helpdeskQueues, ticketStates, type DeskAction, type DeskChoice, type DeskOptions, type DeskSla,
  type HelpdeskRole, type TicketCreate, type TicketDetail, type TicketEvent,
  type TicketKind, type TicketLane, type TicketQueue, type TicketRow, type TicketState,
  type TicketTarget, type TicketWrite,
} from '../../domain/helpdesk/helpdesk-contract.ts';
import type { HttpClient } from './axios-client.ts';
import { readOptionPayload } from './option-reader.ts';

function stringOptions(value: unknown, keys: readonly string[]): DeskChoice[] {
  if (!Array.isArray(value)) return [];
  const out: DeskChoice[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const text = typeof entry === 'string' ? entry.trim() : firstStr(asRecord(entry) ?? {}, keys);
    if (text && text.toLowerCase() !== 'na' && !seen.has(text)) {
      seen.add(text);
      out.push({ id: text, label: text });
    }
  }
  return out;
}

function categoryMappings(rows: Record<string, unknown>[]) {
  const catalog = new Map<string, Map<string, Map<string, DeskChoice>>>();
  for (const row of rows) {
    const category = firstStr(row, ['category']);
    const subcategory = firstStr(row, ['subCategory1', 'subcategory']);
    const classification = firstStr(row, ['subCategory2', 'classification']);
    if (!category || category.toLowerCase() === 'na') continue;
    const subcategories = catalog.get(category) ?? new Map<string, Map<string, DeskChoice>>();
    catalog.set(category, subcategories);
    if (!subcategory || subcategory.toLowerCase() === 'na') continue;
    const classes = subcategories.get(subcategory) ?? new Map<string, DeskChoice>();
    subcategories.set(subcategory, classes);
    if (classification && classification.toLowerCase() !== 'na') classes.set(classification, { id: classification, label: classification });
  }
  return catalog;
}

function mapTicketState(status: string): TicketState {
  const normalized = status.trim().toLowerCase();
  if (normalized.includes('hold')) return 'hold';
  if (normalized.includes('progress') || normalized === 'wip') return 'working';
  if (normalized.includes('assign')) return 'assigned';
  if (normalized.includes('resolv')) return 'resolved';
  if (normalized.includes('clos')) return 'closed';
  if (normalized.includes('reject')) return 'rejected';
  if (normalized.includes('reopen')) return 'reopened';
  if (normalized.includes('transfer')) return 'transfer';
  if (ticketStates.includes(normalized as TicketState)) return normalized as TicketState;
  return 'new';
}

function queueStatusParam(queue: TicketQueue): string | undefined {
  switch (queue) {
    case 'all': return undefined;
    case 'open': return 'Open';
    case 'intake': return 'New';
    case 'assigned': return 'Assigned';
    case 'working': return 'In Progress';
    case 'hold': return 'On Hold';
    case 'resolved': return 'Resolved';
    case 'closed': return 'Closed';
    case 'rejected': return 'Rejected';
    default: return undefined;
  }
}

function queueMatches(state: TicketState, escalated: boolean, queue: TicketQueue): boolean {
  if (queue === 'all') return true;
  if (queue === 'open') return state !== 'closed' && state !== 'resolved' && state !== 'rejected' && state !== 'unassigned-closed';
  if (queue === 'intake') return state === 'new';
  if (queue === 'escalated') return escalated;
  return state === queue;
}

export function createHelpdeskService(http: HttpClient) {
  const ticketEventsCache = new Map<number, TicketEvent[]>();
  const ticketContextCache = new Map<number, { priority: string; severity: string; status: string }>();

  function mapTicketRow(row: Record<string, unknown>, idx = 0): TicketRow {
    const id = posInt(row.id ?? row.ticketId ?? row.tId ?? row.srNo) ?? (idx + 1);
    const status = firstStr(row, ['status'], 'New');
    return {
      id,
      kind: str(row.kind).toLowerCase() === 'problem' ? 'problem' : 'incident',
      reference: firstStr(row, ['reference', 'ticketNo', 'tId'], `INC-${id}`),
      subject: firstStr(row, ['subject', 'title'], `Ticket #${id}`),
      status,
      state: mapTicketState(status),
      requester: firstStr(row, ['requester', 'requesterName', 'tRequester', 'createdBy'], 'User'),
      assignedTo: firstStr(row, ['assignedTo', 'engineer', 'assignee']),
      priority: firstStr(row, ['priority'], 'Medium'),
      vip: row.vip === true,
      escalated: row.escalated === true,
      updatedAt: firstStr(row, ['updatedAt', 'lastUpdated', 'createdAt', 'date'], new Date().toISOString()),
    };
  }

  return {
    async deskOptions(
      grant: Grant,
      params: { requesterId?: string; query?: string; previewRole?: HelpdeskRole; kind?: TicketKind },
      signal?: AbortSignal,
    ): Promise<DeskOptions> {
      const data = await readOptionPayload(http, ENDPOINTS.masters.helpdeskOptions, {
        signal, token: grant.sessionToken,
      });
      const body = asRecord(data) ?? {};
      if (!Array.isArray(body.categories) && !Array.isArray(body.categoryMappings)) throw new AuthError('bad-response');
      const mappings = asList(body.categoryMappings);
      const mappedCategories = categoryMappings(mappings);
      const severities = stringOptions(body.severities ?? body.severity, ['name', 'severity', 'label']);
      const priorityList = stringOptions(body.priorities ?? body.priority, ['name', 'priority', 'label']);
      const priorities = priorityList.map((priority) => {
        const paired = stringOptions(mappings.filter((row) => firstStr(row, ['priority']) === priority.id), ['severity']);
        return { ...priority, children: paired.length ? paired : severities };
      });

      const rawCategories = Array.isArray(body.categories) ? body.categories : [];
      const sub1Default = stringOptions(body.subCategories1 ?? body.subcategories1 ?? body.subCategories, ['name', 'subCategory1', 'label']);
      const sub2Default = stringOptions(body.subCategories2 ?? body.subcategories2, ['name', 'subCategory2', 'label']);
      const categories = Array.isArray(body.categoryMappings) ? [...new Set([
        ...stringOptions(rawCategories, ['name', 'category', 'label', 'id']).map(({ id }) => id),
        ...mappedCategories.keys(),
      ])].map((id) => ({
        id, label: id, subcategories: [...(mappedCategories.get(id) ?? new Map())].map(([sub, classes]) => ({
          id: sub, label: sub, children: [...classes.values()],
        })),
      })) : rawCategories.map((entry) => {
        const row = asRecord(entry) ?? {};
        const name = typeof entry === 'string' ? entry.trim() : firstStr(row, ['name', 'category', 'label', 'id']);
        const subList = row.subcategories ?? row.subCategories ?? row.children;
        const subcategories = Array.isArray(subList)
          ? subList.map((sub) => {
            if (typeof sub === 'string') return { id: sub.trim(), label: sub.trim(), children: sub2Default };
            const subRow = asRecord(sub) ?? {};
            const subName = firstStr(subRow, ['name', 'subCategory1', 'label', 'id']);
            const children = stringOptions(subRow.children ?? subRow.subCategories2 ?? subRow.subcategories2, ['name', 'subCategory2', 'label']);
            return { id: subName, label: subName, children };
          }).filter((sub) => Boolean(sub.id))
          : sub1Default.map((sub) => ({ ...sub, children: sub2Default }));
        return { id: name, label: name, subcategories };
      }).filter((category) => category.id);

      const subjects = stringOptions(body.subjects, ['name', 'subject', 'label']);
      const rawAssets = asList(body.assets, ['assets', 'items']);
      const assets = rawAssets.map((row, idx) => ({
        id: firstStr(row, ['id', 'code'], String(idx + 1)),
        label: firstStr(row, ['label', 'name'], 'Asset'),
        code: firstStr(row, ['code', 'assetTag', 'id'], `A-${idx + 1}`),
        category: firstStr(row, ['category'], 'Hardware'),
        location: firstStr(row, ['location'], ''),
        status: firstStr(row, ['status'], 'Active'),
      }));
      const q = (params.query ?? '').trim().toLowerCase();
      return {
        subjects,
        categories,
        priorities,
        requesters: stringOptions(body.requesters, ['name', 'username', 'label']),
        assets: q ? assets.filter((a) => `${a.code} ${a.label} ${a.location}`.toLowerCase().includes(q)) : assets,
      };
    },

    async deskTickets(
      grant: Grant,
      _lane: TicketLane,
      queue: TicketQueue,
      params: { before?: number; query?: string; previewRole?: HelpdeskRole },
      signal?: AbortSignal,
    ) {
      const { status, data } = await http.request(ENDPOINTS.tickets.root, {
        method: 'GET',
        query: { status: queueStatusParam(queue) },
        signal,
        token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError('unavailable');
      const rows = asList(data, ['tickets', 'items', 'data']);
      const all = rows.map(mapTicketRow);
      const q = (params.query ?? '').trim().toLowerCase();
      const filteredByQuery = q
        ? all.filter((item) => [item.reference, item.subject, item.status, item.assignedTo].join(' ').toLowerCase().includes(q))
        : all;
      const counts = Object.fromEntries(helpdeskQueues.map((name) => [
        name,
        filteredByQuery.filter((item) => queueMatches(item.state, item.escalated, name)).length,
      ])) as Record<TicketQueue, number>;
      let items = filteredByQuery.filter((item) => queueMatches(item.state, item.escalated, queue));
      items.sort((a, b) => b.id - a.id);
      if (params.before !== undefined) items = items.filter((item) => item.id < params.before!);
      const page = items.slice(0, 30);
      return { items: page, next: items.length > 30 ? page.at(-1)!.id : null, counts };
    },

    async deskTicket(grant: Grant, target: TicketTarget, _previewRole?: HelpdeskRole, signal?: AbortSignal): Promise<TicketDetail> {
      let ticketId = 'id' in target ? target.id : 0;
      if (!ticketId && 'reference' in target) {
        const listRes = await http.request(ENDPOINTS.tickets.root, { method: 'GET', signal, token: grant.sessionToken });
        const rows = asList(listRes.data, ['tickets', 'items', 'data']);
        const match = rows.find((row) => firstStr(row, ['reference', 'ticketNo']).toLowerCase() === target.reference.toLowerCase());
        ticketId = posInt(match?.id ?? match?.ticketId ?? match?.tId) ?? 0;
      }
      if (!ticketId) throw new AuthError('not-found');
      const [detailRes, slaRes, assignees] = await Promise.all([
        http.request(ENDPOINTS.tickets.detail(ticketId), { method: 'GET', signal, token: grant.sessionToken }),
        http.request(ENDPOINTS.tickets.sla(ticketId), { method: 'GET', signal, token: grant.sessionToken })
          .catch(() => ({ status: 404, headers: {}, data: null })),
        readOptionPayload(http, ENDPOINTS.tickets.assignees, { signal, token: grant.sessionToken })
          .catch((error: unknown) => {
            if (error instanceof AuthError && error.code === 'expired') throw error;
            return null;
          }),
      ]);
      if (detailRes.status === 404) throw new AuthError('not-found');
      if (detailRes.status >= 400) throw new AuthError('unavailable');
      const body = asRecord(detailRes.data) ?? {};
      const row = asRecord(body.ticket ?? body.detail ?? body) ?? {};
      const base = mapTicketRow({ ...row, id: row.id ?? row.ticketId ?? ticketId });
      const severity = firstStr(row, ['severity'], 'Medium');
      ticketContextCache.set(base.id, { priority: base.priority, severity, status: base.status });

      const trackingRows = asList(body.tracking ?? body.events ?? body.history ?? body.comments, ['tracking', 'events', 'history', 'comments', 'items']);
      const events: TicketEvent[] = trackingRows.map((entry, idx) => ({
        id: posInt(entry.id ?? entry.srNo) ?? (trackingRows.length - idx),
        action: firstStr(entry, ['action', 'type', 'status'], 'Update'),
        at: firstStr(entry, ['at', 'activityDate', 'createdAt', 'date'], base.updatedAt),
        actor: firstStr(entry, ['actor', 'createdBy', 'username', 'user'], base.requester),
        note: firstStr(entry, ['note', 'message', 'comment']),
        status: firstStr(entry, ['status'], base.status),
        channel: str(entry.channel).toLowerCase() === 'staff' ? 'staff' : 'public',
      }));
      ticketEventsCache.set(base.id, events);

      let sla: DeskSla | null = null;
      const slaBody = asRecord(slaRes.data);
      if (slaRes.status < 400 && slaBody) {
        const src = asRecord(slaBody.sla) ?? slaBody;
        sla = {
          policy: firstStr(src, ['policy', 'slaPolicy', 'name'], 'Standard SLA'),
          state: firstStr(src, ['state', 'status', 'escalationStatus'], 'Active'),
          times: {
            createdAt: firstStr(src, ['createdAt', 'raisedAt']),
            assignedAt: firstStr(src, ['assignedAt']),
            acceptedAt: firstStr(src, ['acceptedAt']),
            respondBy: firstStr(src, ['respondBy', 'responseDue']),
            resolveBy: firstStr(src, ['resolveBy', 'resolutionDue']),
            holdSince: firstStr(src, ['holdSince']),
            escalatedAt: firstStr(src, ['escalatedAt']),
            resolvedAt: firstStr(src, ['resolvedAt']),
            closedAt: firstStr(src, ['closedAt']),
          },
        };
      }

      const rawEngineers = asList(assignees, ['engineers', 'assignees', 'users', 'items', 'data']);
      const engineers = new Map<string, DeskChoice>();
      for (const eng of rawEngineers) {
        const id = firstStr(eng, ['username', 'id', 'code']);
        const label = firstStr(eng, ['fullname', 'name', 'label', 'username'], id);
        if (id && label) engineers.set(id, { id, label });
      }
      const actions: DeskAction[] = [];
      if (base.state !== 'closed') {
        actions.push({ action: 'reply', note: 'required', file: false, people: [], incidents: [] });
        if (engineers.size) {
          actions.push({ action: base.assignedTo ? 'reassign' : 'assign', note: 'optional', file: false, people: [...engineers.values()], incidents: [] });
        }
        if (base.state === 'hold') {
          actions.push({ action: 'resume', note: 'optional', file: false, people: [], incidents: [] });
        } else if (base.state !== 'resolved') {
          actions.push({ action: 'hold', note: 'required', file: false, people: [], incidents: [] });
          actions.push({ action: 'resolve', note: 'required', file: false, people: [], incidents: [] });
        }
        actions.push({ action: 'close', note: 'required', file: false, people: [], incidents: [] });
      }

      return {
        ...base,
        revision: 'mobile-api-ticket'.padEnd(43, '_'),
        description: firstStr(row, ['description', 'desc']),
        category: firstStr(row, ['category'], 'General'),
        subcategory: firstStr(row, ['subCategory1', 'subcategory']),
        classification: firstStr(row, ['subCategory2', 'classification']),
        severity,
        reportedBy: firstStr(row, ['reportedBy', 'requester'], base.requester),
        asset: null,
        actions,
        files: [],
        linked: [],
        sla,
        cause: firstStr(row, ['cause']),
        fix: firstStr(row, ['fix']),
        workaround: firstStr(row, ['workaround']),
        resolution: firstStr(row, ['solution', 'resolution']),
      };
    },

    async deskEvents(
      grant: Grant,
      _kind: TicketKind,
      id: number,
      feed: 'conversation' | 'history',
      before?: number,
      _previewRole?: HelpdeskRole,
      signal?: AbortSignal,
    ) {
      let events = ticketEventsCache.get(id);
      if (!events) {
        await http.request(ENDPOINTS.tickets.detail(id), { method: 'GET', signal, token: grant.sessionToken }).then(({ data }) => {
          const body = asRecord(data) ?? {};
          const trackingRows = asList(body.tracking ?? body.events ?? body.history ?? body.comments, ['tracking', 'events', 'history', 'comments', 'items']);
          events = trackingRows.map((entry, idx) => ({
            id: posInt(entry.id ?? entry.srNo) ?? (trackingRows.length - idx),
            action: firstStr(entry, ['action', 'type', 'status'], 'Update'),
            at: firstStr(entry, ['at', 'activityDate', 'createdAt', 'date']),
            actor: firstStr(entry, ['actor', 'createdBy', 'username', 'user']),
            note: firstStr(entry, ['note', 'message', 'comment']),
            status: firstStr(entry, ['status'], 'Open'),
            channel: str(entry.channel).toLowerCase() === 'staff' ? 'staff' : 'public',
          }));
          ticketEventsCache.set(id, events);
        }).catch(() => { events = []; });
      }
      let filtered = (events ?? []).filter((entry) => feed !== 'conversation' || entry.channel === 'public');
      filtered.sort((a, b) => b.id - a.id);
      if (before !== undefined) filtered = filtered.filter((entry) => entry.id < before);
      const page = filtered.slice(0, 30);
      return { items: page, next: filtered.length > 30 ? page.at(-1)!.id : null };
    },

    async deskCreate(grant: Grant, draft: TicketCreate, _previewRole?: HelpdeskRole, signal?: AbortSignal): Promise<TicketDetail> {
      const meRes = await http.request(ENDPOINTS.auth.me, { method: 'GET', signal, token: grant.sessionToken })
        .catch(() => ({ status: 200, headers: {}, data: {} }));
      const profile = decodeMobileProfile(asRecord(meRes.data) ?? {});
      const payload = {
        subject: draft.subject,
        description: draft.description,
        category: draft.categoryId,
        subCategory1: draft.subcategoryId ?? '',
        subCategory2: draft.classificationId ?? '',
        priority: draft.priorityId,
        severity: draft.severityId,
        branch: profile.branch || 'Vashi',
        department: profile.department || 'SOFTWARE DEVELOPMENT',
      };
      const { status, data } = await http.request(ENDPOINTS.tickets.root, {
        method: 'POST',
        body: payload,
        signal,
        token: grant.sessionToken,
      });
      if (status === 400) throw new AuthError('invalid-ticket');
      if (status >= 400) throw new AuthError('unavailable');
      const body = asRecord(data) ?? {};
      const row = asRecord(body.ticket ?? body) ?? {};
      const id = posInt(row.id ?? row.ticketId ?? row.tId) ?? Math.floor(Date.now() % 1_000_000) + 1000;
      const base = mapTicketRow({ ...payload, ...row, id });
      return {
        ...base,
        revision: 'mobile-api-ticket'.padEnd(43, '_'),
        description: draft.description,
        category: draft.categoryId,
        subcategory: draft.subcategoryId ?? '',
        classification: draft.classificationId ?? '',
        severity: draft.severityId,
        reportedBy: base.requester,
        asset: null,
        actions: [],
        files: [],
        linked: [],
        sla: null,
        cause: '',
        fix: '',
        workaround: '',
        resolution: '',
      };
    },

    async deskWrite(grant: Grant, draft: TicketWrite, _previewRole?: HelpdeskRole, signal?: AbortSignal): Promise<TicketDetail> {
      const cached = ticketContextCache.get(draft.id) ?? { priority: 'Medium', severity: 'Medium', status: 'In Progress' };
      let path: string = ENDPOINTS.tickets.comment(draft.id);
      let body: Record<string, unknown> = { message: draft.note ?? '', status: cached.status };
      if (draft.action === 'assign' || draft.action === 'reassign') {
        path = ENDPOINTS.tickets.assign(draft.id);
        body = {
          assignType: 'Engineer',
          assignedTo: draft.candidateId ?? '',
          group: '',
          priority: cached.priority,
          severity: cached.severity,
          note: draft.note ?? '',
        };
      } else if (draft.action === 'resolve' || draft.action === 'resolve-problem' || draft.action === 'hold' || draft.action === 'resume') {
        path = ENDPOINTS.tickets.resolve(draft.id);
        body = {
          status: draft.action === 'hold' ? 'On Hold' : draft.action === 'resume' ? 'In Progress' : 'Resolved',
          solution: draft.note ?? '',
        };
      } else if (draft.action === 'close' || draft.action === 'confirm-close') {
        path = ENDPOINTS.tickets.close(draft.id);
        body = { reason: draft.note ?? 'Confirmed issue is resolved' };
      }
      const { status } = await http.request(path, {
        method: 'POST',
        body,
        signal,
        token: grant.sessionToken,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status === 400) throw new AuthError('invalid-ticket');
      if (status === 409) throw new AuthError('ticket-conflict');
      if (status >= 400) throw new AuthError('unavailable');

      const detailRes = await http.request(ENDPOINTS.tickets.detail(draft.id), {
        method: 'GET',
        signal,
        token: grant.sessionToken,
      });
      const row = asRecord(asRecord(detailRes.data)?.ticket ?? detailRes.data) ?? { id: draft.id };
      const base = mapTicketRow({ ...row, id: draft.id });
      return {
        ...base,
        revision: 'mobile-api-ticket'.padEnd(43, '_'),
        description: firstStr(row, ['description', 'desc']),
        category: firstStr(row, ['category'], 'General'),
        subcategory: firstStr(row, ['subCategory1', 'subcategory']),
        classification: firstStr(row, ['subCategory2', 'classification']),
        severity: firstStr(row, ['severity'], cached.severity),
        reportedBy: firstStr(row, ['reportedBy', 'requester'], base.requester),
        asset: null,
        actions: [],
        files: [],
        linked: [],
        sla: null,
        cause: firstStr(row, ['cause']),
        fix: firstStr(row, ['fix']),
        workaround: firstStr(row, ['workaround']),
        resolution: firstStr(row, ['solution', 'resolution']),
      };
    },
  };
}
