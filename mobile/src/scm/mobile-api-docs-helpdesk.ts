import { AuthError } from './auth-error.ts';
import type { Attachment, AttachmentKind, AttachmentTarget } from './attachments-contract.ts';
import type { DocumentOptions } from './document-authoring.ts';
import {
  helpdeskQueues, ticketStates, type DeskAction, type DeskChoice, type DeskSla,
  type HelpdeskRole, type TicketCreate, type TicketDetail, type TicketEvent,
  type TicketKind, type TicketLane, type TicketQueue, type TicketRow, type TicketState,
  type TicketTarget, type TicketWrite,
} from './helpdesk-contract.ts';
import type { KickoffDraft, KickoffOptions } from './kickoff-contract.ts';
import {
  asList, asRecord, createMobileRequester, decodeMobileProfile, firstStr, posInt, str,
  type MobileGrant, type MobileRequester,
} from './mobile-api.ts';
import type {
  DocumentQueueMode, DocumentReviewDecision, DocumentReviewItem, DocumentReviewScope,
  KickoffRegisterRow, ProjectRecord, ProjectRecordDetail, ProjectRecordScope, ProjectRecordTarget,
} from './projects-contract.ts';

const slotMap: Record<DocumentReviewScope, Partial<Record<AttachmentKind, string>>> = {
  requirement: {
    'requirement-file': 'rdUpload',
    'masked-po': 'maskedPO',
    'scope-of-work': 'scopeWork',
    rfp: 'rfp',
    other: 'other',
  },
  understanding: {
    'understanding-file': 'udFile',
    'other-understanding': 'otherUd',
    'requirement-file': 'rdFile',
    'masked-po': 'maskedPO',
    'scope-of-work': 'scopeWork',
    rfp: 'rfp',
    other: 'other',
  },
};

export function mobileDocumentSlot(scope: DocumentReviewScope, kind: AttachmentKind): string {
  return slotMap[scope][kind] ?? 'other';
}

function inferMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
  if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.txt')) return 'text/plain';
  return 'application/octet-stream';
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

