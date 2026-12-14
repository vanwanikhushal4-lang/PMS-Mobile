# PMS task flow on iPhone

**Demo:** Validate VPN failover · Branch Network Upgrade · iPhone 17 Pro simulator · 10 December 2026

The native iOS app passed six simulator checks against an isolated VSPL demo backend. The test clock advanced through the overdue days so the escalation could be shown in one session. The on-time approval path was verified through the same mobile API client.

The roles and screenshots below show the December 10 demo. Use the [current backend handoff](../backend-project-team-visibility-handoff.md) for the MD → Project Manager → Team Lead → employee workflow and staging acceptance.

## What each role sees

| Role | Demo login | Where to look |
| --- | --- | --- |
| Team Lead · Samira Rao | `team-lead` | Projects → Branch Network Upgrade → Assign task. Use My work → By me for the date request and Completion reviews for sign-off. |
| Developer · Leah Patel | `developer1` | My work → To me shows the task and project name. Task alerts shows overdue notices. A completed task moves to My work → Completed. |
| Reporting Manager · Morgan Reed | `project-manager` | My work → Team → Daily work shows the team's activity and approvals. Completion reviews shows items that require final approval. |
| Admin · Priya Varma | `admin` | My work → Task alerts shows the day-three escalation and opens the task for oversight. The Reporting Manager makes the final approval. |

The screenshot run used company code `VSPL` and password `1234` for all four accounts.

## What the flow checks

1. **Assign.** Samira picks Leah from five developers and sets the deadline to **11 December at 9:00 PM IST**. Leah sees the task under **To me**. Other developers cannot open it.
2. **Escalate.** The Developer gets an in-app alert on each overdue day. Day one also goes to the Team Lead, day two to the Reporting Manager, and day three to the Admin.
3. **Reschedule.** Leah proposes **18 December** and gives a reason. The existing deadline applies until Samira approves the change. The approved schedule preserves the start date.
4. **Complete.** Leah submits the task. For an on-time task, Samira's approval moves it to **Completed**. Once escalated to Admin, Samira's approval sends it to Morgan. Morgan's approval then moves it to Leah's **Completed** queue.

## Simulator screenshots

[Four-role overview](role-views.jpg)

| View | Screens |
| --- | --- |
| Team Lead | [Five developers in the picker](screenshots/01-team-lead-assignees.png) · [Assignment schedule](screenshots/02-team-lead-schedule.png) · [Date approval](screenshots/08-team-lead-date-review.png) · [Completion review](screenshots/10-team-lead-completion-review.png) |
| Developer | [Assigned task](screenshots/03-developer-inbox.png) · [Overdue alerts](screenshots/04-developer-overdue.png) · [Proposed dates](screenshots/05-developer-reschedule.png) · [Submitted for approval](screenshots/09-developer-submitted.png) · [Approval history in Completed](screenshots/13-developer-completed.png) |
| Admin | [Day-three escalation](screenshots/06-admin-escalation.png) · [Task oversight](screenshots/07-admin-task-detail.png) |
| Reporting Manager | [Daily team work](screenshots/11-manager-daily-work.png) · [Final approval](screenshots/12-manager-final-approval.png) |

## Spring Boot integration

I checked the mobile API against backend commit `60ae956` with an isolated H2 database. Legacy assignment, project detail, progress logging, and applying an approved due-date change worked. The following findings still prevent the Spring Boot backend from running the full workflow shown here.

| Area | Observed in Spring Boot |
| --- | --- |
| Project assignment | The exact linked-project tasks route is missing. The legacy roster returns usernames where the project picker needs employee IDs. |
| Oversight | Reporting Manager access through the reporting relationship failed, and the direct-reports endpoint was unavailable. Admin could open a known task ID and read its progress note. |
| Rescheduling | Pending and rejected changes removed the task from **To me**. The pending detail showed approval to the Developer even though the backend denied the action. An approved due-date change applied correctly, but its history omitted the revised date and approval time. |
| Escalation and notifications | The overdue task generated no in-app alert in the audit. Scheduled delivery, push notifications, and email still need verification. |
| Completion | Submission, review queue, and approval endpoints were missing. The legacy endpoint closes the task directly. |
