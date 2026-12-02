const fs = require('fs');
const L = require('./lib');
const { p, h1, h2, h3, bullet, num, table, code, evidence, note, image, build } = L;

const REPO = require('path').resolve(__dirname, '..');
const R = (f) => fs.readFileSync(`${REPO}/${f}`, 'utf8');
const D = JSON.parse(fs.readFileSync(`${__dirname}/m3-data.json`, 'utf8')); // measured values filled in after the drill
const GH = 'https://github.com/IvanVakal/CPTR-445-FinalProject';

const c = [];
const add = (...x) => x.flat(Infinity).forEach((y) => c.push(y));

add(
  new L.Paragraph({ children: [L.t('Milestone 3: Operations', { size: 40, bold: true, color: '24452F' })], spacing: { after: 60 } }),
  p('CPTR 445 Capstone · Ridgeline Outfitters on Microsoft Azure', { size: 24 }),
  p(`Student: Ivan Vakal · Date: December 1, 2026 · Data as of ${D.asOf}`),
  p('Deliverables in this document: (A) Operations log, OPS-1 to OPS-8; (B) DR drill report, BCD-5 and BCD-7; (C) Incident reports and runbook, TRB-1 to TRB-5.'),
);

add(h1('Status of the Operating Period'),
  p(`Production went live with release v1.0.0 on **2026-11-30 at 22:21 UTC**. At the time of writing the system has run for **${D.hoursLive} hours**. The project asks for at least one week of operation and a 48-hour baseline, so some sections report preliminary data and say so. The table shows what is final and what is still being collected.`),
  table([
    ['Item', 'Status at submission', 'Completes'],
    ['Central logging (OPS-1), alerts (OPS-3), autoscale test (OPS-4), dashboard (OPS-5), budget (OPS-6), change records (OPS-8)', 'Complete, with evidence', '—'],
    ['48-hour baseline (OPS-2)', `Preliminary: ${D.hoursLive} h of data`, '2026-12-02 22:21 UTC'],
    ['Uptime vs SLA (OPS-7)', `Measured for ${D.hoursLive} h`, 'End of operating week, 2026-12-07'],
    ['Showback by CostCenter (OPS-6)', 'Budget and query in place; Azure cost data lags 8–24 h', 'Re-run `scripts/evidence/cost-showback.sh` on 2026-12-02'],
    ['DR drill (BCD-5)', 'Complete. Point-in-time restore verified; regional failover to West US 3 succeeded on attempt 4 after fixing three blockers found by the drill (RTO 15 min 46 s, RPO 49 min 22 s)', '—'],
    ['Instructor-injected faults (TRB-1/TRB-2)', `None received yet. ${D.incidents} real incidents found during the build and operation are reported with the same method`, 'Reports added as faults occur'],
  ], [3.2, 2.6, 1.8]),
);

// ============ PART A ============
add(h1('A. Operations Log'));

