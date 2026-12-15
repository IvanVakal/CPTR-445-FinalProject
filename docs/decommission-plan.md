# Decommissioning plan (OPS-10)

When: after the Milestone 4 demo and grading, under one change request (CR-DECOM). Owner: Ivan Vakal (only Owner).
Goal: no customer data left behind, no access left behind, no cost left behind — and proof of each.

**Before you start (another engineer can run this plan):** sign in with `az login` as the subscription Owner (MFA),
`gh auth login` with admin rights on the repository, then `source scripts/env.sh prod`. Open a change record
(CR-DECOM) from `docs/change-records/TEMPLATE.md`. Do the sections in order: **1 → 2 → 3 → 4**. The order matters:
data is saved before anything is deleted (1); the pipeline's access is removed before resources (2), so a push
cannot recreate what you delete; locks come off just before the groups are deleted (3); the budget and activity-log
setting go last because they watch the teardown. Expected time: about 1 hour of work, plus the 7-day Key Vault
purge wait and the optional 30-day hold on the final export.

## 1. Data retention (before anything is deleted)

| Data | Class (SEC-1) | Decision | How |
|---|---|---|---|
| Customers, orders | Confidential | **Delete.** Test data only; nothing to keep. One final export is kept 30 days in case grading needs it, then deleted. | Wait for the next hourly export in `stridgelinedrwus301/db-exports`; set its blob to expire in 30 days. |
| Product catalog, images | Public | Kept in Git (`app/storefront/static-content`, seed in `app/api/src/db.js`). | Nothing in Azure to keep. |
| Logs, metrics, alerts | Internal | Delete with the workspace. Evidence already exported to `evidence/` in the repo. | Run the evidence scripts one last time. |
| Code, IaC, docs, evidence | Internal | **Keep** in GitHub (archive the repo, read-only). | `gh repo archive IvanVakal/CPTR-445-FinalProject` |
| Key Vault secret | Restricted | Destroyed with the vault (soft-delete, then purge after the 7-day retention). | Section 3, step 6. |

## 2. Account and access removal

1. Delete the pipeline's GitHub OIDC trust first, so nothing can redeploy:
   `az identity federated-credential delete -g rg-ridgeline-prod-cus-01 --identity-name id-ridgeline-github-cus-01 -n github-main` (and `-n github-main-immutable`).
2. Remove GitHub Actions secrets and variables, then disable the workflows:
   ```bash
   for s in ALERT_EMAIL AZURE_CLIENT_ID AZURE_SUBSCRIPTION_ID AZURE_TENANT_ID DB_ADMIN_UPN; do gh secret delete "$s"; done
   for v in DB_ADMIN_OBJECT_ID PIPELINE_PRINCIPAL_ID; do gh variable delete "$v"; done
   for w in ci-cd.yml dr-failover.yml rollback.yml synthetic-traffic.yml; do gh workflow disable "$w"; done
   ```
3. Remove subscription-scope role assignments of the pipeline identity (Contributor, RBAC Administrator) and the auditors' Security Reader. The IDs are looked up, not stored in the repo:
   ```bash
   SUB=$(az account show --query id -o tsv)
   PID=$(az identity show -g rg-ridgeline-prod-cus-01 -n id-ridgeline-github-cus-01 --query principalId -o tsv)
   az role assignment delete --assignee "$PID" --scope "/subscriptions/$SUB"
   AUD=$(az ad group show -g grp-ridgeline-auditors --query id -o tsv)
   az role assignment delete --assignee "$AUD" --role "Security Reader" --scope "/subscriptions/$SUB"
   ```
4. Remove the Entra groups `grp-ridgeline-operators` and `grp-ridgeline-auditors` (`az ad group delete`). Check: `az role assignment list --all --query "[?contains(scope,'ridgeline')]"` returns nothing.
5. Delete the custom role *Ridgeline Operator* (after its assignments are gone): `az role definition delete -n "Ridgeline Operator"`.
6. Delete the four `pa-inherit-tag-ifmissing-*` policy assignments (CR-013) and their Tag Contributor role assignments (leave `sys.regionrestriction` and `SecurityCenterBuiltIn`: they belong to Azure for Students and Defender, not this project); delete budget `budget-ridgeline-capstone` last (it guards the teardown itself).

## 3. Resource deletion order

| Step | Action | Why this order |
|---|---|---|
| 1 | Stop traffic: disable the availability test, deactivate the web revision | No alerts storm, no new orders |
| 2 | Remove the locks (SEC-7). They sit on the database and Key Vault, not on the group, so delete them by ID: `for id in $(az lock list -g rg-ridgeline-prod-cus-01 --query "[].id" -o tsv); do az lock delete --ids "$id"; done` | Locks block deletion by design (a group delete is refused while they exist, as found in CR-DECOM) |
| 3 | `az group delete -n rg-ridgeline-dr-wus3-01` (after the final export's 30-day hold, or immediately if not needed) | Holds the last copy of customer data |
| 4 | `az group delete -n rg-ridgeline-prod-cus-01` | Deletes app, API, database, storage, ACR, workspace, alerts, identities; the Container Apps infrastructure group `rg-ridgeline-caeinfra-prod-cus-01` is removed with the environment |
| 5 | Delete the subscription activity-log diagnostic setting `diag-activitylog-to-log-ridgeline` | It points at the deleted workspace |
| 6 | Purge soft-deleted Key Vaults after their retention: `az keyvault purge -n kv-ridgeline-prod-cus` (purge protection: possible only after 7 days) | Secrets are gone for good |
| 7 | Run `scripts/evidence/hygiene-audit.sh 1` and remove anything it still lists for this project (the empty `Ridgeline_Outfitters` group was already removed under CR-014) | Clean subscription |

## 4. Verification (attach as evidence)

- `az resource list --query "[?tags.Project=='ridgeline-capstone']"` → empty.
- `az role assignment list --all --query "[?contains(scope,'ridgeline')]"` → empty; groups and custom role gone.
- `az keyvault list-deleted` → no `kv-ridgeline-*` after the purge date.
- Cost Management, grouped by the `Project` tag, shows $0.00 for the two days after deletion (data lags ~24 h).
- GitHub repo archived; secrets list empty.
