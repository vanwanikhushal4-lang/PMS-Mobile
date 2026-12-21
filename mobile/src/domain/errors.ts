export class AuthError extends Error {
  readonly code: 'transport' | 'bad-response' | 'expired' | 'unavailable' | 'forbidden' | 'not-found' | 'progress-already-logged' | 'task-closed'
    | 'project-staffing-conflict'
    | 'date-range' | 'date-reason-length' | 'date-change-conflict' | 'date-no-reviewer'
    | 'invalid-task-draft' | 'task-weight-limit' | 'task-assignment-conflict' | 'candidate-unavailable' | 'task-completion-conflict'
    | 'invalid-project-draft' | 'project-context-unavailable' | 'project-function-unavailable' | 'project-request-conflict' | 'project-duplicate'
    | 'project-review-conflict' | 'invalid-kickoff' | 'invalid-kickoff-file' | 'kickoff-conflict' | 'kickoff-participants-unavailable'
    | 'invalid-contact' | 'contact-conflict' | 'invalid-code' | 'challenge-expired' | 'rate-limited' | 'activation-conflict'
    | 'task-activity-conflict' | 'invalid-work-log' | 'invalid-document' | 'document-conflict' | 'specialist-conflict' | 'invalid-specialist'
    | 'invalid-sales' | 'sales-conflict' | 'sales-duplicate' | 'sales-price-expired'
    | 'invalid-order' | 'order-conflict' | 'order-duplicate' | 'invalid-ticket' | 'ticket-conflict'
    | 'invalid-service' | 'service-conflict' | 'invalid-admin' | 'admin-conflict' | 'admin-in-use' | 'invalid-report' | 'report-stale'
    | 'invalid-user' | 'user-conflict';
  readonly taskId?: number;
  constructor(code: AuthError['code'], taskId?: number) {
    super(code);
    this.name = 'AuthError';
    this.code = code;
    this.taskId = taskId;
  }
}

export { AuthError as ApiError };