add(h2('OPS-1: Central Logging'),
  p('Every resource that supports diagnostic settings sends logs and metrics to one workspace, `log-ridgeline-prod-cus-01` (30-day retention, 1 GB/day cap to protect the budget). This includes the West US 3 export account. The **subscription activity log** goes there too (Administrative, Security, ServiceHealth, Alert, Recommendation, Policy, Autoscale, ResourceHealth). All settings are in Bicep, so a rebuilt environment logs the same way.'),
  table([
    ['Source', 'Tables in the workspace', 'Configured in'],
    ['Subscription activity log', 'AzureActivity', 'main.bicep (diag-activitylog-to-log-ridgeline)'],
    ['Container Apps (storefront JSON logs, WAF logs, platform events)', 'ContainerAppConsoleLogs_CL, ContainerAppSystemLogs_CL', 'webapp.bicep (appLogsConfiguration)'],
    ['Container app metrics', 'AzureMetrics', 'webapp.bicep (diag-to-log)'],
    ['Functions API', 'FunctionAppLogs, AzureMetrics, App Insights tables', 'functions.bicep, monitoring.bicep'],
    ['PostgreSQL', 'AzureDiagnostics (PostgreSQL logs), AzureMetrics', 'database.bicep'],
    ['Key Vault, ACR, storage ×3, VNet, NSG ×3', 'AzureDiagnostics, StorageBlobLogs, AzureMetrics', 'each module'],
    ['Availability test', 'AppAvailabilityResults', 'alerts.bicep'],
  ], [2.6, 2.6, 2.2]),
  code(R('evidence/m3/OPS-1_diagnostic-settings.txt').split('\n').filter((l) => !/^-+|^Name |microsoft.insights\/(actiongroups|metricalerts|scheduledqueryrules)|smartDetector|webtests/i.test(l)).map((l) => l.replace(/\/subscriptions\/\S+\/workspaces\//, '.../workspaces/')).join('\n'), 'Diagnostic settings per resource (alert rules omitted)'),
  p('Resources marked "none" have no diagnostic log categories (managed identities, private DNS zones, App Service plan). The temporary drill server `psql-ridgeline-prod-cus-01-pitr` was not wired to the workspace because it existed only for the drill.'),
  evidence('OPS-1', '`evidence/m3/OPS-1_diagnostic-settings.txt` (script `scripts/evidence/collect-ops1.sh`).'),
);

add(h2('OPS-2: Performance Baseline (preliminary)'),
  p(`Window: 2026-11-30 22:21 UTC → ${D.asOf}, **excluding** the load tests (01:44–02:05 and 03:15–03:35 UTC). Source: AzureMetrics and the storefront request log in the workspace. Queries are in \`docs/kql/baseline.kql\`.`),
  (D.baseline ? table([['Metric', 'Average', 'p95', 'Max', 'Normal range (proposed)'], ...D.baseline], [2.2, 1.0, 1.0, 1.0, 2.4]) : table([
    ['Metric', 'Average', 'p95', 'Max', 'Normal range (proposed)'],
    ['Web CPU (cores, per revision)', '0.002', '0.004', '0.055', '< 0.05 cores; spikes on deployments'],
    ['Web memory (working set)', '165 MB', '173 MB', '186 MB', '150–200 MB (limit 1 GiB per replica)'],
    ['Web network in / out per minute', '7.7 KB / 5.7 KB', '16 KB / 10 KB', '66 KB / 114 KB', 'Proportional to requests'],
    ['Web replicas', '2', '2', '3', '2 (min); 3+ only during releases or load'],
    ['DB CPU %', '7.6 %', '11.2 %', '38.9 %', '< 20 %; max seen during deployments/exports'],
    ['DB memory %', '56.3 %', '59.7 %', '61.2 %', '55–62 % (PostgreSQL caches)'],
    ['DB storage %', '12.9 %', '13.2 %', '13.2 %', 'Flat; alert would be > 80 %'],
    ['DB disk IOPS consumed', '0.16 %', '1 %', '11 %', '< 5 %'],
    ['DB active connections', '7.6', '9', '10', '5–12'],
    ['DB CPU credits remaining', '53', '66', '68', 'Must stay > 10 (burstable B1ms)'],
    ['Response time: synthetic test /health', `${D.availAvgMs} ms`, '—', '—', '150–400 ms from 3 US locations'],
    ['Response time: storefront pages (real requests)', 'n = 21', 'p50 67 ms', 'max 4.9 s', 'Too few customer requests yet for a p95; the 4.9 s max is the first request after a cold start'],
  ], [2.2, 1.0, 1.0, 1.0, 2.4])),
  p('**Observations and anomalies.**'),
  bullet('The web tier is almost idle at two replicas. CPU is about 0.4 % of the 0.5 vCPU each replica has, so the capacity plan (2 replicas normal) is generous for current traffic.'),
  bullet('Short database CPU peaks line up with deployments (schema check at API start) and the hourly export, not with customer traffic; outside the load tests the database stays under 20 % CPU.'),
  bullet('Cold starts: the first API request after the Flex instance scales to zero takes about 4–5 s (token + TLS + connection). This is the main latency risk at low traffic. An always-ready instance (about $3/month) would remove it.'),
  bullet('Real customer traffic is too low to give a meaningful response-time p95. The final baseline (after 48 h) will report p50/p95/p99 from `ContainerAppConsoleLogs_CL`, and the dashboard draws that p95 automatically as its baseline line.'),
  evidence('OPS-2', 'KQL in `docs/kql/baseline.kql`; values above from queries run at ' + D.asOf + '.'),
);

add(h2('OPS-3: Alert Rules and Thresholds'),
  p('Six alert rules send e-mail through action group `ag-ridgeline-prod-cus-01`. Four are metric alerts and two are log alerts. All are defined in `infra/modules/alerts.bicep`.'),
  table([
    ['Alert', 'Type', 'Threshold', 'Why this threshold (baseline)', 'Fired?'],
    ['alert-web-5xx-prod-cus (Sev 1)', 'Metric: Requests, statusCodeCategory = 5xx', '> 5 in 5 min', 'Baseline 5xx = 0. Five errors in 5 minutes is never normal but tolerates one-off retries', '**Yes**, 01:48:37 → resolved 02:00:35 (load test). Acted on: CR-007'],
    ['alert-api-errors-prod-cus (Sev 2)', 'Log: FunctionAppLogs Level = Error', '> 3 in 15 min', 'Baseline errors = 0; catches database and export failures that customers may not see', '**Yes**, 01:50:58 (5,522 "remaining connection slots" errors). Acted on: CR-007'],
    ['alert-db-cpu-prod-cus (Sev 2)', 'Metric: cpu_percent avg', '> 80 % for 15 min', 'Baseline avg 7.6 %, p95 11.2 %, max 38.9 %. 80 % sustained means burst credits are being spent and the server is about to slow down', 'No (load-test peak 92.6 % lasted < 15 min)'],
    ['alert-web-restarts-prod-cus (Sev 2)', 'Metric: RestartCount max', '> 0 in 15 min', 'Baseline 0; any restart means a failing probe or crash', 'No'],
    ['alert-waf-blocks-prod-cus (Sev 2)', 'Log: WAF "Access denied" count', '> 20 in 5 min', 'Baseline about 1 block per release (smoke test). 20 in 5 min = an attack or a false positive after a release', 'No'],
    ['alert-availability-prod-cus (Sev 1)', 'Availability test, 3 locations', '2 of 3 locations fail', 'Baseline 100 %. One failing location can be a probe-network problem; two cannot. Also fires if the TLS certificate has fewer than 14 days left', 'No'],
  ], [1.6, 1.4, 1.0, 2.5, 1.6]),
  p('**Alerts fired and were acted on.** During the first load test both error alerts fired within 3 minutes and e-mailed me. The correlated logs showed the root cause, database connection exhaustion. The fix went through change control (CR-007, release v1.1.1), and the re-test shows the result (OPS-4).'),
  code(D.firedAlerts, 'Fired alerts (Azure Monitor alerts, last 24 h)'),
  evidence('OPS-3', '`infra/modules/alerts.bicep`; fired-alert list above (Alerts Management API); alert e-mails in the Owner mailbox.'),
);

add(h2('OPS-4: Autoscaling Under Load'),
  p('Rule (webapp.bicep): **HTTP scaling, 50 concurrent requests per replica, min 2, max 5**. Scale-in happens after the 300-second cooldown. Test tool: `scripts/loadtest.sh` (autocannon, 250 connections, GET /, which reads the catalog from the API and database). Replica count was sampled every 15 s.'),
  table([
    ['Time (UTC)', 'Replicas', 'Event'],
    ['01:45:11', '2', 'Load starts: 250 connections'],
    ['01:45:27', '4', '**Scale-out** after 16 s'],
    ['01:45:43', '5', 'Maximum reached after 32 s; held for the whole test'],
    ['01:50:17', '5', 'Load stops'],
    ['01:56:45', '2', '**Scale-in** to the minimum, 6.5 min after load stopped (5-min cooldown + polling)'],
  ], [1.3, 1, 5]),
  table([
    ['Load test', 'Requests', 'Success (2xx)', 'HTTP 503', 'Timeouts', 'Latency p50 / p97.5', 'Peak DB connections / CPU'],
    ['#1 v1.1.0, 300 s', '63,000', '56,453 (89.6 %)', '5,509', '666', '491 ms / 4.2 s', '44 / 92.6 %'],
    [`#2 v1.1.1, 180 s (after CR-007)`, D.rt.requests, D.rt.ok, D.rt.e503, D.rt.timeouts, D.rt.latency, D.rt.db],
  ], [1.4, 0.9, 1.2, 0.8, 0.8, 1.2, 1.3]),
  p('**Analysis against the capacity plan (ARC-7).** The plan sized the web tier for 50 req/s at peak (3× headroom over the 15 req/s spike). The test drove about **206 req/s**, more than 4× the design target. The web tier scaled exactly as designed. The bottleneck was the **data tier**: the API scaled out and each instance opened up to 5 pooled connections, so a B1ms server (about 47 user connections) ran out of slots. The fix caps the pool (10 instances × 3 = 30 connections) and caches the public catalog for 30 s. ' + D.rt.conclusion),
  bullet('**Capacity plan update:** the limit to watch is database connections, not web CPU. The rule is max API instances × pool size ≤ 35. The next step up is B2s (about 100 connections) or PgBouncer, which is built into Flexible Server on General Purpose tiers.'),
  evidence('OPS-4', '`evidence/ops4-replicas-20261201T0145Z.csv`, `ops4-autocannon-20261201T0145Z.txt`, `ops4-loadtest-console.txt`; re-test files `ops4-*-20261201T0315Z.*`, `ops4-retest-console.txt`.'),
);

add(h2('OPS-5: Dashboard'),
  p('Azure Monitor Workbook **"Ridgeline operations dashboard (prod-cus)"**, deployed by Bicep (`infra/modules/dashboard.bicep`) into `rg-ridgeline-prod-cus-01`. Panels:'),
  bullet('**Health:** availability % from the 3-location synthetic test; alerts fired in the last 7 days (Resource Graph).'),
  bullet('**Performance against the baseline:** storefront p95 response time per 15 min, with the 48-hour baseline p95 calculated by the query and drawn as a second line; requests and 5xx per 15 min; replicas, CPU and memory; database CPU, memory and connections; WAF blocks and API errors.'),
  bullet('**Cost:** month-to-date cost by CostCenter tag from the Cost Management API, next to the $50 budget.'),
  p('The screenshots below were taken on 2026-12-01 at about 08:00 EST with the time range set to the last 24 hours. The workbook opens from the Log Analytics workspace: portal → `log-ridgeline-prod-cus-01` → Workbooks.'),
  image(require('path').join(REPO, 'evidence/m3/OPS-5_dashboard-1.png'), 624, 357),
  p('Figure 1. Availability, storefront p95 response time, requests and 5xx errors, and web replicas, CPU and memory.', { align: L.AlignmentType.CENTER }),
  image(require('path').join(REPO, 'evidence/m3/OPS-5_dashboard-2.png'), 624, 362),
  p('Figure 2. Database CPU, memory and connections; WAF blocks and API errors; alerts fired; month-to-date cost by CostCenter.', { align: L.AlignmentType.CENTER }),
  p('**How to read it.**'),
  bullet('The availability tile shows the number of synthetic test runs in 24 hours (185). All 185 passed, so availability is 100 %, with an average of 211 ms.'),
  bullet('The two spikes at about 20:45 and 22:15 EST (01:45 and 03:15 UTC) are load tests #1 and #2 (OPS-4). They are the two request spikes, the 5xx errors (test #1 only), the DB CPU peak of 92.6 % and the API-error bar. Test #2 after CR-007 has no 5xx errors.'),
  bullet('The p95 line overnight is 4–5 s because almost no shoppers visited: each point is one or two home-page views whose API call most likely woke a Functions instance from zero (Flex Consumption scales to zero when idle). This is a real finding, and it is why the OPS-2 baseline separates page views from health checks.'),
  bullet('The baseline line is not drawn yet because the query computes it from data 1–3 days old, and the site went live on 2026-11-30 at 22:21 UTC. It appears once there is more than a day of history.'),
  bullet('The numbers under each chart legend are the workbook\'s totals for the whole period (for example, replicas 113 is a sum of 15-minute samples), not current values.'),
  evidence('OPS-5', '`infra/modules/dashboard.bicep`; screenshots `evidence/m3/OPS-5_dashboard-1.png` and `OPS-5_dashboard-2.png`.'),
);

add(h2('OPS-6: Budget and Showback'),
  table([
    ['Item', 'Value'],
    ['Budget', '`budget-ridgeline-capstone`, $50, annual grain from 2026-11-01 (covers the whole project), deployed by governance.bicep'],
    ['Alerts', 'Actual cost ≥ 50 % ($25), ≥ 80 % ($40), ≥ 100 % ($50); forecast ≥ 100 %, e-mailed to the Owner'],
    ['Spend so far', `$${D.spend} of $50 (${D.spendPct} %), as reported by the budget`],
    ['Showback', 'Cost grouped by the CostCenter tag: CC-100-Web (storefront, API), CC-200-Data (database, storage), CC-300-Shared (network, Key Vault, ACR, monitoring)'],
  ], [1.3, 5.5]),
  code(D.showback, 'Showback query output (scripts/evidence/cost-showback.sh)'),
  (() => {
    const rows = D.showback.split('\n').map((l) => l.trim().split(/\s+/)).filter((a) => a.length === 3 && /^\d/.test(a[2]));
    const sum = (f) => rows.filter(f).reduce((t, a) => t + Number(a[2]), 0).toFixed(2);
    const prod = sum((a) => a[1] === 'rg-ridgeline-prod-cus-01' || a[1].startsWith('rg-ridgeline-caeinfra') || a[1].startsWith('flex-'));
    const dr = sum((a) => a[1] === 'rg-ridgeline-dr-wus3-01');
    const other = sum((a) => !a[1].startsWith('rg-ridgeline') && !a[1].startsWith('flex-'));
    return p(`**Reading the showback.** Cost Management publishes usage 8–24 hours late, so the table runs about a day behind. Ridgeline so far: **$${prod}** for production (including the Container Apps infrastructure group) and **$${dr}** for the DR drill in West US 3. The remaining $${other} is earlier course labs in other resource groups, which are untagged. The budget figure ($${D.spend}) and the showback total differ slightly because they are refreshed at different times. The expected run-rate from the estimate (ARC-8) is about $1.4/day (database $0.55, Container Apps $0.6, ACR $0.17, other < $0.1), about **$13 for the operating week**, well under $50.`);
  })(),
  p('**Finding, found and fixed (CR-013): the showback put almost everything under CC-300-Shared.** Bicep tags each tier (web and API resources CC-100-Web, database and storage CC-200-Data). But the governance policy assigned the built-in "Inherit a tag from the resource group", which **replaces** a resource\'s tag with the resource group\'s value, and `rg-ridgeline-prod-cus-01` is tagged CC-300-Shared. So every resource in it, including the database and the web app, was reported as shared. The assignments\' display names already said "if missing": the design was right, and the definition ID was wrong. On 2026-12-02 the policy was replaced with "Inherit a tag from the resource group if missing", the old assignments and their Tag Contributor roles were removed, and pipeline run 46901541322 re-applied the tier tags. Verified with `az resource list`: 5 resources CC-100-Web, 3 CC-200-Data, the rest CC-300-Shared. Costs already billed keep the old tag, so the split by tier appears in Cost Management from 2026-12-03 onward.'),
  bullet('**Recommendation to the client:** the ACR registry ($5/month) and the always-on minimum of 2 web replicas are the largest fixed costs after the database. Outside sale periods the web minimum can drop to 1 replica at night with a scheduled scale rule, saving about $6/month.'),
  evidence('OPS-6', '`infra/governance.bicep` (budget), `scripts/evidence/cost-showback.sh`, output above.'),
);

add(h2('OPS-7: Availability vs Internal SLA'),
  table([
    ['Measure', 'Value'],
    ['Test', 'Standard availability test `avail-ridgeline-web-prod-cus`, GET /health, every 15 min from Chicago, San Antonio and San Jose, SSL check on'],
    ['Period', `2026-11-30 22:20 UTC → ${D.asOf} (${D.hoursLive} h)`],
    ['Results', `${D.availOk} of ${D.availRuns} test runs passed`],
    ['Measured availability', `**${D.availPct} %**`],
    ['Internal SLA (BCD-6)', '99.5 % per month (≤ 3.6 h downtime)'],
    ['Result', D.availPct >= 99.5 ? 'Meets the SLA for the measured period' : 'Below SLA, see explanation'],
  ], [1.6, 5.2]),
  p('Changes during the period (three releases, a rollback test, the point-in-time restore switch) caused no failed availability runs, because blue-green releases never take the site down. The load test produced 503 errors on the home page, but `/health` (what the SLA test measures) stayed up. A stricter SLA test should also check `/health/deep` so data-tier failures count as downtime; this is now an improvement item.'),
  evidence('OPS-7', 'AppAvailabilityResults query (docs/kql/baseline.kql, last block).'),
);

add(h2('OPS-8: Change Records'),
  p('Every production change went through a change request with description, risk, action plan, back-out plan and approval. The full records are in `docs/change-records/` in the repository.'),
  table([
    ['CR', 'Change', 'Type / risk', 'Back-out', 'Approved', 'Result'],
    ['CR-001', 'Initial build + release v1.0.0', 'Normal / Low', 'Deactivate revision; no customers yet', '11-30 21:05', 'Success 22:21'],
    ['CR-002', 'Governance: locks, tag policy, budget, operator role', 'Normal / Medium', 'Delete locks, assignments, budget, role (~10 min)', '11-30 21:52', 'Success 21:54'],
    ['CR-003', 'Release v1.1.0 (category filter), blue-green', 'Normal / Low', 'Rollback workflow (66 s)', '12-01 00:25', 'Success 01:42'],
    ['CR-004', 'Fix hourly DR export (INC-001)', 'Normal / Low', 'Previous API package or EXPORT_ENABLED=false', '12-01 01:02', 'Success; first export 03:00'],
    ['CR-005', 'Repair web app Failed state; stop secret rotation (INC-002)', 'Emergency / Medium', 'Traffic back to v1-0-0-5 (1 min)', '12-01 01:20', 'Success, no downtime'],
    ['CR-006', 'Rollback test (AUT-6)', 'Normal / Low', 'Run rollback in reverse', '12-01 01:41', 'Success (66 s / 80 s)'],
    ['CR-007', 'v1.1.1: DB pool 3 + catalog cache (INC-003)', 'Normal / Low', 'Rollback to v1-1-0-9', '12-01 02:14', 'Success 02:27'],
    ['CR-008', 'DR drill: PITR + temporary API switch; West US 3 failover', 'Normal / Medium', 'Point API back to original server; delete DR resources', '12-01 01:47', 'Success, see Part B'],
    ['CR-009', 'Recovery-site redesign: App Service web tier, D2ds_v5 DB, re-auth in workflow', 'Normal / Low', 'Revert commits; delete DR workload', '12-01 03:25', 'Success: failover 15 min 46 s'],
    ['CR-010', 'Release v1.2.0: storefront redesign and search', 'Normal / Low', 'Rollback workflow to v1.1.1 (≈ 70 s)', '12-01 04:35', 'Success 04:58, 7/7 smoke tests'],
    ['CR-011', 'Release v1.3.0: shipping-address autocomplete (Azure Maps)', 'Normal / Low', 'Rollback workflow to v1.2.0; remove Maps block', '12-01 13:55', 'Withdrawn: blocked twice before release; nothing deployed'],
    ['CR-012', 'Synthetic shopper traffic workflow (GitHub Actions)', 'Standard / Low', 'Disable the workflow', '12-01 (retroactive)', 'Success; unplanned redeploy of v1.2.0 (v1-2-0-16)'],
    ['CR-013', 'Tag policy "inherit if missing": restore per-tier CostCenter showback', 'Normal / Low', 'Redeploy previous governance.bicep', '12-02 14:15', 'Success 14:40; tags verified'],
  ], [0.7, 2.2, 1.0, 1.7, 0.9, 1.2]),
  p('**Process notes.** CR-005 was an emergency change: the pipeline was blocked, and I approved it at the time of action and documented it afterwards. One commit (the first v1.1.1 push) had a bug and was stopped by the pipeline\'s unit tests before reaching Azure (run 46558843796). This shows the gate working, and the corrected commit went through the same CR.'),
  p('**CR-011, a change that was stopped and withdrawn.** The autocomplete release failed twice at the infrastructure step, both times before anything reached production. Run 46662641861 failed because the pipeline identity\'s RBAC Administrator role is conditioned to an allow-list of roles (SEC-5) and *Azure Maps Data Reader* was not on it. With the Owner\'s approval the role was added and the release re-run. Run 46665803746 then failed on Azure Policy: Azure for Students allows only westus, westus3, centralus, mexicocentral and norwayeast, and Azure Maps accounts exist only in other regions. A free third-party geocoder would have sent customer addresses outside Azure, so the Owner withdrew the change. The code returned to v1.2.0 and the extra role was removed again from the allow-list. Lesson: check the subscription\'s allowed regions against a new service before designing around it.'),
  p('**CR-012, a process gap.** The synthetic-traffic workflow was added from the GitHub web editor without a change record and without `[skip ci]`, so the commit also started the deployment pipeline and redeployed the unchanged v1.2.0 as revision v1-2-0-16. Tests and smoke tests passed and there was no downtime, but it was an unplanned production deployment. The record was written afterwards; the rule is now that any commit to `main` gets a CR first, and non-app commits carry `[skip ci]`.'),
  evidence('OPS-8', '`docs/change-records/CR-001.md` … `CR-012.md`; failed runs 46662641861 and 46665803746 in GitHub Actions.'),
);

// ============ PART B ============
add(h1('B. DR Drill Report (BCD-5)'));
add(p('Two drills were run on 2026-12-01, each with a marker order so that data loss could be measured exactly rather than estimated.'));
add(h2('Drill 1: Point-in-Time Restore (in region)'),
  table([
    ['Step', 'Time (UTC)'],
    ['Marker: order #6 buys 3 bottles; stock 79 → 76', '01:48:2x'],
    ['Restore requested to 01:48:20 (just before the marker)', '01:49:34'],
    ['New server psql-ridgeline-prod-cus-01-pitr Ready', '01:56:42 (**428 s = 7 min 8 s**)'],
    ['API pointed at the restored server + restarted', '02:00:32'],
    ['Restored data verified: stock = **79** (state before the marker)', '02:00:53'],
    ['API pointed back at the original server; stock = 76', '02:01:16'],
  ], [4.2, 2.2]),
  code(R('evidence/BCD-5_pitr.txt').split('\n').filter((l) => /^\[|RESULT|Attempt|^PITR/.test(l)).join('\n'), 'Drill log (evidence/BCD-5_pitr.txt)'),
  p('**Honest note:** the first verification read (01:59:21) still showed 76 because the running API instance had not picked up the changed setting. I marked it inconclusive in the log and repeated the test with an explicit restart, which gave a clean result. The 02:00 hourly export still ran (02:00:01) just before those restarts; its log line reached the workspace several minutes later, which at first made it look missed.'),
);

add(h2('Drill 2: Regional Failover to West US 3 (cold site)'),
  table([
    ['Step', 'Time (UTC)', 'Elapsed'],
    ['Last hourly export written (hourly/2026-12-01T030000Z.json.gz, 6 orders)', '03:00:02', '—'],
    ['Marker: order #7 (1 tent) placed in Central US after the last export', '03:14:42', '—'],
    ...D.dr.steps,
  ], [4.2, 1.2, 1.0]),
  code(D.dr.log, 'Workflow log (dr-failover run ' + D.dr.run + ')'),
);

add(h2('Measured RTO and RPO vs Targets'),
  table([
    ['Scenario', 'Measure', 'Target (BCD-1)', 'Actual', 'Met?'],
    ['Point-in-time restore', 'RTO (restore + verify)', '4 h', '7 min 8 s to a Ready server; 11 min 42 s until verified data was served', 'Yes'],
    ['Point-in-time restore', 'RPO', '≈ 5 min', '0: restored to the exact second chosen (state before order #6)', 'Yes'],
    ['Regional failover', 'RTO', '4 h (web/API 2 h)', D.dr.rto, D.dr.rtoMet],
    ['Regional failover', 'RPO', '1 h', D.dr.rpo, D.dr.rpoMet],
  ], [1.5, 1.3, 1.1, 2.6, 0.6]),
);

add(h2('Gaps, Root Causes and Improvements'),
  table([
    ['Gap found', 'Root cause', 'Improvement', 'Status'],
    ['Off-region export had never run before the drill', 'Bicep string(true) = "True"; code compared with "true". The timer reported success because skipping is not an error', 'Case-insensitive check, log line when skipped, export-age check (below)', '**Applied** (CR-004)'],
    ['Export health was checked from logs that arrive minutes late', 'Log Analytics ingestion delay: the 02:00:01 export line was not yet visible at 02:07, so the export looked missed', 'Check the blob itself (newest file in db-exports) and add an alert "newest export older than 70 min"', 'Procedure updated in BCP; alert = next change'],
    ['RPO can approach 2 h if an export is missed', 'Single hourly job, no catch-up', 'Export every 15 min (the data set is about 1 KB, cost negligible) → RPO ≤ 15 min', 'Recommended'],
    ['First DR request is slow', 'Cold start + restore runs on the first API call', 'Smoke test already warms it; acceptable', 'Accepted'],
    ...D.dr.gaps,
  ], [1.8, 2.2, 2.2, 1.0]),
  evidence('BCD-5', '`evidence/BCD-5_pitr.txt`, `evidence/BCD-5_failover.txt`, GitHub Actions run ' + D.dr.run + ', API log line `dr-restore complete`.'),
);

add(h1('Business Continuity Plan (BCD-7)'),
  p('The full plan is `docs/bcp.md` in the repository. Summary below. Drill 2 followed it: declaration, dr-failover workflow, restore from the newest export, smoke test, and RTO/RPO recorded. The plan was updated with what the drill taught.'),
  h3('Roles and contact paths'),
  table([
    ['Role', 'Who', 'Contact path'],
    ['Incident Commander: declares incident/disaster, owns decisions', 'Ivan Vakal', 'Azure Monitor alert e-mail → phone/SMS → Teams'],
    ['Technical recovery: runs failover/restore, records times', 'Ivan Vakal', '—'],
    ['Communications: updates client and customers every 30 min', 'Ivan Vakal for Ridgeline', 'E-mail to Ridgeline owner; banner on the site'],
    ['Client decision-maker: approves failover cost and messaging', 'Ridgeline owner', 'Phone, then e-mail'],
    ['Provider status', 'Microsoft Azure', 'Service Health alerts in the workspace; status.azure.com; support case'],
    ['Backup operator if the IC is unreachable for 15 min', 'Course instructor (acting operator)', 'Follows this plan and the runbook'],
  ], [2.8, 1.6, 2.6]),
  h3('Decision points'),
  table([
    ['#', 'Decision', 'Rule'],
    ['D1', 'Is this an incident?', 'Any Sev-1 alert lasting 5 min'],
    ['D2', 'Fix in place or restore?', 'Runbook fix within 30 min → fix in place; data deleted or corrupted → point-in-time restore'],
    ['D3', 'Fail over to West US 3?', 'Central US outage confirmed by Service Health with no ETA under 2 h, or 60 min without service. Later than T+2 h would miss the 4-h RTO'],
    ['D4', 'Which restore point?', 'In region: newest point before the corruption. Regional: newest export in stridgelinedrwus301'],
    ['D5', 'Return to primary?', 'Central US healthy for 24 h and a quiet period agreed with the client'],
  ], [0.5, 1.8, 4.6]),
  h3('Failover steps (as run in the drill)'),
  num('Record T0, declare the disaster (D3), notify the client.', 'steps1'),
  num('Run the **dr-failover** workflow (type FAILOVER). It builds the West US 3 environment from the repository (web tier on App Service, database D2ds_v5), rebuilds the images from source, and the API restores the newest export on first start. Measured: 15 min 46 s.', 'steps1'),
  num('Read the API log line `dr-restore complete ... exportedAt=`; RPO = T0 − exportedAt.', 'steps1'),
  num('Smoke-test the DR site (the workflow does this). Point customers at it: update the public CNAME (TTL 300 s); until then the recovery address https://app-ridgeline-web-dr-wus3-01.azurewebsites.net works.', 'steps1'),
  num('Record T1 when the service is restored; RTO = T1 − T0. Notify the client.', 'steps1'),
  h3('Return to primary (failback)'),
  num('Confirm Central US is healthy (D5). Freeze writes on the DR site: `az functionapp stop` on the DR API.', 'steps2'),
  num('Take a final export from the DR database so orders taken during the disaster are kept.', 'steps2'),
  num('Restore that export into the primary (RESTORE_ON_EMPTY on a fresh primary database, or point-in-time plus merge), then `scripts/deploy.sh prod infra`.', 'steps2'),
  num('Smoke-test production, switch the CNAME back, wait one TTL, then delete the DR workload (keep `stridgelinedrwus301`).', 'steps2'),
  num('Write the post-incident report and update this plan.', 'steps2'),
  p('**Updates from the drill:** (1) the recovery web tier runs on App Service, because the subscription allows only one Container Apps environment; (2) the DR database uses General Purpose D2ds_v5, because Burstable is refused in West US 3; (3) the failover workflow signs in again before each long step; (4) before a planned drill or failback, check the newest export blob directly, because logs arrive minutes late; (5) rehearse monthly.'),
  evidence('BCD-7', '`docs/bcp.md`; drill evidence in Part B.'),
);

// ============ PART C ============
add(h1('C. Incident Reports (TRB-1, TRB-2)'));
add(note('No instructor-injected faults had been received at the time of writing. The three incidents below are real faults found while building and operating the system. Each is reported with the full CompTIA troubleshooting method, and instructor-injected faults will be added in the same format.'));

function incident(id, title, rows, timeline, lessons) {
  return [
    h2(`${id}: ${title}`),
    table([['Step (CompTIA)', 'Details'], ...rows], [1.5, 5.3]),
    code(timeline, 'Timeline from correlated logs'),
    p('**Lessons learned / preventive actions:** ' + lessons),
  ];
}

add(incident('INC-001', 'Off-region database export silently skipped every hour', [
  ['1. Identify the problem', 'Preparing the DR drill, no `db-export ok` log line existed and `stridgelinedrwus301/db-exports` was empty, although the `dbExport` timer reported "Succeeded" every hour. Impact: real RPO for a regional loss was unbounded (target 1 h). Question asked: what changed? Nothing; it never worked.'],
  ['2. Theory of probable cause', 'Theories: (a) timer not firing; (b) export throwing an error that is swallowed; (c) the code returns early. Durations of 197 ms with no error log made (c) most likely.'],
  ['3. Test the theory', 'FunctionAppLogs showed `Executing Functions.dbExport (Reason=Timer fired ...)` then `Executed (Succeeded, Duration=197ms)` with nothing in between, ruling out (a) and (b). App settings showed `EXPORT_ENABLED=True` (capital T); the code checks `!== \'true\'`. **Confirmed.**'],
  ['4. Plan of action', 'Fix both sides: Bicep writes lowercase, and the code compares case-insensitively and logs when skipping. Risk low. Change CR-004.'],
  ['5. Implement', 'Commit 4af4d71, released by pipeline run 46552910937 (01:32 UTC).'],
  ['6. Verify full functionality', '03:00:02 `db-export ok blob=hourly/2026-12-01T030000Z.json.gz bytes=1005 ms=1286 rows={orders:6,...}`; the DR drill restored from it.'],
  ['7. Document', 'This report, CR-004, runbook updated.'],
  ['Root cause', 'Bicep `string(bool)` produces "True"/"False", and the application assumed lowercase. The symptom (no export) was hidden because skipping was not logged and the timer status was "Succeeded".'],
], `2026-11-30T23:00:00Z  FunctionAppLogs  Executing Functions.dbExport (Reason=Timer fired)
2026-11-30T23:00:00Z  FunctionAppLogs  Executed Functions.dbExport (Succeeded, Duration≈200ms)   <- no export line
2026-12-01T00:00:00Z  FunctionAppLogs  Executed Functions.dbExport (Succeeded, Id=b7b9c022..., Duration=197ms)
≈2026-12-01T01:00Z    Investigation: az functionapp config appsettings list -> EXPORT_ENABLED=True
2026-12-01T01:00:42Z  GitHub          commit 4af4d71 pushed (CR-004)
2026-12-01T01:32:05Z  Pipeline        API package deployed (run 46552910937)
2026-12-01T03:00:02Z  FunctionAppLogs db-export ok blob=hourly/2026-12-01T030000Z.json.gz rows={"orders":6}`,
'A scheduled job that can skip must log that it skipped. "Succeeded" is not proof of work. Next change: a log alert "newest export older than 70 minutes" so a silent backup failure pages me within an hour.'));

add(incident('INC-002', 'Deployments fail with "revision suffix already exists"; web app stuck in Failed state', [
  ['1. Identify', 'Pipeline runs 46549876531 and 46551566889 failed at the infrastructure stage: `Field template.revisionsuffix is invalid: revision with suffix v1-0-0-5 already exists`. Afterwards the app resource showed provisioningState = Failed (the site kept serving). Even a traffic-only CLI update failed with the same error.'],
  ['2. Theory', '(a) Bicep sends a template that differs from the live one; (b) something outside the template changes on every run, so the platform wants a new revision.'],
  ['3. Test', 'Compared the live template with the Bicep output: identical, which ruled out (a). Looked for values that change every run: the Key Vault `session-secret` was regenerated by `newGuid()` on each infra deployment, and the app references it. **Confirmed** by the fix: after creating a fresh revision and stopping the rotation, a traffic-only update succeeded at once.'],
  ['4. Plan', 'Emergency change CR-005: create revision v1-0-0-5r from the same images, move traffic, deactivate the old one. Code fix: seed the secret only if it does not exist; infra runs leave an existing app untouched.'],
  ['5. Implement', '01:21–01:24 UTC (CLI), commits c1e3ac8 + c06a790.'],
  ['6. Verify', 'App state Succeeded; next pipeline run 46552910937 passed all stages; v1.1.0 released.'],
  ['7. Document', 'CR-005, this report, AUT-1 notes in Milestone 2.'],
  ['Root cause', 'Infrastructure code changed a secret on every run, which is a hidden non-idempotent step.'],
], `2026-12-01T01:01:37Z  ActivityLog  infra-prod-20261201010137 started (run 46549876531)
2026-12-01T01:07:02Z  ActivityLog  Microsoft.App/containerApps write Failed: revision with suffix v1-0-0-5 already exists
2026-12-01T01:13:42Z  ActivityLog  infra-prod-20261201010824 Failed (same error)
2026-12-01T01:19:56Z  ActivityLog  infra-prod-20261201011410 Failed: resource is in a 'Failed' provisioning state
2026-12-01T01:20:xxZ  CLI          az containerapp ingress traffic set -> same suffix error (test of theory)
2026-12-01T01:21:50Z  ContainerApps revision v1-0-0-5r created (same images)
2026-12-01T01:23:xxZ  CLI          traffic-only update succeeded; app state Succeeded
2026-12-01T01:42:00Z  Pipeline     v1.1.0 released (run 46552910937)`,
'Infrastructure code must be idempotent: never generate new secrets or GUIDs on every run. Infra and release now have separate responsibilities. Prevention: the pipeline runs `scripts/deploy.sh prod infra` twice in a row in a test and fails if the second run changes anything (planned).'));

add(incident('INC-003', 'HTTP 503 for 9 % of requests under peak load', [
  ['1. Identify', '`alert-web-5xx-prod-cus` (Sev 1, 01:48:37) and `alert-api-errors-prod-cus` (Sev 2, 01:50:58) fired during load test #1. Customers saw "We are having trouble right now". 5,539 of 63,000 requests failed.'],
  ['2. Theory', '(a) web tier saturated; (b) WAF blocking; (c) API or database limit.'],
  ['3. Test', 'Replicas reached max 5 but web CPU stayed low, ruling out (a). No WAF blocks, ruling out (b). Storefront logs: 5,525 × `Service temporarily unavailable` from the API. FunctionAppLogs: 5,522 × `remaining connection slots are reserved`. AzureMetrics: DB active_connections max 44, cpu_percent max 92.6. **Confirmed (c):** connection exhaustion.'],
  ['4. Plan', 'CR-007: pool max 5 → 3 per API instance; 30-second cache of the public catalog in the storefront; re-test.'],
  ['5. Implement', 'v1.1.1 (pipeline run 46558895174, live 02:27). The first push failed its unit tests (variable shadowing) and was blocked by the pipeline, and fixed in the next commit.'],
  ['6. Verify', D.rt.verify],
  ['7. Document', 'CR-007, OPS-4 analysis, capacity rule added to the runbook (entry 7).'],
  ['Root cause', 'Connection demand (instances × pool size) was not bounded by the database\'s connection limit. Serverless scale-out multiplied it.'],
], `2026-12-01T01:45:11Z  loadtest.sh   250 connections start
2026-12-01T01:45:27Z  ContainerApps replicas 2 -> 4; 01:45:43 -> 5
2026-12-01T01:4x:xxZ  FunctionAppLogs api error route=/api/products message=remaining connection slots are reserved (x5,522)
2026-12-01T01:4x:xxZ  AzureMetrics  postgres active_connections max 44; cpu_percent max 92.6
2026-12-01T01:48:37Z  Azure Monitor alert-web-5xx-prod-cus FIRED (Sev1)
2026-12-01T01:50:17Z  loadtest.sh   load stops
2026-12-01T01:50:58Z  Azure Monitor alert-api-errors-prod-cus FIRED (Sev2)
2026-12-01T02:00:35Z  Azure Monitor alert-web-5xx-prod-cus RESOLVED
2026-12-01T02:27:44Z  Pipeline      v1.1.1 live (CR-007)`,
'Size every connection pool from the server\'s limit, not the default. Cache data that is public and rarely changes. Load-test after every capacity-related change. Prevention: alert on DB active_connections > 35.'));

add(h2('TRB-3: Troubleshooting Tools Used'),
  table([
    ['Tool', 'Used for', 'What the output showed'],
    ['nmap', 'NET-3 check from the internet', '80/443 open, 22/3389/5432 filtered: no management ports exposed'],
    ['nslookup', 'NET-5, runbook entry 3', 'Front end resolves publicly; the database name does not resolve publicly (NXDOMAIN), only via the private zone (10.10.12.4)'],
    ['openssl s_client', 'NET-6 certificate check', 'Issuer Microsoft TLS G2 RSA CA OCSP 10, valid to Mar 10 2027'],
    ['curl', 'Smoke tests, WAF tests, DR verification', 'Status codes (403 for attacks, 301 for HTTP), versions, stock values before/after restore'],
    ['KQL (Log Analytics)', 'INC-001, INC-003 timelines', 'Correlated FunctionAppLogs, ContainerAppConsoleLogs, AzureMetrics, AzureActivity'],
    ['az CLI / Azure Resource Manager', 'INC-002, all evidence', 'Template comparison, deployment operations, provisioning state'],
    ['autocannon', 'OPS-4, INC-003', 'Throughput, latency percentiles, error counts'],
    ['GitHub Actions logs', 'Pipeline failures', 'AADSTS700213 (OIDC subject), unit-test failure that blocked a broken release'],
  ], [1.4, 2.0, 3.6]),
);

add(h1('Runbook (TRB-4)'),
  p('The runbook is `docs/runbook.md`. It covers the most likely failures in this environment, each with symptoms, checks (exact commands for this environment) and the fix. The first step for any incident is `curl https://<site>/health/deep`, which shows which tier is broken.'),
  table([
    ['#', 'Failure', 'Symptoms', 'Checks', 'Fix'],
    ['1', 'Database stopped / unreachable', '503 page; /health OK but /health/deep 503; api-errors + 5xx alerts', '`az postgres flexible-server show --query state`; activity log for who stopped it', '`az postgres flexible-server start`; verify /health/deep'],
    ['2', 'Blocked port (NSG changed)', 'API connect timeouts while DB is Ready; or site timeouts', '`az network nsg rule list` vs port audit; NSG rule counters; nmap', '`scripts/deploy.sh prod infra` restores all rules from code'],
    ['3', 'Stale / broken DNS', 'ENOTFOUND for the DB name, or customers reach an old address', 'Private DNS link and A record; nslookup/dig of the CNAME and TTL', 'Redeploy infra; restart API; fix CNAME, wait one TTL'],
    ['4', 'Expired / invalid TLS certificate', 'Browser warning; availability alert (also 14 days before expiry)', 'openssl s_client dates; `az containerapp env certificate list`; hostname binding', 'Restore validation records, re-bind managed certificate'],
    ['5', 'Managed identity lost a permission', 'Images missing (403), revision will not start, or token errors', '`az role assignment list --assignee <identity>`; revision state; system logs', 'Redeploy infra (role assignments are code); restart revision'],
    ['6', 'Bad release / WAF false positive', 'Errors right after a release; legitimate 403s; WAF alert', 'Live revision and time; ModSecurity rule id in WAF logs', 'Rollback workflow (≈ 70 s); narrow rule exclusion via pipeline'],
    ['7', 'Capacity limit (connections, replicas, credits)', '5xx only under load; replicas stuck at 5; DB CPU alert', 'Replicas, Requests, DB active_connections, cpu_credits_remaining', 'Instances × pool ≤ 35; raise maxReplicas; DB B1ms → B2s'],
  ], [0.3, 1.3, 1.8, 2.0, 1.6]),
  evidence('TRB-4', '`docs/runbook.md` (full commands for each check and fix).'),
);

add(h2('TRB-5: Fixes Follow the Change Process'),
  p('Every production fix in this period has a change record: INC-001 → CR-004, INC-002 → CR-005 (emergency, documented after), INC-003 → CR-007, and the drill findings → CR-009. Fixes reach production through the same pipeline as features, except for the CR-005 repair, which was the emergency procedure.'),
);

add(h1('AI Tools Used'),
  p('Claude (Anthropic) in the Claude desktop app ran the drills, load tests and queries in my subscription. It also diagnosed the three incidents and drafted this report. Every number comes from the evidence files and logs named in each section, which I checked. Where a test was inconclusive (the first PITR read) or data is still being collected (baseline, uptime, cost), the report says so instead of estimating.'),
);

build(process.argv[2], 'Milestone 3: Operations', c).then(() => console.log('written', process.argv[2]));
