# Milestone 4 demo run sheet (20 min + Q&A)

> **As presented on 2026-12-08:** about 10 minutes, in this order: slides → live website → Azure portal → GitHub. The instructor asked for the real problems and fixes instead of a planned fault, so the live fault fix below (CR-015) was cancelled. Questions: "Show the Bicep" and "How long did the project take?" (answers in the Milestone 4 report, section C). The plan below is kept for reference.

Site: https://ca-ridgeline-web-prod-cus.ashyplant-86e7e949.centralus.azurecontainerapps.io
Repo: https://github.com/IvanVakal/CPTR-445-FinalProject

## The night before / 30 minutes before

- [ ] `az login` (MFA) in the terminal, then `cd CPTR-445-FinalProject && source scripts/env.sh prod`
- [ ] Browser tabs, signed in, in this order:
  1. Slides
  2. The site (home page) and a second tab on `/health/deep`
  3. Azure portal → `rg-ridgeline-prod-cus-01` → Resource visualizer (or the architecture diagram slide)
  4. GitHub → Actions → the latest green `ci-cd` run (run 46901541322, v1.2.0)
  5. Azure portal → Log Analytics `log-ridgeline-prod-cus-01` → Workbooks → the Ridgeline dashboard
  6. Azure portal → Cost Management → Cost analysis grouped by tag `CostCenter`
  7. Azure portal → `nsg-data-prod-cus` → Inbound security rules
- [ ] Terminal font large; two terminal tabs (one for the fault script, one for diagnosis)
- [ ] `curl -s $SITE/health/deep` returns `db: ok` (if not, use runbook entry 1–3 before the demo)
- [ ] Rehearse the fault once if possible (`inject` → `watch` → `fix`, about 3 minutes)

## Timing

| Min | Section | What to show | Say (requirement IDs) |
|---|---|---|---|
| 0–2 | Client problem | Title + "what Ridgeline needed" slide | Availability during spikes, protect customer data, survive a region loss, ≤ $50 |
| 2–5 | Architecture | Diagram slide | WAF sidecar (NET-7) → Container Apps 2–5 replicas (ARC-2, ARC-5) → Functions API → PostgreSQL private only (ARC-3); 3 subnets, default-deny NSGs (NET-1/2); no passwords: managed identities + Key Vault (SEC-3); DR in West US 3, cold (ARC-6, BCD-3) |
| 5–8 | Live system | Site: home → search "jacket" → product → cart → place an order; then `/health/deep` | Version in footer and `/health` (AUT-7); `/health/deep` proves all three tiers |
| 8–10 | Automation | GitHub Actions run: test → infra → build+scan → staging revision → smoke gate → 100 % traffic | Everything from Git (AUT-1/2); blue-green with smoke gate (AUT-3/4); rollback workflow (AUT-6) |
| 10–15 | **Live fault fix** | See script below | CompTIA method, runbook entry 2, change record CR-015, recovery time |
| 15–17 | Operations | Dashboard; alerts; cost by CostCenter | Week result: 1,977/1,977 availability tests passed = 100 % vs 99.5 % SLA (OPS-7); load test and autoscale 2→5 (OPS-4); $16.5 of $50 (OPS-6); 15 change records (OPS-8) |
| 17–19 | Hygiene + decommission | Audit slide: before/after | OPS-9: CR-014 removed unused rule, orphaned role assignments, empty group, 12 old images; retention 30 d + archive. OPS-10: order 1 data → 2 access → 3 resources → 4 proof |
| 19–20 | Lessons | Lessons slide | DR drill found 3 gaps a template review never would; tag policy bug; classic tables |

## Live fault fix script (5 minutes)

Tell the reviewer first: "I'll break the network path between the API and the database, the way a bad firewall
change would, and fix it with my runbook. This is change record CR-015."

