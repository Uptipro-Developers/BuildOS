# BuildOS multi-tenant ownership contract

This is the implementation contract for company isolation. A request is never
trusted to supply its own `companyId`; the backend resolves it from the signed-in
user through `TenancyService`.

## Ownership rules

| Record class | Ownership rule | Cross-company access |
| --- | --- | --- |
| Company users and invitations | `User.companyId` | Platform Admin summary only |
| Approval workflows, instances and requests | Direct `companyId` | None |
| Projects | `Project.ownerCompanyId` | Explicit active `ProjectCompanyShare` only |
| Shared project tasks | Owning project plus share `taskIds` | Only listed task IDs |
| Materials, stores and stock | Direct `companyId` | None |
| Material and purchase requests | Direct `companyId` | Only the same company's internal workflow |
| Project-dependent finance/construction records | Inherit from owning project | Same project-share boundary where explicitly supported |
| HR, ESS, payroll and attendance | Direct company ownership (migration phase) | None |
| Platform administration | `PlatformAdmin`, outside company tenancy | Company metadata and aggregate counts only |

## Legacy-data rule

Existing operational rows are assigned to `company_default` (Taiwo and Sons).
New companies start empty. Rows that cannot be assigned deterministically remain
hidden until repaired; the application must not expose an unowned row as a
fallback.

## Endpoint rules

1. Resolve the authenticated user's company on every company route.
2. Apply company ownership in the database query, not after fetching.
3. Set ownership server-side on every create.
4. Check ownership before update, delete, approve, delegate or escalate.
5. Resolve people (approvers, assignees and delegates) from the same company.
6. For shared projects, authorize the target project/task, never the module as a
   whole.
7. Platform Admin endpoints must use the separate Platform Admin guard and must
   not reuse a company user as a platform identity.

## Release gate

For every migrated module, test with two companies and verify list, detail,
search, export, dashboard count, approval and direct-ID access. A module is not
tenant-ready until all eight paths are isolated.
