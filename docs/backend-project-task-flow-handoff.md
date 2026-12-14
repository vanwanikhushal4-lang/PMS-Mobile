# PMS backend handoff for projects, tasks, and reporting lines

This document records the earlier audit and proposed API. Use the [current project team and overdue escalation handoff](backend-project-team-visibility-handoff.md) for implementation and staging acceptance. It defines the MD-only company roster and routes overdue alerts to the Team Lead on day 1, Project Manager on day 2, and MD on day 3.

## Original proposal for the backend team

> In the Velox Spring Boot backend, please connect each project task to its exact project and each assignment to a stable employee account. A Project Manager should be able to create a project, assign a task from it, and see progress for that project. The assignee should see the task in My work with the project name. Managers also need a Team roster and direct-report count from the employee directory, including people who have zero tasks. After a missed deadline, notify the assignee in the app and by email, then escalate to the Team Lead on day 1, the Reporting Manager on day 2, and Admin on day 3.
>
> For completion, the Developer submits the task and its Team Lead must approve it. If the task reached Admin escalation, require the Developer’s Reporting Manager to approve after the Team Lead. Only the final required approval closes the task and updates project progress. Managers need a daily work view for their direct reports with progress notes, submission times, and who approved each task.
>
> Please deliver project and task linkage first, the reporting roster next, then scheduled notifications. Extend the existing mobile APIs and keep the legacy web workflows working during migration. Share the deployed staging commit, HTTPS base URL, updated API examples, migration reconciliation, and acceptance test results. Share staging account access privately.

## What the audit found

The mobile client from the local `Khushal-V1` checkout based on `db3267e` was tested against Velox backend commit `60ae956` using Spring Boot and an isolated H2 database. The test used synthetic records. Staging MySQL and real email and push delivery still need verification.