export function createMobileDocsHelpdeskHandlers(baseUrl: URL, send: MobileRequester, timeoutMs = 9000) {
  const mobileRequest = createMobileRequester(baseUrl, send, timeoutMs);
  const recordAttachmentsCache = new Map<string, Attachment[]>();
  const ticketEventsCache = new Map<number, TicketEvent[]>();
  const kickoffRosterCache = new Map<number, string>();
  const ticketContextCache = new Map<number, { priority: string; severity: string; status: string }>();

  function mapRecordSummary(row: Record<string, unknown>, scope: ProjectRecordScope, idx = 0): ProjectRecord {
    const id = posInt(row.id ?? row.reqDocId ?? row.udDocId ?? row.srNo ?? row.meetingId) ?? (idx + 1);
    const prefix = scope === 'requirement' ? 'RD' : scope === 'understanding' ? 'UD' : 'KO';
    return {
      id,
      reference: firstStr(row, ['reference', 'rdNumber', 'udNumber', 'docNumber', 'meetingNo'], `${prefix}-${id}`),
      date: firstStr(row, ['date', 'createdAt', 'submittedDate', 'meetingDate']),
      status: firstStr(row, ['status', 'rdStatus', 'udStatus'], scope === 'kickoff' ? 'Meeting Scheduled' : 'Pending'),
      format: firstStr(row, ['format', 'typesMeeting', 'meetingType']),
    };
  }

  function extractAttachments(scope: DocumentReviewScope, recordId: number, row: Record<string, unknown>): Attachment[] {
    const mappings = slotMap[scope];
    const items: Attachment[] = [];
    for (const [kind, slot] of Object.entries(mappings) as [AttachmentKind, string][]) {
      const name = firstStr(row, [slot, kind]);
      if (name) items.push({ kind, name, mimeType: inferMimeType(name) });
    }
    recordAttachmentsCache.set(`${scope}:${recordId}`, items);
    return items;
  }

  function mapRecordDetail(scope: ProjectRecordScope, projectId: number, recordId: number, row: Record<string, unknown>): ProjectRecordDetail {
    const item = mapRecordSummary(row, scope);
    const fields: Record<string, string> = {};
    const fieldAliases: Record<string, readonly string[]> = {
      description: ['description', 'desc'],
      requirementNote: ['requirementNote', 'rdNote', 'note'],
      reviewedBy: ['reviewedBy', 'approvedBy'],
      reviewedAt: ['reviewedAt', 'approvedDate'],
      purchaseOrder: ['purchaseOrder', 'poNumber'],
      submittedBy: ['submittedBy', 'userId', 'createdBy'],
      designation: ['designation'],
      productManager: ['productManager', 'productionManager'],
      function: ['function', 'functionName'],
      suite: ['suite', 'productSuit'],
      tool: ['tool', 'productTool'],
      projectDescription: ['projectDescription'],
      objectives: ['objectives'],
      projectScope: ['projectScope', 'scope'],
      start: ['start', 'startDate'],
      end: ['end', 'endDate'],
      functional: ['functional', 'functionalReq'],
      nonfunctional: ['nonfunctional', 'nonFunctionalReq'],
      technical: ['technical', 'technicalReq'],
      rejectedBy: ['rejectedBy', 'rejectedByMD'],
      rejectedDate: ['rejectedDate', 'rejectedMDDate'],
      rejectionReason: ['rejectionReason', 'rejectMDReason'],
      understandingNote: ['understandingNote', 'udNote'],
      requirementReference: ['requirementReference', 'rdNumber'],
      teamLead: ['teamLead', 'teamLeader'],
      developers: ['developers'],
      conference: ['conference', 'typesMeeting'],
      meetingLink: ['meetingLink', 'generatedLink'],
      telephone: ['telephone'],
      room: ['room', 'typesOfRooms'],
      roomCapacity: ['roomCapacity'],
      meetingResource: ['meetingResource'],
      resources: ['resources'],
      projectHead: ['projectHead'],
      salesManager: ['salesManager'],
      attendees: ['attendees', 'personInMeeting'],
      understandingReference: ['understandingReference', 'udNumber'],
    };
    for (const [key, aliases] of Object.entries(fieldAliases)) {
      const value = firstStr(row, aliases);
      if (value) fields[key] = value;
    }
    if (scope !== 'kickoff') extractAttachments(scope, item.id, row);
    const pending = /pending/i.test(item.status) && !/approved|rejected/i.test(item.status);
    return {
      item: { ...item, id: recordId },
      fields,
      review: pending && scope !== 'kickoff' ? {
        revision: 'mobile-api-doc-review'.padEnd(43, '_'),
        canReject: scope === 'understanding',
      } : null,
    };
  }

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

  async function readAssignOptionsForKickoff(grant: MobileGrant, query?: string, signal?: AbortSignal) {
    const { status, data } = await mobileRequest('tasks/assign-options', {
      method: 'GET',
      query: { q: query || undefined },
      signal,
      token: grant.sessionToken,
    });
    if (status >= 400) return [];
    const rows = Array.isArray(data) ? data : asList(data, ['assignees', 'users', 'items', 'options', 'data']);
    const choices: { id: number; name: string }[] = [];
    rows.forEach((entry, index) => {
      const name = typeof entry === 'string' ? entry.trim() : firstStr(asRecord(entry) ?? {}, ['name', 'fullname', 'fullName', 'label', 'username']);
      if (!name) return;
      const id = (asRecord(entry) ? posInt(asRecord(entry)!.id) : null) ?? (index + 1);
      kickoffRosterCache.set(id, name);
      choices.push({ id, name });
    });
    return choices;
  }

  return {
    documentReviewQueue: async (
      grant: MobileGrant,
      scope: DocumentReviewScope,
      before?: number,
      signal?: AbortSignal,
      mode: DocumentQueueMode = 'pending',
    ) => {
      const path = scope === 'requirement' ? 'documents/requirements' : 'documents/understandings';
      const statusFilter = mode === 'pending'
        ? (scope === 'requirement' ? 'RD Pending For Approval' : 'UD Pending For Approval')
        : undefined;
      const { status, data } = await mobileRequest(path, {
        method: 'GET',
        query: { status: statusFilter },
        signal,
        token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError('unavailable');
      const rows = asList(data, ['documents', 'requirements', 'understandings', 'items', 'data']);
      let items: DocumentReviewItem[] = rows.map((row, idx) => {
        const summary = mapRecordSummary(row, scope, idx);
        return {
          ...summary,
          projectId: posInt(row.projectId) ?? 1,
          projectName: firstStr(row, ['projectName', 'customerName', 'poNumber'], 'Project'),
          projectReference: firstStr(row, ['projectReference', 'poNumber'], summary.reference),
          decisionDate: mode === 'rejected' ? firstStr(row, ['decisionDate', 'rejectedDate', 'rejectedMDDate']) : '',
        };
      });
      if (mode === 'approved') items = items.filter((item) => /approved/i.test(item.status));
      else if (mode === 'rejected') items = items.filter((item) => /rejected/i.test(item.status));
      else if (mode === 'pending') items = items.filter((item) => /pending/i.test(item.status) && !/approved|rejected/i.test(item.status));
      items.sort((a, b) => b.id - a.id);
      if (before !== undefined) items = items.filter((item) => item.id < before);
      const page = items.slice(0, 30);
      return { items: page, next: items.length > 30 ? page.at(-1)!.id : null };
    },

    projectRecords: async (grant: MobileGrant, projectId: number, signal?: AbortSignal) => {
      const [rdRes, udRes, koRes] = await Promise.all([
        mobileRequest('documents/requirements', { method: 'GET', signal, token: grant.sessionToken }).catch(() => ({ status: 200, data: [] })),
        mobileRequest('documents/understandings', { method: 'GET', signal, token: grant.sessionToken }).catch(() => ({ status: 200, data: [] })),
        mobileRequest('documents/kickoffs', { method: 'GET', signal, token: grant.sessionToken }).catch(() => ({ status: 200, data: [] })),
      ]);
      const matchProject = (rows: Record<string, unknown>[]) => {
        const matching = rows.filter((row) => {
          const rowProj = posInt(row.projectId);
          return rowProj === null || rowProj === projectId;
        });
        return matching;
      };
      const reqItems = matchProject(asList(rdRes.data, ['documents', 'requirements', 'items', 'data'])).map((row, idx) => mapRecordSummary(row, 'requirement', idx));
      const udItems = matchProject(asList(udRes.data, ['documents', 'understandings', 'items', 'data'])).map((row, idx) => mapRecordSummary(row, 'understanding', idx));
      const koItems = matchProject(asList(koRes.data, ['kickoffs', 'meetings', 'items', 'data'])).map((row, idx) => mapRecordSummary(row, 'kickoff', idx));
      return {
        projectId,
        requirements: { items: reqItems.slice(0, 20), hasMore: reqItems.length > 20, next: reqItems.length > 20 ? reqItems[19].id : null },
        understanding: { items: udItems.slice(0, 20), hasMore: udItems.length > 20, next: udItems.length > 20 ? udItems[19].id : null },
        kickoff: { items: koItems.slice(0, 20), hasMore: koItems.length > 20, next: koItems.length > 20 ? koItems[19].id : null },
      };
    },

    projectRecordDetail: async (grant: MobileGrant, target: ProjectRecordTarget, signal?: AbortSignal): Promise<ProjectRecordDetail> => {
      if (target.scope === 'kickoff') {
        const { status, data } = await mobileRequest('documents/kickoffs', { method: 'GET', signal, token: grant.sessionToken });
        if (status >= 400) throw new AuthError('unavailable');
        const rows = asList(data, ['kickoffs', 'meetings', 'items', 'data']);
        const row = rows.find((entry) => posInt(entry.id ?? entry.meetingId ?? entry.srNo) === target.recordId);
        if (!row) throw new AuthError('not-found');
        return mapRecordDetail('kickoff', target.id, target.recordId, row);
      }
      const path = target.scope === 'requirement'
        ? `documents/requirements/${target.recordId}`
        : `documents/understandings/${target.recordId}`;
      const { status, data } = await mobileRequest(path, { method: 'GET', signal, token: grant.sessionToken });
      if (status === 404) throw new AuthError('not-found');
      if (status >= 400) throw new AuthError('unavailable');
      const row = asRecord(asRecord(data)?.document ?? asRecord(data)?.item ?? data);
      if (!row) throw new AuthError('bad-response');
      return mapRecordDetail(target.scope, target.id, target.recordId, row);
    },

    reviewProjectRecord: async (
      grant: MobileGrant,
      target: ProjectRecordTarget,
      decision: DocumentReviewDecision,
      signal?: AbortSignal,
    ): Promise<ProjectRecordDetail> => {
      if (target.scope === 'kickoff') throw new AuthError('forbidden');
      const basePath = target.scope === 'requirement'
        ? `documents/requirements/${target.recordId}`
        : `documents/understandings/${target.recordId}`;
      const body = {
        decision: decision.decision,
        reason: decision.decision === 'reject' ? decision.reason : '',
      };
      const { status } = await mobileRequest(`${basePath}/review`, {
        method: 'POST',
        body,
        signal,
        token: grant.sessionToken,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status === 409) throw new AuthError('project-review-conflict');
      if (status >= 400) throw new AuthError('unavailable');
      const detailRes = await mobileRequest(basePath, { method: 'GET', signal, token: grant.sessionToken });
      const row = asRecord(asRecord(detailRes.data)?.document ?? asRecord(detailRes.data)?.item ?? detailRes.data) ?? {};
      return mapRecordDetail(target.scope, target.id, target.recordId, row);
    },

    documentOptions: async (
      grant: MobileGrant,
      projectId: number,
      scope: DocumentReviewScope,
      options: { recordId?: number; query?: string; before?: number },
      signal?: AbortSignal,
    ): Promise<DocumentOptions> => {
      const people = await readAssignOptionsForKickoff(grant, options.query, signal);
      const mappedPeople = people.map(({ id, name }) => ({ id, label: name }));
      if (scope === 'requirement') {
        return {
          links: [{ id: projectId, reference: `PO-${projectId}`, orderId: projectId, purchaseOrder: `PO-${projectId}`, suite: '', tool: '', productManager: '', function: '' }],
          next: null,
          leads: mappedPeople,
          developers: mappedPeople,
        };
      }
      const { status, data } = await mobileRequest('documents/requirements', { method: 'GET', signal, token: grant.sessionToken });
      const rows = status < 400 ? asList(data, ['documents', 'requirements', 'items', 'data']) : [];
      const links = rows.slice(0, 30).map((row, idx) => {
        const id = posInt(row.id ?? row.reqDocId ?? row.srNo) ?? (idx + 1);
        return {
          id,
          reference: firstStr(row, ['reference', 'rdNumber'], `RD-${id}`),
          orderId: posInt(row.orderId) ?? id,
          purchaseOrder: firstStr(row, ['poNumber', 'purchaseOrder'], `PO-${id}`),
          suite: firstStr(row, ['productSuit', 'suite']),
          tool: firstStr(row, ['productTool', 'tool']),
          productManager: firstStr(row, ['productManager']),
          function: firstStr(row, ['functionName', 'function']),
        };
      });
      return { links, next: null, leads: mappedPeople, developers: mappedPeople };
    },

    kickoffMeetings: async (grant: MobileGrant, query?: string, before?: number, signal?: AbortSignal) => {
      const { status, data } = await mobileRequest('documents/kickoffs', { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('unavailable');
      const rows = asList(data, ['kickoffs', 'meetings', 'items', 'data']);
      const q = (query ?? '').trim().toLowerCase();
      let items: KickoffRegisterRow[] = rows.map((row, idx) => {
        const summary = mapRecordSummary(row, 'kickoff', idx);
        return {
          ...summary,
          status: 'Meeting Scheduled',
          projectId: posInt(row.projectId) ?? 1,
          projectName: firstStr(row, ['projectName', 'poNumber'], 'Project'),
          purchaseOrder: firstStr(row, ['poNumber', 'purchaseOrder']),
          understanding: firstStr(row, ['udNumber', 'understandingReference']),
        };
      }).filter((item) => !q || [item.reference, item.projectName, item.purchaseOrder, item.understanding].join(' ').toLowerCase().includes(q));
      items.sort((a, b) => b.id - a.id);
      if (before !== undefined) items = items.filter((item) => item.id < before);
      const page = items.slice(0, 30);
      return { items: page, next: items.length > 30 ? page.at(-1)!.id : null };
    },

    kickoffOptions: async (grant: MobileGrant, target: { id: number; recordId: number }, query?: string, signal?: AbortSignal): Promise<KickoffOptions> => {
      const [udRes, roster] = await Promise.all([
        mobileRequest(`documents/understandings/${target.recordId}`, { method: 'GET', signal, token: grant.sessionToken }).catch(() => ({ status: 404, data: {} })),
        readAssignOptionsForKickoff(grant, query, signal),
      ]);
      const ud = asRecord(asRecord(udRes.data)?.document ?? asRecord(udRes.data)?.item ?? udRes.data) ?? {};
      return {
        purchaseOrder: firstStr(ud, ['poNumber', 'purchaseOrder'], `PO-${target.recordId}`),
        understanding: firstStr(ud, ['udNumber', 'reference'], `UD-${target.recordId}`),
        kickoffStatus: '',
        timeZone: 'Asia/Kolkata',
        rooms: ['Conference', 'SecureIT - 901', 'ScanPlus - 906'],
        providers: ['GMeet', 'teams', 'zoom', 'webex'],
        roster: {
          heads: { choices: roster.slice(0, 40), hasMore: roster.length > 40 },
          sales: { choices: roster.slice(0, 40), hasMore: roster.length > 40 },
          managers: { choices: roster.slice(0, 40), hasMore: roster.length > 40 },
        },
      };
    },

    scheduleKickoffJson: async (grant: MobileGrant, draft: KickoffDraft, poNumber: string, udNumber: string, signal?: AbortSignal): Promise<number> => {
      const nameList = (ids: readonly number[]) => ids.map((id) => kickoffRosterCache.get(id) ?? String(id)).join(', ');
      const body = {
        projectHead: nameList(draft.heads.slice(0, 1)) || '',
        salesManager: nameList(draft.sales.slice(0, 1)) || '',
        productionManager: nameList(draft.managers.slice(0, 1)) || '',
        date: draft.time.replace('T', ' '),
        typesMeeting: draft.mode === 'Virtual Mode' ? 'Online' : 'Offline',
        typesOfRooms: draft.mode === 'Physical Mode' ? (draft.rooms.join(', ') || 'Conference') : 'Conference',
        roomCapacity: '10',
        personInMeeting: [...draft.heads, ...draft.sales, ...draft.managers].map((id) => kickoffRosterCache.get(id) ?? String(id)).join(', '),
        poNumber,
        udNumber,
        generatedLink: draft.mode === 'Virtual Mode' ? draft.connection : '',
      };
      const { status, data } = await mobileRequest('documents/kickoffs', {
        method: 'POST',
        body,
        signal,
        token: grant.sessionToken,
      });
      if (status === 400 || status === 413) throw new AuthError('invalid-kickoff');
      if (status === 409) throw new AuthError('kickoff-conflict');
      if (status >= 400) throw new AuthError('unavailable');
      const item = asRecord(data) ?? {};
      return posInt(item.meetingId ?? item.id ?? item.srNo) ?? Math.floor(Date.now() % 1_000_000) + 1000;
    },

    projectAttachments: async (grant: MobileGrant, target: AttachmentTarget, signal?: AbortSignal): Promise<Attachment[]> => {
      if (target.scope === 'purchase-order' || target.scope === 'kickoff') return [];
      const key = `${target.scope}:${target.recordId}`;
      const cached = recordAttachmentsCache.get(key);
      if (cached) return cached;
      const path = target.scope === 'requirement'
        ? `documents/requirements/${target.recordId}`
        : `documents/understandings/${target.recordId}`;
      const { status, data } = await mobileRequest(path, { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) return [];
      const row = asRecord(asRecord(data)?.document ?? asRecord(data)?.item ?? data) ?? {};
      return extractAttachments(target.scope, target.recordId, row);
    },

    deskTickets: async (
      grant: MobileGrant,
      _lane: TicketLane,
      queue: TicketQueue,
      params: { before?: number; query?: string; previewRole?: HelpdeskRole },
      signal?: AbortSignal,
    ) => {
      const { status, data } = await mobileRequest('tickets', {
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

    deskTicket: async (grant: MobileGrant, target: TicketTarget, _previewRole?: HelpdeskRole, signal?: AbortSignal): Promise<TicketDetail> => {
      let ticketId = 'id' in target ? target.id : 0;
      if (!ticketId && 'reference' in target) {
        const listRes = await mobileRequest('tickets', { method: 'GET', signal, token: grant.sessionToken });
        const rows = asList(listRes.data, ['tickets', 'items', 'data']);
        const match = rows.find((row) => firstStr(row, ['reference', 'ticketNo']).toLowerCase() === target.reference.toLowerCase());
        ticketId = posInt(match?.id ?? match?.ticketId ?? match?.tId) ?? 0;
      }
      if (!ticketId) throw new AuthError('not-found');
      const [detailRes, slaRes, assigneesRes] = await Promise.all([
        mobileRequest(`tickets/${ticketId}`, { method: 'GET', signal, token: grant.sessionToken }),
        mobileRequest(`tickets/${ticketId}/sla`, { method: 'GET', signal, token: grant.sessionToken }).catch(() => ({ status: 404, data: null })),
        mobileRequest('tickets/assignees', { method: 'GET', signal, token: grant.sessionToken }).catch(() => ({ status: 404, data: null })),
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

      const rawEngineers = asList(assigneesRes.data, ['engineers', 'assignees', 'users', 'items', 'data']);
      const engineers: DeskChoice[] = rawEngineers.map((eng, idx) => {
        const id = firstStr(eng, ['username', 'id', 'code'], String(idx + 1));
        const label = firstStr(eng, ['fullname', 'name', 'label', 'username'], id);
        return { id, label };
      });
      const actions: DeskAction[] = [];
      if (base.state !== 'closed') {
        actions.push({ action: 'reply', note: 'required', file: false, people: [], incidents: [] });
        if (engineers.length) {
          actions.push({ action: base.assignedTo ? 'reassign' : 'assign', note: 'optional', file: false, people: engineers, incidents: [] });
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

    deskEvents: async (
      grant: MobileGrant,
      _kind: TicketKind,
      id: number,
      feed: 'conversation' | 'history',
      before?: number,
      _previewRole?: HelpdeskRole,
      signal?: AbortSignal,
    ) => {
      let events = ticketEventsCache.get(id);
      if (!events) {
        await mobileRequest(`tickets/${id}`, { method: 'GET', signal, token: grant.sessionToken }).then(({ data }) => {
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

    deskCreate: async (grant: MobileGrant, draft: TicketCreate, _previewRole?: HelpdeskRole, signal?: AbortSignal): Promise<TicketDetail> => {
      const meRes = await mobileRequest('auth/me', { method: 'GET', signal, token: grant.sessionToken }).catch(() => ({ status: 200, data: {} }));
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
      const { status, data } = await mobileRequest('tickets', { method: 'POST', body: payload, signal, token: grant.sessionToken });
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

    deskWrite: async (grant: MobileGrant, draft: TicketWrite, _previewRole?: HelpdeskRole, signal?: AbortSignal): Promise<TicketDetail> => {
      const cached = ticketContextCache.get(draft.id) ?? { priority: 'Medium', severity: 'Medium', status: 'In Progress' };
      let path = `tickets/${draft.id}/comment`;
      let body: Record<string, unknown> = { message: draft.note ?? '', status: cached.status };
      if (draft.action === 'assign' || draft.action === 'reassign') {
        path = `tickets/${draft.id}/assign`;
        body = {
          assignType: 'Engineer',
          assignedTo: draft.candidateId ?? '',
          group: '',
          priority: cached.priority,
          severity: cached.severity,
          note: draft.note ?? '',
        };
      } else if (draft.action === 'resolve' || draft.action === 'resolve-problem' || draft.action === 'hold' || draft.action === 'resume') {
        path = `tickets/${draft.id}/resolve`;
        body = {
          status: draft.action === 'hold' ? 'On Hold' : draft.action === 'resume' ? 'In Progress' : 'Resolved',
          solution: draft.note ?? '',
        };
      } else if (draft.action === 'close' || draft.action === 'confirm-close') {
        path = `tickets/${draft.id}/close`;
        body = { reason: draft.note ?? 'Confirmed issue is resolved' };
      }
      const { status } = await mobileRequest(path, { method: 'POST', body, signal, token: grant.sessionToken });
      if (status === 404) throw new AuthError('not-found');
      if (status === 400) throw new AuthError('invalid-ticket');
      if (status === 409) throw new AuthError('ticket-conflict');
      if (status >= 400) throw new AuthError('unavailable');

      const detailRes = await mobileRequest(`tickets/${draft.id}`, { method: 'GET', signal, token: grant.sessionToken });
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
