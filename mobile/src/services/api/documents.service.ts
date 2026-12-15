import { ENDPOINTS } from '../../config/endpoints.ts';
import type { Grant } from '../../domain/auth/auth.contract.ts';
import { asList, asRecord, firstStr, isCatalogCursor, posInt, toIsoDay } from '../../domain/common/parsers.ts';
import { AuthError } from '../../domain/errors.ts';
import type { Attachment, AttachmentKind, AttachmentTarget } from '../../domain/projects/attachments-contract.ts';
import type { DocumentDraft, DocumentOptions } from '../../domain/projects/document-authoring.ts';
import type { KickoffDraft, KickoffOptions } from '../../domain/projects/kickoff-contract.ts';
import type {
  DocumentQueueMode, DocumentReviewDecision, DocumentReviewItem, DocumentReviewScope,
  KickoffRegisterRow, Project, ProjectRecord, ProjectRecordDetail, ProjectRecordScope, ProjectRecordTarget,
} from '../../domain/projects/projects-contract.ts';
import type { HttpClient } from './axios-client.ts';
import { readOptionPayload } from './option-reader.ts';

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

type DocumentProjectDeps = {
  ensureProject?: (grant: Grant, id: number, signal?: AbortSignal) => Promise<Project>;
};

function toDashDay(value: string): string {
  const iso = toIsoDay(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : value.trim();
}

export function createDocumentsService(http: HttpClient, deps: DocumentProjectDeps = {}) {
  const kickoffRosterCache = new Map<number, string>();
  const kickoffRosterIds = new Map<string, number>();
  let rosterSession: string | undefined;
  let nextRosterId = 1_000_000_000;

  function mapRecordSummary(row: Record<string, unknown>, scope: ProjectRecordScope, idx = 0): ProjectRecord {
    const id = posInt(row.id ?? row.reqDocId ?? row.udDocId ?? row.srNo ?? row.meetingId) ?? (idx + 1);
    const prefix = scope === 'requirement' ? 'RD' : scope === 'understanding' ? 'UD' : 'KO';
    const refKeys = scope === 'requirement'
      ? ['reference', 'rdId', 'rdNumber', 'docNumber']
      : scope === 'understanding'
        ? ['reference', 'udId', 'udNumber', 'docNumber']
        : ['reference', 'meetingNo', 'docNumber'];
    return {
      id,
      reference: firstStr(row, refKeys, `${prefix}-${id}`),
      date: firstStr(row, ['date', 'createdAt', 'submittedDate', 'meetingDate']),
      status: firstStr(row, ['status', 'rdStatus', 'udStatus'], scope === 'kickoff' ? 'Meeting Scheduled' : 'Pending'),
      format: firstStr(row, ['format', 'typesMeeting', 'meetingType']),
    };
  }

  function extractAttachments(scope: DocumentReviewScope, row: Record<string, unknown>): Attachment[] {
    const mappings = slotMap[scope];
    const nestedFiles = asRecord(row.files);
    const items: Attachment[] = [];
    for (const [kind, slot] of Object.entries(mappings) as [AttachmentKind, string][]) {
      const name = (nestedFiles ? firstStr(nestedFiles, [slot, kind]) : '') || firstStr(row, [slot, kind]);
      if (name) items.push({ kind, name, mimeType: inferMimeType(name) });
    }
    return items;
  }

  function mapRecordDetail(scope: ProjectRecordScope, _projectId: number, recordId: number, row: Record<string, unknown>): ProjectRecordDetail {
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
      suite: ['suite', 'productSuit', 'productSuite'],
      tool: ['tool', 'productTool', 'securityTool'],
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
      requirementReference: ['requirementReference', 'rdId', 'rdNumber'],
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

  async function readDocumentEmployeeOptions(grant: Grant, query?: string, signal?: AbortSignal,
    kickoff?: { isMd: boolean }) {
    const data = await readOptionPayload(http, kickoff ? ENDPOINTS.documents.kickoffPeopleOptions : ENDPOINTS.tasks.assignOptions, {
      query: { q: query || undefined }, signal, token: grant.sessionToken,
    });
    const body = asRecord(data);
    if (kickoff && !(body?.scope === 'team' || body?.scope === 'managed' || (body?.scope === 'company' && kickoff.isMd))) {
      throw new AuthError('bad-response');
    }
    const rows = kickoff ? body?.items : body?.assignees ?? body?.users ?? body?.items ?? body?.options ?? body?.data ?? data;
    if (!Array.isArray(rows)) throw new AuthError('bad-response');
    if (signal?.aborted) return [];
    if (rosterSession !== grant.sessionToken) {
      rosterSession = grant.sessionToken;
      kickoffRosterCache.clear();
      kickoffRosterIds.clear();
      nextRosterId = 1_000_000_000;
    }
    const choices = new Map<number, { id: number; name: string }>();
    for (const entry of rows) {
      const row = asRecord(entry);
      const name = typeof entry === 'string' ? entry.trim() : firstStr(row ?? {}, ['name', 'fullname', 'fullName', 'label', 'username']);
      const numericId = posInt(row?.id);
      if (kickoff) {
        if (!name || numericId === null || choices.has(numericId)) throw new AuthError('bad-response');
        kickoffRosterCache.set(numericId, name);
        choices.set(numericId, { id: numericId, name });
        continue;
      }
      if (!name) continue;
      const key = firstStr(row ?? {}, ['id', 'employeeId', 'username', 'key'], name);
      let id = kickoffRosterIds.get(key);
      if (id === undefined) {
        while (kickoffRosterCache.has(nextRosterId)) nextRosterId++;
        id = numericId !== null && !kickoffRosterCache.has(numericId) ? numericId : nextRosterId++;
        kickoffRosterIds.set(key, id);
      }
      kickoffRosterCache.set(id, name);
      choices.set(id, { id, name });
    }
    return [...choices.values()];
  }

  async function documentPeople(grant: Grant, target: { projectId: number; purpose: DocumentReviewScope; recordId?: number },
    query: { q?: string; after?: string }, signal?: AbortSignal) {
    const data = await readOptionPayload(http, ENDPOINTS.documents.peopleOptions, {
      query: { ...target, ...query }, signal, token: grant.sessionToken,
    });
    const body = asRecord(data);
    if (body?.scope !== 'project' || posInt(body.projectId) !== target.projectId || body.purpose !== target.purpose
      || (target.recordId === undefined ? body.recordId != null : posInt(body.recordId) !== target.recordId)
      || !Array.isArray(body.items) || body.items.length > 30) throw new AuthError('bad-response');
    const next = body.nextCursor;
    if (next === undefined || !isCatalogCursor(next, next !== null, query.after) || (next !== null && body.items.length === 0)) {
      throw new AuthError('bad-response');
    }
    const seen = new Set<number>();
    const items = body.items.map((item) => {
      const row = asRecord(item);
      const id = posInt(row?.id);
      const name = typeof row?.name === 'string' ? row.name.trim() : '';
      if (!id || !name || seen.has(id)) throw new AuthError('bad-response');
      seen.add(id);
      const label = [name, row?.role, row?.department].filter((value) => typeof value === 'string' && value.trim()).join(' · ');
      return { id, label };
    });
    return { items, next };
  }

  return {
    documentPeople,
    async documentReviewQueue(
      grant: Grant,
      scope: DocumentReviewScope,
      before?: number,
      signal?: AbortSignal,
      mode: DocumentQueueMode = 'pending',
    ) {
      const path = scope === 'requirement' ? ENDPOINTS.documents.requirements : ENDPOINTS.documents.understandings;
      const statusFilter = mode === 'pending'
        ? (scope === 'requirement' ? 'RD Pending For Approval' : 'UD Pending For Approval')
        : undefined;
      const { status, data } = await http.request(path, {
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

    async projectRecords(grant: Grant, projectId: number, signal?: AbortSignal) {
      const [rdRes, udRes, koRes] = await Promise.all([
        http.request(ENDPOINTS.documents.requirements, { method: 'GET', signal, token: grant.sessionToken }).catch(() => ({ status: 200, headers: {}, data: [] })),
        http.request(ENDPOINTS.documents.understandings, { method: 'GET', signal, token: grant.sessionToken }).catch(() => ({ status: 200, headers: {}, data: [] })),
        http.request(ENDPOINTS.documents.kickoffs, { method: 'GET', signal, token: grant.sessionToken }).catch(() => ({ status: 200, headers: {}, data: [] })),
      ]);
      const matchProject = (rows: Record<string, unknown>[]) => rows.filter((row) => {
        const rowProj = posInt(row.projectId);
        return rowProj === null || rowProj === projectId;
      });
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

    async projectRecordDetail(grant: Grant, target: ProjectRecordTarget, signal?: AbortSignal): Promise<ProjectRecordDetail> {
      if (target.scope === 'kickoff') {
        const { status, data } = await http.request(ENDPOINTS.documents.kickoffs, { method: 'GET', signal, token: grant.sessionToken });
        if (status >= 400) throw new AuthError('unavailable');
        const rows = asList(data, ['kickoffs', 'meetings', 'items', 'data']);
        const row = rows.find((entry) => posInt(entry.id ?? entry.meetingId ?? entry.srNo) === target.recordId);
        if (!row) throw new AuthError('not-found');
        return mapRecordDetail('kickoff', target.id, target.recordId, row);
      }
      const path = target.scope === 'requirement'
        ? ENDPOINTS.documents.requirementDetail(target.recordId)
        : ENDPOINTS.documents.understandingDetail(target.recordId);
      const { status, data } = await http.request(path, { method: 'GET', signal, token: grant.sessionToken });
      if (status === 404) throw new AuthError('not-found');
      if (status >= 400) throw new AuthError('unavailable');
      const row = asRecord(asRecord(data)?.document ?? asRecord(data)?.item ?? data);
      if (!row) throw new AuthError('bad-response');
      return mapRecordDetail(target.scope, target.id, target.recordId, row);
    },

    async reviewProjectRecord(
      grant: Grant,
      target: ProjectRecordTarget,
      decision: DocumentReviewDecision,
      signal?: AbortSignal,
    ): Promise<ProjectRecordDetail> {
      if (target.scope === 'kickoff') throw new AuthError('forbidden');
      const detailPath = target.scope === 'requirement'
        ? ENDPOINTS.documents.requirementDetail(target.recordId)
        : ENDPOINTS.documents.understandingDetail(target.recordId);
      const reviewPath = target.scope === 'requirement'
        ? ENDPOINTS.documents.requirementReview(target.recordId)
        : ENDPOINTS.documents.understandingReview(target.recordId);
      const body = {
        decision: decision.decision,
        reason: decision.decision === 'reject' ? decision.reason : '',
      };
      const { status } = await http.request(reviewPath, {
        method: 'POST',
        body,
        signal,
        token: grant.sessionToken,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status === 409) throw new AuthError('project-review-conflict');
      if (status >= 400) throw new AuthError('unavailable');
      const detailRes = await http.request(detailPath, { method: 'GET', signal, token: grant.sessionToken });
      const row = asRecord(asRecord(detailRes.data)?.document ?? asRecord(detailRes.data)?.item ?? detailRes.data) ?? {};
      return mapRecordDetail(target.scope, target.id, target.recordId, row);
    },

    async documentOptions(
      grant: Grant,
      projectId: number,
      scope: DocumentReviewScope,
      options: { recordId?: number; query?: string; before?: number; teamChoices?: boolean },
      signal?: AbortSignal,
    ): Promise<DocumentOptions> {
      const people = options.teamChoices
        ? await documentPeople(grant, { projectId, purpose: scope, recordId: options.recordId }, {}, signal)
        : null;
      const mappedPeople = people?.items ?? (await readDocumentEmployeeOptions(grant, options.query, signal))
        .map(({ id, name }) => ({ id, label: name }));
      const scopedPeople = people ? { peopleNext: people.next } : {};
      if (scope === 'requirement') {
        const project = deps.ensureProject
          ? await deps.ensureProject(grant, projectId, signal).catch(() => null)
          : null;
        const poNumber = project?.reference && /^PO-/i.test(project.reference) ? project.reference : `PO-${projectId}`;
        return {
          links: [{
            id: projectId,
            reference: poNumber,
            orderId: projectId,
            purchaseOrder: poNumber,
            suite: project?.suite || 'Default',
            tool: project?.tool || 'Default',
            productManager: '',
            function: project?.function || 'Implementation',
          }],
          next: null,
          leads: mappedPeople,
          developers: mappedPeople,
          ...scopedPeople,
        };
      }
      const data = await readOptionPayload(http, ENDPOINTS.documents.requirements, { signal, token: grant.sessionToken });
      const rows = asList(data, ['documents', 'requirements', 'items', 'data']);
      const q = (options.query ?? '').trim().toLowerCase();
      const mappedLinks = rows.map((row, idx) => {
        const id = posInt(row.id ?? row.reqDocId ?? row.srNo) ?? (idx + 1);
        return {
          id,
          reference: firstStr(row, ['reference', 'rdId', 'rdNumber'], `RD-${id}`),
          orderId: posInt(row.orderId) ?? id,
          purchaseOrder: firstStr(row, ['poNumber', 'purchaseOrder'], `PO-${id}`),
          suite: firstStr(row, ['productSuit', 'productSuite', 'suite']),
          tool: firstStr(row, ['productTool', 'securityTool', 'tool']),
          productManager: firstStr(row, ['productManager']),
          function: firstStr(row, ['functionName', 'function']),
        };
      });
      const links = (q
        ? mappedLinks.filter((item) => [item.reference, item.purchaseOrder, item.suite, item.tool].join(' ').toLowerCase().includes(q))
        : mappedLinks).slice(0, 30);
      return { links, next: null, leads: mappedPeople, developers: mappedPeople, ...scopedPeople };
    },

    async createProjectDocument(grant: Grant, draft: DocumentDraft, signal?: AbortSignal): Promise<number> {
      const poNumber = draft.meta?.purchaseOrder?.trim() || `PO-${draft.orderId || draft.id}`;
      const suite = draft.meta?.suite?.trim() || 'Default';
      const tool = draft.meta?.tool?.trim() || 'Default';
      const functionName = draft.meta?.functionName?.trim() || 'Implementation';
      const productManager = draft.meta?.productManager?.trim();
      const isReq = draft.scope === 'requirement';
      const path = isReq ? ENDPOINTS.documents.requirements : ENDPOINTS.documents.understandings;
      const body: Record<string, string | number | string[]> = isReq ? {
        poNumber,
        productSuit: suite,
        securityTool: tool,
        functionName,
        note: (draft.fields.requirementNote ?? '').trim(),
      } : {
        poNumber,
        productSuite: suite,
        securityTool: tool,
        rdId: draft.meta?.requirementReference?.trim() || (draft.requirementId ? `RD-${draft.requirementId}` : 'NA'),
        functionName,
        teamLeader: draft.meta?.teamLeader?.trim() || 'NA',
        developers: draft.meta?.developers?.trim() || 'NA',
        udNote: (draft.fields.understandingNote ?? '').trim(),
        projectDesc: (draft.fields.projectDescription ?? '').trim(),
        projectObj: (draft.fields.objectives ?? '').trim(),
        projectScope: (draft.fields.projectScope ?? '').trim(),
        functionalRequirement: (draft.fields.functional ?? '').trim(),
        nonFunctionalRequirement: (draft.fields.nonfunctional ?? '').trim(),
        technicalRequirement: (draft.fields.technical ?? '').trim(),
        projectStartDate: toDashDay(draft.fields.start ?? ''),
        projectEndDate: toDashDay(draft.fields.end ?? ''),
      };
      if (draft.scopedPeople) {
        body.projectId = draft.id;
        if (!isReq) {
          delete body.teamLeader;
          delete body.developers;
          if (draft.leadId !== null) body.teamLeadId = String(draft.leadId);
          if (draft.developerIds.length) body.developerIds = draft.developerIds.map(String);
        }
      } else if (productManager) body.productManager = productManager;

      const { status, data } = await http.request(path, {
        method: 'POST',
        body,
        signal,
        token: grant.sessionToken,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status === 400 || status === 413) throw new AuthError('invalid-document');
      if (status === 409) throw new AuthError('document-conflict');
      if (status >= 400) throw new AuthError('unavailable');
      const root = asRecord(data);
      const row = asRecord(root?.data ?? root?.document ?? root?.item ?? data) ?? {};
      const createdId = posInt(row.id ?? row.reqDocId ?? row.udDocId ?? row.srNo);
      if (!createdId) throw new AuthError('bad-response');
      if (draft.scopedPeople) {
        if (posInt(row.projectId) !== draft.id) throw new AuthError('bad-response');
        if (!isReq && draft.leadId !== null && posInt(row.teamLeadId) !== draft.leadId) throw new AuthError('bad-response');
        if (!isReq && draft.developerIds.length) {
          const saved = Array.isArray(row.developerIds) ? new Set(row.developerIds.map(posInt)) : null;
          if (saved?.size !== draft.developerIds.length || draft.developerIds.some((id) => !saved.has(id))) {
            throw new AuthError('bad-response');
          }
        }
      }
      return createdId;
    },

    async kickoffMeetings(grant: Grant, query?: string, before?: number, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.documents.kickoffs, { method: 'GET', signal, token: grant.sessionToken });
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

    async kickoffOptions(grant: Grant, target: { id: number; recordId: number; teamChoices?: boolean; isMd?: boolean }, query?: string, signal?: AbortSignal): Promise<KickoffOptions> {
      const [udRes, roster] = await Promise.all([
        http.request(ENDPOINTS.documents.understandingDetail(target.recordId), { method: 'GET', signal, token: grant.sessionToken })
          .catch(() => ({ status: 404, headers: {}, data: {} })),
        readDocumentEmployeeOptions(grant, query, signal,
          target.teamChoices ? { isMd: target.isMd === true } : undefined),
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

    async scheduleKickoffJson(grant: Grant, draft: KickoffDraft, poNumber: string, udNumber: string, signal?: AbortSignal,
      useEmployeeIds = false): Promise<number> {
      const participantList = (ids: readonly number[]) => ids.map((id) =>
        useEmployeeIds ? String(id) : kickoffRosterCache.get(id) ?? String(id)).join(', ');
      const body = {
        projectHead: participantList(draft.heads.slice(0, 1)),
        salesManager: participantList(draft.sales.slice(0, 1)),
        productionManager: participantList(draft.managers.slice(0, 1)),
        date: draft.time.replace('T', ' '),
        typesMeeting: draft.mode === 'Virtual Mode' ? 'Online' : 'Offline',
        typesOfRooms: draft.mode === 'Physical Mode' ? (draft.rooms.join(', ') || 'Conference') : 'Conference',
        roomCapacity: '10',
        personInMeeting: participantList([...draft.heads, ...draft.sales, ...draft.managers]),
        poNumber,
        udNumber,
        generatedLink: draft.mode === 'Virtual Mode' ? draft.connection : '',
      };
      const { status, data } = await http.request(ENDPOINTS.documents.kickoffs, {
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

    async projectAttachments(grant: Grant, target: AttachmentTarget, signal?: AbortSignal): Promise<Attachment[]> {
      if (target.scope === 'purchase-order' || target.scope === 'kickoff') return [];
      const path = target.scope === 'requirement'
        ? ENDPOINTS.documents.requirementDetail(target.recordId)
        : ENDPOINTS.documents.understandingDetail(target.recordId);
      const { status, data } = await http.request(path, { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) return [];
      const row = asRecord(asRecord(data)?.document ?? asRecord(data)?.item ?? data) ?? {};
      return extractAttachments(target.scope, row);
    },
  };
}
