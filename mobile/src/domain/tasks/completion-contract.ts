import { asRecord, firstStr } from '../common/parsers.ts';

const stages = {
  OPEN: 'Open',
  LEAD_REVIEW: 'Awaiting Team Lead approval',
  MANAGER_REVIEW: 'Awaiting Reporting Manager approval',
  COMPLETED: 'Completed',
  CHANGES_REQUESTED: 'Changes requested',
} as const;

type CompletionStage = keyof typeof stages;
export type CompletionDecision = 'approve' | 'return';
export type CompletionEvent = { by: string; at: string; note: string };
export type TaskCompletion = {
  stage: CompletionStage;
  revision: string;
  managerRequired: boolean;
  canSubmit: boolean;
  canReview: boolean;
  submitted: CompletionEvent | null;
  leadApproval: CompletionEvent | null;
  managerApproval: CompletionEvent | null;
  returned: CompletionEvent | null;
};

function completionEvent(value: unknown): CompletionEvent | null {
  const event = asRecord(value);
  if (!event) return null;
  const by = firstStr(event, ['by']);
  const at = firstStr(event, ['at']);
  return by && at && Number.isFinite(Date.parse(at)) ? { by, at, note: firstStr(event, ['note']) } : null;
}

export function completionLabel(completion: TaskCompletion) {
  return stages[completion.stage];
}

export function readTaskCompletion(value: unknown): TaskCompletion | null {
  const row = asRecord(value);
  if (!row || typeof row.stage !== 'string' || !Object.hasOwn(stages, row.stage)
    || typeof row.managerRequired !== 'boolean') return null;
  const revision = firstStr(row, ['revision']);
  if (!revision) return null;
  const stage = row.stage as CompletionStage;
  const submitted = completionEvent(row.submitted);
  const leadApproval = completionEvent(row.leadApproval);
  const managerApproval = completionEvent(row.managerApproval);
  const returned = completionEvent(row.returned);
  if (stage === 'MANAGER_REVIEW' && !row.managerRequired) return null;
  if ((stage === 'LEAD_REVIEW' || stage === 'MANAGER_REVIEW' || stage === 'COMPLETED') && !submitted) return null;
  if ((stage === 'MANAGER_REVIEW' || stage === 'COMPLETED') && !leadApproval) return null;
  if (stage === 'COMPLETED' && row.managerRequired && !managerApproval) return null;
  if (stage === 'CHANGES_REQUESTED' && !returned) return null;
  return {
    stage,
    revision,
    managerRequired: row.managerRequired,
    canSubmit: row.canSubmit === true && (stage === 'OPEN' || stage === 'CHANGES_REQUESTED'),
    canReview: row.canReview === true && (stage === 'LEAD_REVIEW' || stage === 'MANAGER_REVIEW'),
    submitted,
    leadApproval,
    managerApproval,
    returned,
  };
}
