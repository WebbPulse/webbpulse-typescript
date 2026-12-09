---
'@webbpulse/tenancy': minor
---

Org deletion (PLAT-315): the public `ERASURE_COMMITMENT`, the `OrgDeletionReceipt` type with its boundary validator `parseOrgDeletionReceipt`, `deleteOrg(client, orgId)` for `DELETE /orgs/{org_id}`, and `DeleteOrgDialog` in `@webbpulse/tenancy/react`, which renders only for `org:delete`, requires typing the org slug, states the commitment and then shows the receipt.
