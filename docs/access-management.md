# Identity and access management (SEC-4, SEC-5, SEC-6)

## Roles (least privilege)

| Role | Who | Azure role(s) | Scope | Can | Cannot |
|---|---|---|---|---|---|
| Administrator | Ivan Vakal (only **Owner**) | Owner | Subscription | Everything, including governance | — |
| Deployer (pipeline) | `id-ridgeline-github-cus-01` (managed identity, GitHub OIDC) | Contributor + Role Based Access Control Administrator **with condition** | Subscription | Deploy resources; grant only AcrPull/AcrPush/Key Vault Secrets User/Storage data roles | Grant Owner, Contributor or UAA; create locks, policies or custom roles |
| Operator | `grp-ridgeline-operators` | **Ridgeline Operator** (custom) + read | `rg-ridgeline-prod-cus-01` | Restart apps and DB, activate/deactivate revisions, shift traffic (rollback), manage alerts, query logs | Change network, Key Vault, identity, delete resources |
| Auditor | `grp-ridgeline-auditors` | Reader, Log Analytics Reader; Security Reader | Prod RG; subscription (security) | Read configuration, logs and Defender findings | Change anything |

Applications use managed identities only:

| Identity | Role | Scope |
|---|---|---|
| `id-ridgeline-web-prod-cus-01` (storefront) | AcrPull, Key Vault Secrets User, Storage Blob Data Reader | ACR, Key Vault, static storage |
| `func-ridgeline-api-prod-cus-01` (system) | Entra admin of PostgreSQL; Storage Blob Data Contributor | DB; DR export storage |

## MFA (SEC-4)

The subscription lives in the southern.edu Microsoft Entra tenant, where MFA is enforced for every human
sign-in by the university's Conditional Access policy; the only human with access is the Owner. Evidence:
Entra sign-in log entry showing "Multifactor authentication: satisfied" for the Owner account.

## Provisioning (joiner / mover / leaver)

1. **Request:** a change request (docs/change-records) names the person, the role and the business reason.
2. **Approve:** the Administrator approves; access is granted by adding the person to the matching group, never
   by assigning a role directly to the user.
3. **Provision:** `az ad group member add -g grp-ridgeline-<role> --member-id <objectId>`.
4. **Review:** at the end of each operating week the Administrator runs
   `az role assignment list --all --query "[?contains(scope,'ridgeline')]" -o table` and the group member lists.
5. **Deprovision (leaver or role change):** remove the group membership the same day
   (`az ad group member remove ...`), confirm with `az role assignment list --assignee <id> --all` that no access
   remains, and record the removal in the change log. If the person ever held secrets, rotate them
   (`az deployment ... infra` rotates `session-secret`).
6. **Pipeline identity:** removed by deleting its federated credential, which instantly stops GitHub from signing in.
