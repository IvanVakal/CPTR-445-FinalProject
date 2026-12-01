# Business continuity plan (BCD-7)

**Scope:** loss of the Central US region, or loss/corruption of the production database.
**Targets (BCD-1):** whole service RPO 1 h, RTO 4 h (web/API RTO 2 h; database RPO 1 h regional, ≈ 5 min in-region).

## Roles and contact paths

| Role | Person | Responsibilities | Contact path (in order) |
|---|---|---|---|
| Incident Commander (IC) | Ivan Vakal (cloud engineer) | Declares the incident and the disaster, owns every decision point below | Azure Monitor alert e-mail → phone/SMS → Teams |
| Technical recovery | Ivan Vakal | Runs the failover/restore steps, records times | — |
| Communications | Ivan Vakal, on behalf of Ridgeline | Updates the client and customers every 30 min | E-mail to Ridgeline owner; banner on the site |
| Client decision-maker | Ridgeline Outfitters owner (fictional) | Approves failover cost and customer messaging | Phone first, then e-mail |
| Provider | Microsoft Azure | Platform status and ETA | Azure Service Health (alerts to the workspace), status.azure.com, support case from the portal |

If the IC cannot be reached within 15 min, the course instructor (acting operator) may follow this plan.

## Decision points

| # | Decision | Rule |
|---|---|---|
| D1 | Is this an incident? | Any Sev-1 alert (availability or 5xx) lasting 5 min → open an incident, start the timeline. |
| D2 | Fix in place or restore? | If the runbook (docs/runbook.md) fixes it within 30 min → fix in place. Data deleted or corrupted → **point-in-time restore** (D4). |
| D3 | Declare a disaster and fail over to West US 3? | Central US outage confirmed by Azure Service Health **and** Microsoft gives no recovery ETA under 2 h, **or** 60 min have passed without service. Failing over later than T+2 h would miss the 4-h RTO. |
| D4 | Which restore point? | In-region: the newest point before the corruption (PITR, 5-min granularity). Regional loss: newest hourly export in `stridgelinedrwus301`. |
| D5 | Return to primary? | Central US healthy for 24 h **and** a quiet period agreed with the client. |

## Failover to West US 3 (cold site)

1. IC records **T0** (time of failure) and declares the disaster (D3); notify the client.
2. GitHub → Actions → **dr-failover** → Run workflow → `FAILOVER`. It deploys `rg-ridgeline-dr-wus3-01`
   (VNet 10.20.0.0/16, NSGs, Key Vault, ACR, PostgreSQL, Functions, Container Apps), rebuilds the images from
   source, and the API restores the newest export from `stridgelinedrwus301` on first start.
3. Check the API log line `dr-restore complete blob=... exportedAt=...`; data loss (RPO) = T0 − exportedAt.
4. Run `scripts/smoke-test.sh https://<dr fqdn> <version>`.
5. Point customers at the DR site: change the public CNAME to the DR FQDN (TTL 300 s) and bind the certificate
   (runbook entry 4); until then the DR `*.azurecontainerapps.io` address works.
6. Static images: served from the copy uploaded from Git by the release (GRS failover of the primary account is
   only needed if images were changed outside Git).
7. IC records **T1** (service restored); RTO = T1 − T0. Notify the client.

## Return to primary (failback)

1. Confirm Central US is healthy (D5) and freeze writes: put the DR site in maintenance by scaling the API to 0
   (`az functionapp stop -g rg-ridgeline-dr-wus3-01 -n func-ridgeline-api-dr-wus3-01`).
2. Take a final export from the DR database (temporarily set `EXPORT_ENABLED=true` on the DR Function App and run
   `dbExport`), so orders taken during the disaster are kept.
3. Restore that export into the primary: set `RESTORE_ON_EMPTY=true` on the primary Function App against an empty
   or rebuilt primary database (or a fresh server from `scripts/deploy.sh prod infra`), then restart it.
4. Run `scripts/deploy.sh prod infra`, smoke-test production, switch the CNAME back, wait one TTL.
5. Delete the DR workload (keep `stridgelinedrwus301`):
   `az group delete` is **not** used because the export account lives in the same group — delete the DR
   resources individually or redeploy the group with the export account only.
6. Write the post-incident report; update this plan with lessons learned.

## Point-in-time restore (in region)

1. `az postgres flexible-server restore -g rg-ridgeline-prod-cus-01 -n psql-ridgeline-prod-cus-01-pitr --source-server psql-ridgeline-prod-cus-01 --restore-time <UTC>`
2. Point the API at it: `az functionapp config appsettings set -g rg-ridgeline-prod-cus-01 -n func-ridgeline-api-prod-cus-01 --settings PGHOST=psql-ridgeline-prod-cus-01-pitr.postgres.database.azure.com`
3. Verify with `/health/deep` and the order count; keep the original server for 7 days, then delete it under a change request.

## Findings from the 2026-12-01 drill (all three fixed the same night — CR-009; failover then succeeded in 15 min 46 s)

1. **Container Apps environment limit.** Azure for Students allows one Container Apps environment per subscription;
   production uses it, so the cold site cannot create its web tier (`MaxNumberOfGlobalEnvironmentsInSubExceeded`).
   Fix: host the DR web tier on App Service for Containers (B1) in West US 3, or use a separate DR subscription.
2. **DR database SKU.** `Standard_B1ms` was rejected in West US 3 for this subscription although `list-skus` shows it.
   Fix: test-create the DR SKU in advance; parameterize the SKU per region (fallback B2s / D2s_v3).
3. **Export freshness.** Before a planned drill or failback, check the newest blob in `db-exports` directly (logs arrive minutes late); avoid restarting the API at :00.
   Add an alert when the newest export is older than 70 minutes.

Resolution: (1) DR web tier now runs on App Service for Containers (`webHosting=appservice`); (2) DR database uses
General Purpose `Standard_D2ds_v5`; (3) the failover workflow re-authenticates before each long step.
Measured on attempt 4: RTO 15 min 46 s (target 4 h), RPO 49 min 22 s (target 1 h).
