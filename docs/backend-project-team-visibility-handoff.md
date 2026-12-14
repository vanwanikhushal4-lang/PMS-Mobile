# Project team visibility and overdue escalation

Use this contract for the current project, roster, and overdue delivery changes. The [earlier project task audit](backend-project-task-flow-handoff.md) records the previous routing proposal and isolated test results.

## Status at backend `24686e2`

- The standalone assignee endpoint now accepts `scope=team` and returns the viewer's `team`, `managed`, or MD-only `company` scope. The legacy Admin company-wide branch was removed. The mobile adapter now accepts the shipped scopes. [Backend assignment tests](https://github.com/vanwanikhushal4-lang/PMS-backend/blob/24686e25de0eac8c9097cb1ee4879eed428ebdfc/src/test/java/com/velox/itsm/api/MobileTaskAssignmentScopeTest.java#L341)
- Requirement and understanding pickers use `GET /api/mobile/documents/people-options`. Mobile validates `scope=project`, the project, purpose and optional record ID, and sends selected employee IDs on new submissions. The backend validates project and employee access. [Backend document tests](https://github.com/vanwanikhushal4-lang/PMS-backend/blob/24686e25de0eac8c9097cb1ee4879eed428ebdfc/src/test/java/com/velox/itsm/api/MobileUserTeamDirectoryTest.java#L370)
- The standalone controller accepts `customer`, `productSuit`, and `productTool`, but does not pass those values into the scoped lookup. It still allows employees without a manager as fallback candidates for certain manager or lead accounts without direct reports. If the release requires product-specific eligibility or a strict team boundary on incomplete reporting data, enforce those rules in the picker and the task write paths before launch. [Controller](https://github.com/vanwanikhushal4-lang/PMS-backend/blob/24686e25de0eac8c9097cb1ee4879eed428ebdfc/src/main/java/com/velox/itsm/api/MobileTaskController.java#L63) · [Standalone scope resolver](https://github.com/vanwanikhushal4-lang/PMS-backend/blob/24686e25de0eac8c9097cb1ee4879eed428ebdfc/src/main/java/com/velox/itsm/api/MobilePmsService.java#L1654)
- All 61 backend mobile tests passed locally. The release team still needs staging evidence for configured roles, MySQL and delivered alerts.

## Status at backend `57d7222`

- The backend implements project staffing, scoped project and team reads, task previews, and the Team Lead → Project Manager → MD overdue stages. All 57 backend mobile tests passed locally, including the four-department workflow and the staffing migration tests against H2. Staging deployment, MySQL migration receipts, and live delivery remain to be verified.
- The kickoff participant lookup ships as `GET /api/mobile/documents/kickoffs/people-options`. Mobile uses that endpoint for scoped selections and sends employee IDs in the existing kickoff fields. The source and mobile integration notes are in the [frontend handoff](frontend-project-team-integration-handoff.md).
- Standalone task and requirement/understanding employee pickers still need a scoped contract for non-MD users. At `57d7222`, the task chooser accepts explicit `scope=project` only. Its legacy standalone path also includes Admin in the company-wide branch. The frontend requires a scoped response for these pickers. Confirm and enforce the team boundary on the backend's legacy path as well. [Backend assignment service](https://github.com/vanwanikhushal4-lang/PMS-backend/blob/57d7222f2f0f65c5109e47f1de6cbca075d7b2d7/src/main/java/com/velox/itsm/api/MobilePmsService.java#L1544)

## Desired flow

Use the same project task workflow for Accounts, Marketing, Sales, and every other department. Each person signs in with their existing employee account. The MD assigns a Project Manager, the Project Manager designates the Team Lead, and the Team Lead assigns project work to an eligible employee in that team. The current Project and My work screens show the reporting chain and authorized assignments. A manager or Team Lead can also perform multiple roles when the company's approved policy permits it.

| Signed-in employee | Directory visibility | Project task visibility |
| --- | --- | --- |
| MD | All active employees in the authenticated company, including teams across departments | All authorized projects and their tasks in that company |
| Project Manager | Their managed teams and all members below them in those teams | All assignments in their authorized projects and managed teams |
| Team Lead | The team or teams they lead | Assignments for those teams in the project |
| Other employee | Members of their own team, including peers | Their own assigned tasks. They can see teammates' roster entries and can see additional task information only if explicitly authorized |

Show the name and position of each viewer's authorized manager or Team Lead as hierarchy context where permitted. A contextual entry does not grant access to the manager's other teams or task records. The assignment command derives its candidate list from the actor's project authority and the target team. Viewing the roster, assigning work, and approving completion are separate permissions. Titles and departments are display fields. Use stable employee IDs and approved project/team relationships to make scope decisions.

## What exists and what to build

| Area | Verified in the backend source at `a9746ec` | Work needed for this mobile delivery |
| --- | --- | --- |
| Projects and assignment | Project creation stores a manager ID and an optional lead ID. Task creation links the actual project and assignee and enrolls eligible project tasks in completion approval. Project tasks return cursor pages. | Supply scoped staffing choices and a Project Manager edit for the Team Lead, scope task visibility to each viewer's branch, and add employee filtering to the existing project task route. |
| Team directory | The direct-reports endpoint lists one level of the authenticated manager's reports. `GET /users` can return the company roster for roles other than `User`. `GET /tasks/assign-options` can return active employees across the company even when the caller supplies a project ID. | Add the two scoped hierarchy reads below. Use the same employee IDs across the directory, project, task, and notification data. Apply the MD-only company roster rule to the existing directory and enforce team scope on employee lookup and assignment routes. |
| Overdue delivery | The opt-in scheduler persists recipient-specific in-app notices. It targets the assignee after the deadline, the configured Team Lead at 24 hours, the assignee's Reporting Manager at 48 hours, and Admin at 72 hours. The code records push as unconfigured. | Use the assigned project Team Lead on day 1, the Project Manager on day 2, and the designated same-company MD on day 3. Verify routing and delivery on staging. |

The backend identified here is [PMS-backend at a9746ec](https://github.com/vanwanikhushal4-lang/PMS-backend/commit/a9746ec22ccaa2d04c74dd878d6c759e6c119b22). Stage 3 currently targets Admin in [the scheduler](https://github.com/vanwanikhushal4-lang/PMS-backend/blob/a9746ec22ccaa2d04c74dd878d6c759e6c119b22/src/main/java/com/velox/itsm/api/MobileOverdueNotificationService.java#L155). The phone receives notification records and does not schedule or deliver them.

## 1. Scoped project and team reads

Implement these authenticated routes under `/api/mobile`. In-app hierarchy views consume only a backend-scoped response. Never fetch a company directory and trim it on the phone.

| Route | Query | Response scope |
| --- | --- | --- |
| `GET /users/me/team` | `after?` | `company` for MD, `managed` for a Project Manager, `team` for a Team Lead or employee |
| `GET /projects/{id}/team` | `after?` | `project` with the exact requested `projectId` and members visible in that project |
| `GET /projects/{id}/tasks` | Existing `cursor?`, optional `q?`, optional `assigneeId?` | Existing page, scoped before search and pagination. When filtering by an employee, echo `assigneeId` in the top-level envelope, even for an empty page. Include that same ID in every returned task and the exact `projectId` in every task. |

Team page example for an authorized project. Include only the ancestors necessary to render the current page. When a parent is outside the viewer's visibility, return a null parent ID instead of leaking the hidden ID. Keep names, counts, task previews, and cursor metadata within scope.

```json
{
  "scope": "project",
  "projectId": 84,
  "total": 2,
  "ancestors": [
    {"id": 17, "parentId": null, "name": "Aarohi Patel", "role": "Project Manager", "department": "Marketing"}
  ],
  "items": [
    {"id": 21, "parentId": 17, "name": "Sana Roy", "role": "Team Lead", "department": "Marketing", "tasks": {"open": 0, "completed": 0, "overdue": 0, "previews": []}},
    {"id": 42, "parentId": 21, "name": "Ravi Shah", "role": "Analyst", "department": "Marketing", "tasks": {
      "open": 2, "completed": 1, "overdue": 1,
      "previews": [
        {"id": 71, "projectId": 84, "assigneeId": 42, "title": "Review launch plan", "status": "In progress"},
        {"id": 70, "projectId": 84, "assigneeId": 42, "title": "Confirm campaign dates", "status": "Pending"}
      ]
    }}
  ],
  "nextCursor": null
}
```

- Numeric IDs are positive legacy employee IDs. Each node includes `id`, `parentId` (ID or null), `name`, `role`, and `department`. Role names are display labels and may differ by department. The directory omits task counts and project ID. For project items, return visible task counts, including zero for employees without a visible assignment. Open includes overdue.
- Populate `tasks.previews` for each project member so the project page can show assignments under the employee who owns them. Select up to two of the most recently assigned visible open tasks, filling remaining slots from visible completed tasks. Order by assignment time and task ID for ties. Return the exact project and assignee IDs in each item, a nonblank `title`, and the same `status` shown in the Tasks view. Select previews after applying the same permissions as the filtered project task list. Omit `tasks` from contextual ancestors and directory rows. During rollout, the frontend also accepts counts-only responses. The full task list remains available through **View tasks for [employee]**.
- Return up to 30 unique items in a stable order and up to 90 visible contextual ancestors. Supply the complete parent chain for each returned item. A person included in the current page appears once in `items`, with no duplicate in `ancestors`. Exclude contextual ancestors from the page total. Exclude self-links, cycles, and unused ancestors.
- Use an opaque exclusive cursor of up to 128 URL-safe characters. Bind it to the authenticated company, actor, scope, and project or employee filter. Return null at the end. Reject an invalid or out-of-scope cursor. Include people with zero tasks and compute all counts after authorization.
- Advertise `users.team.read` and `projects.team.read` after the corresponding routes and authorization checks are available. The app reads capability strings alongside legacy `permissions` in both sign-in and `/auth/me`. The project capability also enables the scoped assignee chooser below. Regular employees with `users.team.read` can open **My work → Team**. Grant `tasks.assigned-to-me` to accounts that can read their incoming and completed assignments. They can use **To me** and **Completed** without `tasks.assigned-by-me`.
- Revalidate project membership, reporting relationships, and active employee identity on every read and task deep link. Apply the same scope to both aggregate and detail routes. A task assigned to a peer can stay hidden while the peer remains visible in the hierarchy.
- Apply the MD-only company-wide employee rule to existing `GET /users`, which currently uses a self-only check for the `User` role. For other callers, return only their authorized scope or reject access. Scope search results before returning counts, names, or pages. Existing workflows that select a person, including kickoff, need choices scoped to their authorized context.

## 2. Project staffing and assignment controls

1. Offer `GET /projects/staffing-options?role=manager|lead&q=&after=&projectManagerId=&projectId=` only to authorized actors. The response is `{role, items: [{id,name,department}], nextCursor}`, with at most 30 valid active employees. MD selects a manager in their company. For an authorized manager, return eligible Team Leads in their managed scope. For an existing project, derive eligibility from that project and authenticate the caller before resolving the candidate list. Never accept a manager/project parameter as proof of authority.
2. Keep `POST /projects` additive. It already accepts `projectManagerId` and `teamLeadId` as strings. An MD can create a project with a selected manager and leave the Team Lead unassigned for that manager to set. The create form for a project manager records their selected lead. Enforce the allowed relationships on the server. If accepting the mobile draft idempotency key, bind it to the actor, company and canonical creation payload.
3. Add `staffing` to authorized `GET /projects/{id}` responses. Return `{projectManager:{id,name,department},teamLead:{id,name,department}|null,revision,canSetTeamLead,canAssignTasks}`. Treat visible names and per-project action flags independently. The app uses `canAssignTasks` for the existing **Assign task** control. Do not expose general assignment rights from a role label. For viewers whose staffing identities cannot be returned, use explicit deny flags through the authorized project response or leave the corresponding capability unavailable.
4. Add `PATCH /projects/{id}/staffing` with `{teamLeadId,revision}` and `Idempotency-Key`. Return `{id,staffing}` with the exact saved lead and new revision. Authorize before mutation, check revisions atomically, and use `409` on stale or mismatched retries. Keep existing task approval owners and audit history until the owner approves a transition policy. New assignments use the current verified staffing.
5. Advertise `projects.staffing.manage` only when the caller can use the staffing choices. The current project check authorizes access to the project, then the API searches active employees across the same company. Filter all employee lookups by actor, project, and eligible team. Enforce the same boundaries again on task creation and reassignment, including legacy requests that identify the assignee by name. Requests without a project must use the caller's authorized workflow scope. The Project Manager, Team Lead, and Reporting Manager are distinct relationships.

### Project assignee chooser

- For callers with `projects.team.read`, the app requests `GET /tasks/assign-options?scope=project&projectId={id}&q=&after=`. On reassignment it adds `taskId={id}`. Verify the actor's assignment authority and derive the eligible team. When `taskId` is set, also verify that the task belongs to the project and that the actor can reassign it.
- Return `{scope:"project",projectId,items:[{id,name,role?,teamLead?,manager?}],nextCursor}`. For a reassignment, also echo `taskId` and include the current positive task `revision` as a decimal string. Use distinct employee IDs, up to 30 employees per page, and an opaque continuation cursor of 12 to 256 URL-safe characters or null. Bind cursors to the authenticated actor, company, project, task and query. The app rejects a generic company listing, another project or task, and malformed pages in this mode.
- Accept the selected employee ID in `POST /tasks` as `assigneeId`, and in `POST /tasks/{id}/reassign` as `assigneeId` with the expected `revision`. The create response must include the task ID, exact project ID, and saved `assigneeId`. Use the project staffing and the company's authoritative reporting relationships for the approval and reminder owners. Return the project ID on every project task and a caller-specific `reassignable` flag in list and detail responses. Confirm the policy for reassigning enrolled tasks since the current service rejects their reassignment through its legacy write path.
- Preserve each project's function and responsibility when creating project tasks across departments. Older clients still call the chooser without `scope`, so enforce team and company boundaries on those requests before enabling `projects.team.read`.

### Original contract for other employee pickers

- Enable `users.team.read` only after the existing employee lookups also enforce the viewing policy. For project task assignment and reassignment, the app requires `projects.team.read` and uses the project-scoped picker. It no longer falls back to a company list. If `users.team.read` is unavailable, only the MD can use the legacy standalone, document, and kickoff employee pickers. Those forms need the corresponding scoped choices to activate for other users.
- For standalone tasks, accept `scope=team` on the existing `/tasks/assign-options` route. Filter new task choices by the authenticated employee's permitted scope and the supplied `customer`, `productSuit`, and `productTool`. For a reassignment, take `taskId` and check that it refers to an authorized standalone task. Return `scope=team`, `items`, and `nextCursor` with the same ID and cursor rules as the scoped project chooser. Echo `taskId` and include the expected `revision` on reassignment. Keep `projectId` absent. Accept stable `assigneeId` on the standalone task create and reassignment routes, and return it on creation.
- For documents and kickoff, accept `scope=team`, exact `projectId`, `purpose` (`requirement`, `understanding`, or `kickoff`), and optional `recordId` on the same chooser. Enforce the project's visibility and the caller's specific permission for that operation. Echo `scope`, `projectId`, `purpose`, and `recordId` if supplied. Return only scoped, eligible employees with stable IDs and names. Apply each workflow's role rules even when the caller is an MD. Search and enforce scope before returning names. Recheck the final selection on the corresponding write route.

## 3. Overdue reminders and delivery evidence

Apply this schedule to open project tasks with an authoritative deadline. Use the current elapsed thresholds of 24, 48 and 72 hours unless the product owner adopts a different working calendar. For this project hierarchy, day 2 means the assigned Project Manager. Keep the employee's directory Reporting Manager available for the existing completion approval policy.

| Threshold | Recipient | Feed stage |
| --- | --- | --- |
| Deadline passes | Assigned employee | `ASSIGNEE` |
| 24 hours overdue | Assigned Team Lead | `TEAM_LEAD` |
| 48 hours overdue | Project Manager | `PROJECT_MANAGER` |
| 72 hours overdue | Designated MD for the authenticated company | `MD` |

If a role is vacant, inactive, or ambiguous, record the failure in delivery diagnostics and route only through a policy approved for that company. Preserve old `ADMIN` events as historical Admin deliveries. Settle the relationship between the revised day-3 event and the current Admin-escalation marker before changing whether additional completion approval is required. The existing app workflow can keep its separate, server-determined completion requirements during that transition.

- Continue to use `GET /notifications` for the signed-in recipient. Supply `type` as `TASK_OVERDUE` or `TASK_OVERDUE_ESCALATION`, a stable `id` or `eventId`, `taskId`, `stage`, `title`, `message`, and an ISO-8601 `createdAt` with an offset. The updated client also accepts existing `timestamp` and correctly labels old `REPORTING_MANAGER` and `ADMIN` events.
- Before emitting an event, recheck the task and effective deadline, recipient's role, scope, and authenticated company. Repeated scheduler runs must create one event per effective deadline revision, stage, recipient, and channel. Completion or cancellation prevents future deliveries. A revised deadline gets its own schedule. Never use a push or email receipt as evidence of in-app visibility or vice versa.
- The current scan selects timestamp-shaped deadlines and skips tasks with neither project nor assignment API state. Inventory open legacy project tasks during rollout. Apply the company's approved deadline and staffing rules to backfill eligible rows, and record which tasks remain ineligible because a deadline or an employee relationship could not be resolved.
- Confirm what backend revision serves the staging API and that migrations and `PMS_NOTIFICATIONS_OVERDUE_ENABLED=true` are active there. Supply a timestamped scheduler and feed trace. If push or email is required for supervisors or MD, configure and verify those channels separately. Until then the frontend can display delivered in-app feed records.
- For the completion workflow in `a9746ec`, the repository's MySQL instructions apply `ops/mysql/001-mobile-task-completion.sql` before `ops/mysql/002-mobile-task-completion-guard.sql` and enable `SCM_MOBILE_TASK_COMPLETION_ENABLED` after both scripts. The trigger reads the completion table, so preserve that order. Include those migration records, the overdue event schema, and any added hierarchy or staffing migrations in the staging evidence. [PMS-backend MySQL instructions](https://github.com/vanwanikhushal4-lang/PMS-backend/blob/a9746ec22ccaa2d04c74dd878d6c759e6c119b22/ops/mysql/README.md)

## End-to-end acceptance

1. In each of Accounts, Marketing, Sales and an existing development team, use actual test accounts for an MD, a Project Manager, a Team Lead, an assignee, a teammate, and a user in a different team. Add a second company with duplicated display names. Include people with zero assignments.
2. MD creates a project and selects its Project Manager. The Project Manager opens it and sets the Team Lead. The lead assigns a new task. Verify the same project, assignee and task IDs at every step. MD, manager and lead see the assignment in their project hierarchy. The assignee sees it in My work with receiving rights alone. Each roster shows only the agreed scope. Test hidden colleagues, direct reads by ID, task filters, and direct assignment attempts from the wrong team. Verify that choosing one of two same-named employees records only that employee's ID.
3. Advance a controlled staging clock across the deadline, 24, 48 and 72 hours. Verify only the assigned employee, Team Lead, Project Manager and MD receive their respective event. Replay the scanner and verify no duplicates. Check a completed task, a canceled task, an extended deadline, an unstaffed project, and a cross-company event link. Record evidence for each channel used.
4. Confirm paging preserves all scoped team members and per-person counts, including those with zero tasks. Confirm each authorized supervisor sees the newly assigned task title and status under the correct employee in the project, and can open that employee's filtered task list. Confirm assigned employees can submit for completion and Team Leads can respond, using department-neutral copy.

Return the deployed SHA, HTTPS API base, migration record, role/department test matrix, and sanitized roster, task and delivery receipts. Keep test credentials in the approved private channel.