| Area | Observed behavior |
| --- | --- |
| Project identity | Two projects with the same customer, product suite, and tool had distinct stored IDs. The manager’s project list grouped them into one row. A single task changed the completion counts on both project records. [Project queries](https://github.com/Veloxsolutions/PMS_mobile_app/blob/60ae956536d270459fb6ca2de3b6965ff7c95203/src/main/java/com/velox/itsm/api/MobilePmsService.java#L143) · [Project detail](https://github.com/Veloxsolutions/PMS_mobile_app/blob/60ae956536d270459fb6ca2de3b6965ff7c95203/src/main/java/com/velox/itsm/api/MobilePmsService.java#L565) |
| Assignment | The Developer received the task in To me. The task payload omitted its project ID and the mobile app generated a project row. The app also returned a generated task ID on create and received the stored ID in the inbox. The assigner was recorded as Team Lead and the employee’s reporting manager was absent. [Assignment write](https://github.com/Veloxsolutions/PMS_mobile_app/blob/60ae956536d270459fb6ca2de3b6965ff7c95203/src/main/java/com/velox/itsm/api/MobilePmsService.java#L328) · [Task client](../mobile/src/services/api/tasks.service.ts#L247) |
| Project creation | The audited Developer session advertised `projects.create`. Enforce the agreed create and assign grants on the backend and align the capabilities returned to mobile. [Create service](https://github.com/Veloxsolutions/PMS_mobile_app/blob/60ae956536d270459fb6ca2de3b6965ff7c95203/src/main/java/com/velox/itsm/api/MobilePmsService.java#L231) |
| Direct reports | The Team task queue showed zero rows, then one after assignment. The manager had three direct reports throughout. Mobile currently calls the assigned-by-me route for Team. The legacy employee model has a `REPORTING_TO_MANAGER` field. [Team client](../mobile/src/services/api/tasks.service.ts#L157) · [Employee model](https://github.com/Veloxsolutions/PMS_mobile_app/blob/60ae956536d270459fb6ca2de3b6965ff7c95203/src/main/java/com/velox/itsm/model/loginmaster.java#L74) |
| Deadline and notifications | Pending and rejected date revisions removed the still-open task from To me. The overdue fixture produced a generic `TASK` feed item. Scheduled escalations, email delivery, and device push still need staging verification. [Inbox filter](https://github.com/Veloxsolutions/PMS_mobile_app/blob/60ae956536d270459fb6ca2de3b6965ff7c95203/src/main/java/com/velox/itsm/api/MobilePmsService.java#L52) · [Notification feed](https://github.com/Veloxsolutions/PMS_mobile_app/blob/60ae956536d270459fb6ca2de3b6965ff7c95203/src/main/java/com/velox/itsm/api/MobileDashboardService.java#L168) |

## 1. Project creation, assignment, and progress

- **Project identity.** A project has a stable `id`, a display name, a company scope, and explicit project management and Team Lead assignments. Customer, suite, and tool remain available for catalog selection and filtering. Use the stored project ID for all project joins, access checks, and counts.
- **Task identity.** A project task stores the project ID, assignee employee ID, and assigning employee ID. Return the same stored numeric task `id` on create, list, and detail. Return its human-readable task number separately as `reference`. Use a company-scoped employee key across the directory, assignment, and reporting-line APIs. Keep display names as labels.
- **Developer experience.** An assigned task appears in **My work → To me** with the exact project name. The app uses the project ID internally. The proposed access rule lets the assignee read the assigned task and the project name and approved summary fields. Full project access, other people’s tasks, and project documents require a separate grant.
- **Write authorization.** Enforce company, role, and project scope on the server for creation, assignment, reassignment, progress, completion, and date decisions. The proposed starting grant is Project Managers plus explicitly delegated project creators. Resolve the assignee against the eligible company roster at write time. Re-check permissions even when a client already fetched the picker options.
- **Progress.** For users with full project access, return counts for total, open, completed, overdue, and blocked tasks. Calculate completion as completed divided by total, excluding cancelled tasks. Return the counts and a null completion percentage for an empty project. Open includes blocked or overdue tasks, so those are overlapping counts. Scope any assignee-facing counts to tasks the caller can see. Update only the linked project on completion or reassignment and preserve audit history.
- **Dates and retries.** Keep task status separate from date-request status. Pending and rejected revisions leave the task in the active queue and keep the effective deadline. Approval records who decided, the old and new deadlines, and the decision time, then invalidates the old escalation schedule. Use an `Idempotency-Key` header scoped to the company and actor. Create retries with the same key and payload return the same stored task. Conflicting retries or stale updates return a documented conflict response.

## 2. Direct reports in the original proposal

- Use the authoritative employee reporting relationship to return active direct reports for the signed-in manager within the current company. Reconcile legacy `REPORTING_TO_MANAGER` values to stable employee IDs before using them for access or escalation.
- Return `directReportCount` across the entire roster and a paged list with each employee’s ID, name, designation, and department. Include employees with zero tasks. Keep the full roster count stable across pages and name filters. The default scope is one level of direct reports.
- Keep reporting lines, project membership, project Team Lead, and assignment creator as separate relationships. A project lead can coordinate tasks without being the employee’s Reporting Manager. An assigned-by-me task list stays available as a work queue.
- Update the Team roster when the directory assignment changes. Advertise `users.direct-reports.read` for accounts with roster access, including managers whose job title differs from their reporting responsibility. Any wider reporting scope for MD, Admin, or HR requires an explicit grant and defined company access.

## 3. Overdue notifications in the original proposal

Use the effective due time, with an explicit offset or UTC instant. The backend scheduler runs independently of the app.

| Trigger, while the task is open | Recipient | Delivery |
| --- | --- | --- |
| Effective deadline passes | Current assignee | In-app notification, device push where registered, and email |
| Overdue day 1 | Project Team Lead | Persistent in-app notification and the supervisor channels agreed for staging |
| Overdue day 2 | Assignee’s Reporting Manager | Same supervisor routing policy |
| Overdue day 3 | Designated company Admin | Same supervisor routing policy |

- Persist the event and per-channel delivery state. Deduplicate on company, task, effective deadline revision, stage, recipient, and channel. Retry transient failures without generating duplicate inbox entries. Record recipient resolution and provider acceptance or failure. Keep push and email delivery status separate.
- At dispatch, re-check that the task remains open, the deadline revision still applies, and the recipient still has access. Resolve current role holders within the company so a reassigned task follows its current owners. Completion and cancellation stop unsent future stages. An approved deadline extension replaces the old schedule and preserves prior delivery history.
- Reuse the notification feed for the inbox event and return a stable event ID, type, stage, time, and task link. Access-check the destination when opened. Verify device push separately from feed visibility and deliver overdue email through the existing company mail service or an approved provider.
- Test missing recipients and overlapping role holders. The proposed default is to record an unresolved stage for follow-up, with a company-scoped fallback defined by the owner. Avoid routing to an unrelated manager or relying on a display-name match.

## 4. Completion approvals and daily work

| Step | Actor | Result |
| --- | --- | --- |
| Submit for approval | Current Developer or assigned employee | Record who reported completion and when. The task stays in the Developer’s active queue as awaiting Team Lead approval. |
| Approve completion | Designated Team Lead | Record the approval. Complete the task if there is no recorded Admin escalation. Otherwise send it to the assignee’s Reporting Manager for final approval. |
| Final approval after Admin escalation | Assignee’s Reporting Manager | Record the second approval and complete the task. Admin receives the escalation. The Reporting Manager provides the final sign-off. |
| Request changes | Current reviewer | Record the reviewer, reason, and time, and return the task to the Developer. A new submission starts a new review attempt and retains the prior audit trail. |

- Determine the second approval from a persisted Admin escalation on the active task. Evaluate it transactionally with the submission and preserve the requirement through the review and any return for changes. A late task that has only reached the Team Lead or Reporting Manager follows the single-approval flow.
- Use the signed-in employee, company, project’s Team Lead, and employee’s Reporting Manager to authorize writes. Advertise `tasks.completion.review` for accounts with review access. Return `canSubmit` and `canReview` for the current task, caller, and stage. Require the current revision and an idempotency key on writes. Atomically persist each decision, reviewer identity, timestamp, revision, and audit event. Prevent direct closure of approval-managed tasks through older routes.
- Final approval alone adds the task to Completed and changes project progress. Keep original approval evidence on historical tasks and mark preexisting closures as legacy where evidence is missing. Pause assignee overdue reminders while a submission is under review as the proposed default. If returned, resume routing from the effective deadline using the existing deduplication rules. Confirm the missing-reviewer and same-person policies before rollout.
- Daily work is for the manager’s direct reports. For the selected company-local day, include tasks with a progress note, Developer submission, or approval event on that day. Return the current status, the author and time for each approval, and the day’s work notes. Include Team Lead approval with a pending Reporting Manager decision when applicable, even if the Developer submitted on a different day.
- Include `completion` on approval-managed task list and detail records. Use `stage` with `OPEN`, `LEAD_REVIEW`, `MANAGER_REVIEW`, `COMPLETED`, or `CHANGES_REQUESTED`. Include `revision`, `managerRequired`, `canSubmit`, and `canReview`. Each of `submitted`, `leadApproval`, `managerApproval`, and `returned` is null or an object with `by` (display name), `at` (ISO timestamp with offset), and optional `note`. Keep internal actor IDs in the audit trail.

## Original API proposals

Paths below are relative to `/api/mobile`. Reuse the existing login, catalog, and work-log flows. Route shapes marked **new** can be folded into an equivalent existing route where the same contract is available. [Project controller](https://github.com/Veloxsolutions/PMS_mobile_app/blob/60ae956536d270459fb6ca2de3b6965ff7c95203/src/main/java/com/velox/itsm/api/MobileProjectController.java) · [Task controller](https://github.com/Veloxsolutions/PMS_mobile_app/blob/60ae956536d270459fb6ca2de3b6965ff7c95203/src/main/java/com/velox/itsm/api/MobileTaskController.java)

| API | Contract change |
| --- | --- |
| `POST /projects` and `GET /projects`, `GET /projects/{id}` | Enforce grants, preserve stable IDs for distinct project records, and return the project name and appropriately scoped counts. |
| `GET /projects/{id}/tasks` **new** | List tasks for the exact authorized project with a stable cursor. Keep the existing context-based `GET /projects/tasks` available for legacy callers during the transition. |
| `GET /tasks/assign-options?projectId=84` | Filter to eligible employees for the authorized project. Return stable employee IDs and display labels. |
| `POST /tasks` and `GET /tasks/{id}`, `GET /tasks/assigned-to-me` | Accept a project ID, assignee ID and effective deadline for project assignments. Return a consistent ID, task reference, project ID and name, assignee, lifecycle status, deadline, and date-request status. Preserve standalone task creation. |
| Existing reassignment, status and date routes | Apply company and action grants. Preserve the exact project link and expose refreshed status, deadline, and revision via task detail. |
| `POST /tasks/{id}/completion/submit` **new** | Accept `{ revision }` and `Idempotency-Key`. Return `{ completion }` with the Team Lead review stage. |
| `POST /tasks/{id}/completion/decision` **new** | Accept `{ revision, decision, note? }` and `Idempotency-Key`. Use `approve` or `return` and require a reason for returns. Return `{ completion }` with the next stage. Respond with 409 for stale submissions. |
| `GET /tasks/completion-reviews?after=…` **new** | Return `{ items, nextCursor }` with tasks awaiting the current caller’s approval. Include the description and `completion` object, and allow the assigned reviewer to read the task’s work log. |
| `GET /tasks/team-activity?date=YYYY-MM-DD&after=…` **new** | Default to today in the company timezone. Return `{ date, items, nextCursor }` with each item shaped as `{ task, notes: [{ note }] }`. Include the authorized assignee and completion history on the task. |
| `GET /users/me/direct-reports` **new** | Return the whole roster’s `directReportCount`, authorized employee summaries, and `nextCursor`. Derive the manager and company from the authenticated session. |
| `GET /notifications` | Include overdue events, scoped to the recipient. Add authenticated device token registration and removal only if the backend has no reusable registration API. |

The mobile implementation reads project counts from `progress: { total, open, completed, overdue, blocked }`. For paged project tasks, assignee options, and direct reports, it sends `after` and expects `{ items, nextCursor }` plus `directReportCount` on the roster. Task and assignee search use `q`. The task alert list accepts `TASK_OVERDUE` and `TASK_OVERDUE_ESCALATION` events with `eventId`, `taskId`, `createdAt`, `title`, and `message`. Use numeric stages 1–3 for escalations.

Example `POST /tasks` request and persisted response fields. Agree on the final additive contract and payload compatibility before switching the app.

```json
{
  "projectId": 84,
  "assigneeId": "emp-217",
  "title": "Verify VPN failover",
  "dueAt": "2026-12-18T18:00:00+05:30"
}
```

```json
{
  "id": 9012,
  "reference": "TSK-9012",
  "title": "Verify VPN failover",
  "project": { "id": 84, "name": "Branch Network Upgrade" },
  "assigneeId": "emp-217",
  "status": "OPEN",
  "dueAt": "2026-12-18T12:30:00Z",
  "dateRequestStatus": null,
  "revision": 1
}
```

## Migration and web compatibility

1. Add durable project-task and directory relationships to the existing records used by web and mobile, or document how both clients share a single authoritative write path. Apply company-aware constraints and indexes. Keep legacy payload fields available during the rollout.
2. Backfill project and directory links from authoritative IDs or a verified mapping. Put ambiguous matches and unresolved manager values in a reconciliation report for review. Preserve genuine standalone tasks. Report exact matches, unresolved legacy records, and standalone tasks separately by company.
3. Verify staging MySQL before enabling ID-based project counts and automatic reminders. Replay existing JSP task creation, assignment, completion, and date updates against records also used by mobile. Confirm the rollout, rollback, and reconciliation steps. Begin the reminder rollout with staged delivery and an explicit policy for already-overdue legacy tasks.

## Original staging checks

| Check | Expected result |
| --- | --- |
| Create two projects with identical customer, suite, and tool | Both have stable IDs and separate rows. Assigning and completing a task on project A changes only project A. |
| Assign one task to a Developer | The create receipt, To me, and task detail return the same task ID. The response carries the exact project name. An unassigned peer and a user in another company cannot read the task. Repeating the create request with its idempotency key creates one task. |
| Manager has three direct reports, two with zero tasks | The Team API returns all three and a count of three before and after task assignment. It excludes indirect reports and employees from another company. |
| Submit a standard task and a task escalated to Admin | The Developer cannot close either task. Team Lead approval completes the standard task. The escalated task stays open for Reporting Manager approval. Only the final approval increments its project’s completed count. |
| Check the manager’s Daily work | The manager sees their reports’ work notes, the Developer submission, and approval evidence. A Team Lead approval dated today appears even if the work was submitted yesterday. Team Lead and Reporting Manager actions are denied outside their assigned stages and scope. |
| Return work, resubmit, or retry a decision | Changes return to the Developer with a reason. The new submission starts Team Lead review again and retains any Admin escalation requirement. A retried request records one decision, and a stale review receives a conflict. |
| Request, reject, then approve a deadline change | Pending and rejected states preserve To me visibility and the original effective deadline. Approval updates the deadline, records the decision, and changes the schedule. |
| Advance the staging clock past the deadline and through days 1, 2, and 3 | The assignee receives the app notification and test email. Team Lead, Reporting Manager, and Admin each receive their stage in order. Verify device push in a staging build and replay the worker to check deduplication. Verify completion, reassignment, extension, timezone boundaries, and missing-recipient handling. |
| Run migration and replay a legacy JSP flow | Confirm an existing standalone task still works, ambiguous links stay available for reconciliation, and web and mobile read consistent state for linked tasks. |

Share the staging HTTPS base and health URL, deployed SHA, migration revision and reconciliation counts, API examples, and test results. Include a Project Manager, Developer, Team Lead, Admin, and an account from a second company. Seed a manager with direct reports who have zero assignments. Send credentials through the team’s private channel.

## Decisions listed in the original proposal

- **Working calendar.** Confirm calendar days or business days, company timezone, the time of day for each escalation, weekends, holidays, and how to interpret legacy date-only deadlines. Business days in the company timezone are the proposed default.
- **Supervisors.** Confirm channels for leads, managers, and Admin, the designated Admin recipient and fallback, and duplicate handling when the same person holds multiple roles. Confirm the lead for standalone tasks.
- **Recurring events.** Confirm whether the assignee receives repeat reminders beyond the initial miss, whether blocked tasks continue escalating, and when an already-overdue revised deadline starts another cycle.
- **Access and progress.** Confirm delegated project creators and reviewers, the project summary fields visible to assignees, alternate approvers when reporting roles overlap or are vacant, and which employees count as active direct reports.

These policy decisions can run in parallel with project linkage and roster implementation. The broader backend work remains in the [mobile API requirements](backend-api-requirements.md).
