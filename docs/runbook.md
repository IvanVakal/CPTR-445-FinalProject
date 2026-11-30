# Operations runbook (TRB-4)

Environment: `rg-ridgeline-prod-cus-01` (Central US). Set up a shell first:

```bash
source scripts/env.sh prod   # sets RG, APP, FUNC, ACR, ST ...
FQDN=$(az containerapp show -g $RG -n $APP --query properties.configuration.ingress.fqdn -o tsv)
```

First look for **any** incident: `curl -s https://$FQDN/health/deep` tells you which tier is broken
(storefront answers → API answers → database answers). Then run the correlated timeline in
`docs/kql/incidents.kql`. Every fix in production is logged as a change request (TRB-5, OPS-8);
emergency fixes may be approved after the fact within 24 h.

---

## 1. Database stopped or unreachable

| | |
|---|---|
| **Symptoms** | Site shows "We are having trouble right now" (503); `/health` OK but `/health/deep` 503; `alert-api-errors` and `alert-web-5xx` fire; FunctionAppLogs: `api error ... timeout` / `ECONNREFUSED` / `Connection terminated`. |
| **Checks** | `az postgres flexible-server show -g $RG -n psql-ridgeline-prod-cus-01 --query "{state:state,ha:highAvailability.mode}"` (expect `Ready`)<br>`az monitor activity-log list -g $RG --offset 2h --query "[?contains(operationName.value,'flexibleServers')].{t:eventTimestamp,op:operationName.value,who:caller}" -o table` (who stopped/changed it)<br>DB metrics `is_db_alive`, `active_connections` in the workspace. |
| **Fix** | Stopped: `az postgres flexible-server start -g $RG -n psql-ridgeline-prod-cus-01` (≈ 3–5 min). Then `curl https://$FQDN/health/deep`. If the server is Ready but unreachable, continue with entry 2 (network) or 3 (DNS). |

## 2. Blocked port (NSG rule changed)

| | |
|---|---|
| **Symptoms** | Same as entry 1 but the server state is `Ready`; FunctionAppLogs show connect **timeouts** (not auth errors). Or the whole site times out if `nsg-web` blocks 443. |
| **Checks** | `az network nsg rule list -g $RG --nsg-name nsg-data-prod-cus -o table` and compare with the port audit (NET-4): `Allow-Postgres-From-App 100 10.10.11.0/24 → 5432`, `Deny-All-Inbound 4096`.<br>Same for `nsg-web-prod-cus` (443/80 from Internet) and `nsg-app-prod-cus`.<br>`AzureDiagnostics | where Category == "NetworkSecurityGroupRuleCounter"` shows which rule is matching.<br>From outside: `nmap -Pn -p 80,443,22,3389 $FQDN` (expect 80/443 open, 22/3389 filtered). |
| **Fix** | Re-apply the known-good rule set from code: `scripts/deploy.sh prod infra` (Bicep restores every rule, ≈ 5 min), or for speed `az network nsg rule delete/create` for the single rule, then redeploy so code and portal match. |

## 3. Stale or broken DNS (private DNS link, record or custom domain)

| | |
|---|---|
| **Symptoms** | API logs `getaddrinfo ENOTFOUND psql-ridgeline-prod-cus-01.postgres.database.azure.com` or the server resolves to a **public** address; or customers using the custom domain reach an old/DR address. |
| **Checks** | `az network private-dns link vnet list -g $RG -z ridgeline-prod-cus.private.postgres.database.azure.com -o table` (link must exist)<br>`az network private-dns record-set a list -g $RG -z ridgeline-prod-cus.private.postgres.database.azure.com -o table` (A record → 10.10.12.x)<br>`nslookup <custom-domain>` / `dig +short CNAME <custom-domain>` must return `$FQDN`; check the TTL. |
| **Fix** | Missing link/record: `scripts/deploy.sh prod infra` re-creates them; restart the Function App (`az functionapp restart -g $RG -n $FUNC`) to drop cached lookups. Stale public record: update the CNAME to `$FQDN`; wait one TTL (300 s); verify with `dig @8.8.8.8`. |

## 4. Expired, missing or invalid TLS certificate

| | |
|---|---|
| **Symptoms** | Browsers show a certificate warning; availability test fails with SSL error; `alert-availability` fires (it also fires **14 days before expiry**). |
| **Checks** | `echo | openssl s_client -connect <host>:443 -servername <host> 2>/dev/null | openssl x509 -noout -subject -issuer -dates`<br>`az containerapp env certificate list -g $RG -n $CAE -o table` (managed certificate state)<br>`az containerapp hostname list -g $RG -n $APP -o table` (binding type must be `SniEnabled`). |
| **Fix** | Managed certificates renew automatically **only if the validation CNAME/TXT records still exist** — restore the `asuid.<host>` TXT and the CNAME, then `az containerapp hostname bind -g $RG -n $APP --hostname <host> --environment $CAE --validation-method CNAME`. The `*.azurecontainerapps.io` default name is always valid and can be given to customers as a fallback. |

## 5. Managed identity lost a permission (role assignment removed)

| | |
|---|---|
| **Symptoms** | Product images missing (`/static/*` 503, log `AuthorizationPermissionMismatch`); or a new revision never starts (`Failed to provision revision ... unable to pull image` / Key Vault secret error); or API logs `password authentication failed`/token errors. |
| **Checks** | `az role assignment list --assignee $(az identity show -g $RG -n id-ridgeline-web-prod-cus-01 --query principalId -o tsv) --all -o table` (expect AcrPull, Key Vault Secrets User, Storage Blob Data Reader)<br>`az containerapp revision list -g $RG -n $APP -o table` (health/running state)<br>`ContainerAppSystemLogs_CL | where Reason_s has_any ("Failed","Error")`. |
| **Fix** | `scripts/deploy.sh prod infra` re-creates every role assignment (they are in code). Wait ≈ 5 min for RBAC propagation, then restart the revision: `az containerapp revision restart -g $RG -n $APP --revision <name>`. |

## 6. Bad release or WAF false positive

| | |
|---|---|
| **Symptoms** | Errors start right after a pipeline run; or legitimate requests get **403** and `alert-waf-blocks` fires. |
| **Checks** | `az containerapp ingress traffic show -g $RG -n $APP` (which revision is live, since when)<br>`ContainerAppConsoleLogs_CL | where ContainerName_s == "nginx-waf" and Log_s has "ModSecurity"` → note the rule `id` and `uri`<br>`curl -I https://$FQDN/` header `X-App-Version`. |
| **Fix** | Run the **rollback** workflow (or `scripts/rollback.sh prod`), ≈ 1–2 min. For a confirmed false positive, add a narrow rule exclusion in `app/waf` and release through the pipeline — never turn the WAF off. |

## 7. Capacity or quota limit (scale ceiling, burst credits)

| | |
|---|---|
| **Symptoms** | Slow pages and 5xx only under load; replica count stuck at 5; `alert-db-cpu` fires; DB `cpu_credits_remaining` near 0. |
| **Checks** | `az containerapp replica list -g $RG -n $APP --query "length(@)"`; metrics `Replicas`, `Requests`; DB `cpu_percent`, `cpu_credits_remaining`; `az quota usage list` / portal Quotas for Container Apps cores in Central US. |
| **Fix** | Short term: raise `maxReplicas` in `webapp.bicep` and release; scale the database B1ms → B2s (`az postgres flexible-server update --sku-name Standard_B2s --tier Burstable`, ≈ 5 min with a restart) under an emergency change. Request a quota increase if the regional core limit is hit. |