| Step (CompTIA) | Do | Say |
|---|---|---|
| — | `scripts/demo-fault.sh inject` then `scripts/demo-fault.sh watch` | "Fault is in: someone changed my database firewall rule." (Rehearsal: site failed within 10 s.) |
| 1. Identify the problem | Reload a product page (error page); `/health` 200 but `/health/deep` 503 | "Web tier is up, the API or database is not. Scope: every page that needs data." |
| 2. Theory | — | "Database stopped, network blocked, or DNS. Check the cheapest first." |
| 3. Test the theory | `az postgres flexible-server show -g $RG -n psql-ridgeline-prod-cus-01 --query state -o tsv` → `Ready` | "Not stopped, so not runbook entry 1." |
|  | `az network nsg rule list -g $RG --nsg-name nsg-data-prod-cus -o table` | "Allow-Postgres-From-App now says **Deny**. My port audit (NET-4) says Allow 5432 from the app subnet. Root cause: a firewall change, not the database." |
| 4. Plan | — | "Set the rule back to Allow; back-out is a Bicep redeploy, which restores the known-good rule set." |
| 5. Implement | `scripts/demo-fault.sh fix` | — |
| 6. Verify | Script polls until `/health/deep` = 200; reload product page | "Recovered. Outage was N min N s from injection (script prints it)." |
| 7. Document | `az monitor activity-log list -g $RG --offset 30m --query "[?contains(operationName.value,'securityRules')].{t:eventTimestamp,op:operationName.localizedValue,status:status.value,who:caller}" -o table` (who and when; it lags a few minutes, so show it last); open `docs/change-records/CR-015.md`, fill in times | "The activity log gives who and when for the timeline (TRB-2). Lesson: a policy could block NSG changes outside the pipeline." |

If it does not recover in 2 minutes: `scripts/deploy.sh prod infra` (restores all rules from Bicep, ~5 min) —
keep talking through the operations slide meanwhile.

## Likely questions (short answers)

- **Why Container Apps and not VMs?** PaaS: built-in load balancing and autoscale 2–5, no OS to patch (AUT-5 provider duty), no management ports or bastion. Rejected: VMs behind a Load Balancer (patching, ports, bastion cost).
- **Why a cold DR site?** RTO target 4 h; a cold site costs almost nothing until it is needed, while warm means a standby database running all month, the biggest line in the budget. Drill proved 15 min 46 s.
- **RPO 1 h — how?** Hourly export of the database to a storage account in West US 3; the drill lost exactly one order (#7) placed after the last export (measured RPO 49 min 22 s).
- **Composite SLA?** Services in series multiply: Container Apps 99.95 × Functions 99.95 × PostgreSQL 99.9 × Storage 99.9 × Key Vault 99.99 ≈ **99.69 %**; internal SLA committed **99.5 %/month**; measured 100 % for the week.
- **Where are the secrets?** None in code; managed identities everywhere, Entra-only DB auth, Key Vault for the session secret, OIDC for GitHub.
- **Why a WAF sidecar instead of Application Gateway WAF?** Application Gateway ≈ $250+/month breaks the budget; NGINX + ModSecurity + OWASP CRS in blocking mode in every replica.
- **What would you do differently?** Rehearse DR monthly from day 1; build log tables as DCR-based; put the tag policy under test (CR-013); keep one "always ready" API instance to remove cold starts.
- **Why `/health` and `/health/deep`?** `/health` = the web container is running (no API or database call). Used by the Container Apps probes (liveness on the storefront restarts a stuck container; readiness on the WAF sidecar takes a replica out of rotation) and by the availability test (3 US locations, every 15 min, 1,977/1,977). `/health/deep` = web → API → database all work. Used by the pipeline's smoke gate before traffic moves to a new release, and by hand when troubleshooting or after a DR failover. Probes never use it, so a database outage cannot make Azure restart healthy web replicas.
- **Isn't `/health/deep` open to anyone?** Yes; it shows the version and opens a database connection on each call. In production: remove the version from the public response, require a secret header that only the pipeline sends, and rate-limit the path at the WAF.
- **Cost?** $16.5 spent of $50 for the whole project (budget alerts at 50/80/100 %).
