# PMS reports for the reporting hierarchy

The mobile application exposes Reports to Admin and to accounts with a recognized MD, Project Manager or Team Lead role or designation. On the 45 server, both report endpoints returned HTTP 403 and `Admin role is required` for the Project Manager and Team Lead test accounts.

## Backend changes requested

Reuse both existing report endpoints with the current query and response fields.

| Method | Path | Query |
| --- | --- | --- |
| GET | `/api/mobile/pms/reports/today` | `dateBy=assignDate` |
| GET | `/api/mobile/pms/reports/date-range` | `from=YYYY-MM-DD&to=YYYY-MM-DD&dateBy=assignDate` |

Both requests contain the signed-in account's Bearer token. Resolve the viewer's authenticated company and employee ID from that token and the current server-side employee record. Preserve the current company-wide report for Admin.

| Role | Tasks that may be included |
| --- | --- |
| Admin | All tasks in the authenticated company |
| MD | Tasks assigned to employees below that MD in the reporting hierarchy, including indirect reports |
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

For example, in a response wrapped as `{"status":"success","data":{...}}`, place `scope` inside `data` alongside `reportType`, `summary` and `items`. The scope marker confirms the server has applied the required reporting restriction. The server remains responsible for enforcing that restriction. Admin can continue receiving the existing response format or receive a scope with `kind: "company"` and the authenticated viewer and company.

Return HTTP 200 for authorized requests, including empty reports. Return 401 for an invalid session and 403 for forbidden access. Advertise `pms.reports.read` in login and `auth/me` for authorized accounts.

## Acceptance checks

- Sign in as MD, Project Manager and Team Lead and call both endpoints. Verify each sees the correct reportees and scoped totals.
- With the `Developer` role unchanged, add and remove the `Jr. Team Leader` designation. Verify `auth/me` reflects each change and both report endpoints enforce the resulting access.
- Use two disjoint reporting trees and two companies. Verify neither the task rows nor the summary counts include employees outside the signed-in viewer's scope.
- Verify managers see indirect reports and Team Leads see only their own reporting hierarchy. Verify a manager with zero reportees sees zero tasks.
- Reassign an employee to another manager and repeat both calls. Verify the previous manager loses access and the new manager gains it.
- Confirm Admin still receives the complete existing company report. Confirm ordinary Developer and Support accounts without report permission receive HTTP 403.

## Message for the backend team

Please enable the existing Today and Date Range PMS report APIs for MD, Project Manager and Team Lead. Resolve each user's reportees from our existing employee reporting hierarchy and scope every report row and aggregate count to those employee IDs and the authenticated company. Keep Admin's company-wide report working. Include the server-generated scope object described above in both responses so the mobile app can verify the managed report context. No new endpoints are needed. Please deploy and return test results for the four roles and cross-team isolation, including both test manager and lead accounts.
