export const assignedToMe = 'tasks.assigned-to-me';
export const assignedByMe = 'tasks.assigned-by-me';

const queues = ['To me', 'By me', 'Completed', 'Dates', 'Team'] as const;
export type WorkQueue = typeof queues[number];

export function workQueues(capabilities: readonly string[], showTeam: boolean): WorkQueue[] {
  if (capabilities.includes(assignedByMe)) return showTeam ? [...queues] : queues.slice(0, -1);
  const result: WorkQueue[] = capabilities.includes(assignedToMe) ? ['To me', 'Completed'] : [];
  if (showTeam) result.push('Team');
  return result;
}
