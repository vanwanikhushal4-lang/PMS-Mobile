import type { AssignedTask } from '../../../domain/tasks/tasks-contract';
import { taskDueLabel } from '../../../domain/projects/project-schedule';
import { DetailRecord } from '../../reusable/Primitives';

export function TaskRecordDetails({ task, datesInPanel = false, showStatus = false }: {
  task: AssignedTask;
  datesInPanel?: boolean;
  showStatus?: boolean;
}) {
  const rows = [
    ['SCM reference', task.reference],
    ['Status', showStatus ? task.status : ''],
    ['Project', task.project?.name ?? ''],
    ['Customer', task.customer],
    ['Product suite', task.suite],
    ['Product tool', task.tool],
    ['Function', task.function],
    ['Responsibility', task.responsibility],
    ['Assignee', task.developer],
    ['Assigned by', task.assigner],
    ['Team lead', task.lead],
    ['Manager', task.manager ?? ''],
    ['Assignment date', task.assignedAt],
    ['Start date', datesInPanel ? '' : task.start],
    ['Due date', datesInPanel ? '' : taskDueLabel(task)],
    ['Date approval', datesInPanel ? '' : task.dateApproval],
    ['Priority', task.priority],
    ['Weight (%)', task.weight],
    ['Remark', task.remark ?? ''],
  ] as const;

  return <DetailRecord rows={rows.filter(([, value]) => value)} selectable />;
}
