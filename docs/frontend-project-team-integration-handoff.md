# PMS Mobile frontend integration handoff

**December 14, 2026**

Use the existing mobile implementation for **MD → Project Manager → Team Lead → employee** across departments. Integrate the branch and run the role checks against the approved staging deployment.

| Repository | Integration revision |
| --- | --- |
| PMS-Mobile | `codex/project-team-visibility`. [`f7279bf`](https://github.com/vanwanikhushal4-lang/PMS-Mobile/commit/f7279bf18d2d34a21a2a9489bd571d06f0aecb70) is the published starting point. Include the follow-up mobile adapter changes for `57d7222` when preparing the staging build. [Review the published changes against main](https://github.com/vanwanikhushal4-lang/PMS-Mobile/compare/main...codex/project-team-visibility). |
| PMS-backend | `main` at [`57d7222`](https://github.com/vanwanikhushal4-lang/PMS-backend/commit/57d7222f2f0f65c5109e47f1de6cbca075d7b2d7). Confirm the revision deployed to staging. |

## What the app already implements

| Screen | Behavior |
| --- | --- |
| **Projects → Create project** | The MD selects a Project Manager. The Team Lead can be set after project creation. |
| **Project → Set Team Lead** | The assigned Project Manager picks an eligible lead. The app saves against the current staffing revision and refreshes the project. |
| **Project → Assign task** | The Team Lead picks from eligible project employees. The app sends stable project and employee IDs and a due timestamp with an offset, then verifies the saved IDs. |
| **Project → Project team** | The authorized hierarchy shows employee names, task counts, and up to two task previews under each employee. **View tasks for [employee]** opens their filtered project list. MD, manager, and lead can see the same assignment within their authorized scope. |
| **My work** | The employee can open **To me**, **Completed**, and **Team** with their existing account. Only MD gets the company-wide employee roster. The Project Manager sees their managed teams. A Team Lead and an employee see their own team. |
| **Task alerts and completion** | The app displays the backend's in-app alerts. After the deadline the assignee gets the initial alert, then the Team Lead at 24 hours, Project Manager at 48 hours, and MD at 72 hours. Submission and review controls use the backend's per-task completion permissions. |

## Integration with backend `57d7222`

The follow-up mobile changes handle the deployed staffing and kickoff API shapes. Confirm the same payloads during staging verification.

| Surface | Integration work |
| --- | --- |
| **Project detail and staffing save** | Mobile accepts a positive numeric `staffing.revision` and `projectManager: null` on legacy records. The staffing update sends the numeric revision and decimal string `teamLeadId` accepted by the Spring DTO. Actions use `canSetTeamLead` and `canAssignTasks`. [Backend staffing response](https://github.com/vanwanikhushal4-lang/PMS-backend/blob/57d7222f2f0f65c5109e47f1de6cbca075d7b2d7/src/main/java/com/velox/itsm/api/MobilePmsService.java#L2497) |
| **Kickoff participant picker** | Mobile uses `GET /api/mobile/documents/kickoffs/people-options?q=…` when the server advertises scoped employee access. It accepts company scope only for MD and submits stable employee IDs for scoped selections. Verify the participant picker and scheduling on staging. [Backend kickoff route](https://github.com/vanwanikhushal4-lang/PMS-backend/blob/57d7222f2f0f65c5109e47f1de6cbca075d7b2d7/src/main/java/com/velox/itsm/api/MobileDocumentController.java#L169) |
| **Standalone tasks and requirement/understanding authoring** | The mobile branch requests `scope=team` for these pickers. At `57d7222`, the task picker accepts explicit `scope=project` only. Confirm a role-scoped contract with the backend team before enabling these pickers for non-MD accounts. The legacy standalone service includes Admin in its company-wide candidate branch. Keep the existing scope checks for non-MD users. [Backend task picker and scope checks](https://github.com/vanwanikhushal4-lang/PMS-backend/blob/57d7222f2f0f65c5109e47f1de6cbca075d7b2d7/src/main/java/com/velox/itsm/api/MobilePmsService.java#L986) |

## Connect the staging build

1. Use the backend team's approved HTTPS service root, health URL, and deployed SHA. The hierarchy and escalation implementation is in the root Spring application under `src/main/java` and serves `/api/mobile/`. Confirm they applied the staffing migration and completed any legacy project/team reconciliation needed for the test data. Obtain existing role test accounts and MFA instructions through the private channel. [Backend migration notes](https://github.com/vanwanikhushal4-lang/PMS-backend/blob/57d7222f2f0f65c5109e47f1de6cbca075d7b2d7/ops/mysql/README.md)
2. Set `EXPO_PUBLIC_API_BASE_URL` in `mobile/.env.local` to the service root. The client appends `/api/mobile/` for API calls and reads `/health` relative to that root. Restart Metro after changing the URL. Use **Check server connection** before sign-in.
3. Verify the signed-in account's permissions in `/api/mobile/auth/me`. `projects.team.read` opens the Projects tab and enables project rosters and the scoped assignment picker. The MD's staffing picker on project creation uses `projects.staffing.manage`. The Team roster uses `users.team.read`. **To me** and **Completed** support `tasks.assigned-to-me`. Project assignment additionally requires `staffing.canAssignTasks` in that project's detail response.

Run these from `mobile/` after checking out the branch:

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm start -- --go
```

If the installed Node version requires TypeScript stripping for `node --test`, run `node --experimental-strip-types --test tests/*.test.mjs` from `mobile/`.

## Staging sign-off

1. Run the full create → staff → assign flow with existing test accounts in Accounts, Marketing, Sales, and Development. Check the project and assignee IDs in the creation receipt, each supervisor's Project team view, and the employee's **To me** queue.
2. Verify that employees with zero assignments appear in scope. Use a peer, an unrelated team member, and an account from a second company to check roster search, task filtering, and direct task links. Verify that the correct person is selected when two employees share a display name.
3. Use a backend-approved overdue fixture or controlled clock. Confirm the assignee receipt and the Team Lead, Project Manager, and MD stages in their individual feeds. Verify completion, a changed deadline, and scheduler replay. Test push or email separately if those channels are part of the release.
4. Submit and approve a task through the app. Confirm that completion permissions and any Reporting Manager review come from the server, and that the task appears in **Completed** only after the required approval.

**Local evidence.** All 57 backend mobile tests passed at `57d7222`. The suite exercises the hierarchy and completion flow in four departments, cross-company scope, migration scripts against H2, and simulated overdue delivery. The frontend adapter tests cover the shipped staffing and kickoff wire formats. Record the staging frontend/backend SHAs, role matrix, and alert receipts before sign-off. [Backend handoff and acceptance detail](backend-project-team-visibility-handoff.md)
