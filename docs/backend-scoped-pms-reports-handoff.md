# PMS reports for the reporting hierarchy

The mobile application exposes Reports to Admin and to accounts with a recognized MD, Project Manager or Team Lead role or designation. Admin and MD roles receive company-wide reports, and other authorized report viewers receive reports for their reporting hierarchy.

## Backend changes requested

Reuse both existing report endpoints with the current query and response fields.

| Method | Path | Query |
| --- | --- | --- |
| GET | `/api/mobile/pms/reports/today` | `dateBy=assignDate` |
| GET | `/api/mobile/pms/reports/date-range` | `from=YYYY-MM-DD&to=YYYY-MM-DD&dateBy=assignDate` |

Both requests contain the signed-in account's Bearer token. Resolve the viewer's authenticated company and employee ID from that token and the current server-side employee record. Provide the company-wide report to active Admin and MD accounts.

| Role | Tasks that may be included |
| --- | --- |
| Admin | All tasks in the authenticated company |
| MD | All tasks in the authenticated company, including when the MD has no explicit reporting relationships |
| Project Manager | Tasks assigned to the manager's reporting team, including the leads and employees below them |
| Team Lead | Tasks assigned to employees reporting to that lead, including any nested reportees |
| Other roles | Deny access unless explicitly authorized under the existing report permission policy, in which case constrain it to the viewer's reporting hierarchy |

Resolve managed eligibility from both the current role and the current designation in the employee record. For example, an employee may have the legacy `Developer` role and the `Jr. Team Leader`, `Team Leader` or `Sr Team Leader` designation. Resolve the employee's reportees from their current assignments. Return the current `designation` in mobile login and `auth/me` so the app can reflect a promotion or removal on session refresh.

Use stable employee IDs and the authoritative reporting relationships already used for the team directory. Apply the company and reportee predicates inside the database query for both the item list and every summary count. The viewer's own tasks, employees outside the viewer's reporting hierarchy and employees of another company must be excluded from managed reports. Include indirect reports when the hierarchy contains them. Unassigned tasks and unresolved reporting relationships must not expand access. A viewer with no reportees receives a successful empty report with zero totals. Handle cycles without broadening access.

Both report dates and all counts must retain the current report semantics. Resolve the hierarchy anew on each request so staff transfers and reporting changes take effect. Never trust client-supplied employee, manager, role or company identifiers as a scope grant.

## Response addition

Return the existing report payload with the following additional `scope` object for a managed viewer. Populate all scope fields from authenticated server-side identity. The mobile app checks this object before rendering task details or totals.

```json
{
  "scope": {
    "kind": "managed",
    "viewerUsername": "test_pm",
    "companyCode": "vspl"
  }
}
```

For example, in a response wrapped as `{"status":"success","data":{...}}`, place `scope` inside `data` alongside `reportType`, `summary` and `items`. Return `kind: "company"` with the authenticated viewer and company for MD and Admin. The mobile app requires the scope marker for MD and managed viewers. Legacy Admin responses remain compatible.

Return HTTP 200 for authorized requests, including empty reports. Return 401 for an invalid session and 403 for forbidden access. Advertise `pms.reports.read` in login and `auth/me` for authorized accounts.

## Acceptance checks

- Sign in as MD, Project Manager and Team Lead and call both endpoints. Verify MD sees the company's full totals and Project Manager and Team Lead see their reportees' totals.
- With the `Developer` role unchanged, add and remove the `Jr. Team Leader` designation. Verify `auth/me` reflects each change and both report endpoints enforce the resulting access.
- Use two disjoint reporting trees and two companies. Verify neither the task rows nor the summary counts include employees outside the signed-in viewer's scope.
- Verify managers see indirect reports and Team Leads see only their own reporting hierarchy. Verify a manager with zero reportees sees zero tasks.
- Reassign an employee to another manager and repeat both calls. Verify the previous manager loses access and the new manager gains it.
- Confirm Admin still receives the complete existing company report. Confirm ordinary Developer and Support accounts without report permission receive HTTP 403.

## Message for the backend team

Use the existing Today and Date Range PMS report APIs for MD, Project Manager and Team Lead. Return company-wide reports for active Admin and MD accounts and resolve each managed viewer's reportees from the existing employee reporting hierarchy. Include the server-generated scope object in both responses so the mobile app can verify the report context. Task Chart remains Admin-only. Deploy and verify the four roles and cross-team isolation.
