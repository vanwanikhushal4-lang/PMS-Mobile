/** Remote REST API endpoints (under /api/mobile/ unless rooted at /health). */
export const ENDPOINTS = {
  health: 'health',

  auth: {
    login: 'auth/login',
    verifyOtp: 'auth/verify-otp',
    me: 'auth/me',
    profile: 'auth/profile',
    logout: 'auth/logout',
    changePassword: 'auth/change-password',
    forgotPasswordRequest: 'auth/forgot-password/request',
    forgotPasswordReset: 'auth/forgot-password/reset',
  },

  dashboard: 'dashboard',
  admin: {
    users: 'admin/users',
  },
  users: {
    root: 'users',
  },
  pmsReports: {
    today: 'pms/reports/today',
    dateRange: 'pms/reports/date-range',
    taskChart: 'pms/reports/task-chart',
  },
  notifications: 'notifications',
  devices: 'devices',
  directReports: 'users/me/direct-reports',
  myTeam: 'users/me/team',

  masters: {
    pmsOptions: 'masters/pms-options',
    helpdeskOptions: 'masters/helpdesk-options',
  },

  projects: {
    root: 'projects',
    detail: (id: number) => `projects/${id}`,
    tasks: (id: number) => `projects/${id}/tasks`,
    team: (id: number) => `projects/${id}/team`,
    staffingOptions: 'projects/staffing-options',
    staffing: (id: number) => `projects/${id}/staffing`,
  },

  tasks: {
    root: 'tasks',
    assignedByMe: 'tasks/assigned-by-me',
    assignedToMe: 'tasks/assigned-to-me',
    completed: 'tasks/completed',
    assignOptions: 'tasks/assign-options',
    dateRequests: 'tasks/date-requests',
    detail: (id: number) => `tasks/${id}`,
    progress: (id: number) => `tasks/${id}/progress`,
    submitCompletion: (id: number) => `tasks/${id}/completion/submit`,
    decideCompletion: (id: number) => `tasks/${id}/completion/decision`,
    completionReviews: 'tasks/completion-reviews',
    teamActivity: 'tasks/team-activity',
    reassign: (id: number) => `tasks/${id}/reassign`,
    dateRequest: (id: number) => `tasks/${id}/date-request`,
    dateApprove: (id: number) => `tasks/${id}/date-approve`,
    dateHistory: (id: number) => `tasks/${id}/date-history`,
  },

  documents: {
    requirements: 'documents/requirements',
    requirementDetail: (id: number) => `documents/requirements/${id}`,
    requirementReview: (id: number) => `documents/requirements/${id}/review`,
    requirementFiles: (id: number) => `documents/requirements/${id}/files`,
    requirementFileSlot: (id: number, slot: string) => `documents/requirements/${id}/files/${slot}`,
    understandings: 'documents/understandings',
    understandingDetail: (id: number) => `documents/understandings/${id}`,
    understandingReview: (id: number) => `documents/understandings/${id}/review`,
    understandingFiles: (id: number) => `documents/understandings/${id}/files`,
    understandingFileSlot: (id: number, slot: string) => `documents/understandings/${id}/files/${slot}`,
    kickoffs: 'documents/kickoffs',
    peopleOptions: 'documents/people-options',
    kickoffPeopleOptions: 'documents/kickoffs/people-options',
  },

  tickets: {
    root: 'tickets',
    assignees: 'tickets/assignees',
    detail: (id: number) => `tickets/${id}`,
    sla: (id: number) => `tickets/${id}/sla`,
    comment: (id: number) => `tickets/${id}/comment`,
    assign: (id: number) => `tickets/${id}/assign`,
    resolve: (id: number) => `tickets/${id}/resolve`,
    close: (id: number) => `tickets/${id}/close`,
  },
} as const;
