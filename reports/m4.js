const L = require('./lib');
const { p, h1, h2, h3, bullet, num, table, code, evidence, note, build } = L;

const c = [];
const add = (...x) => x.flat(Infinity).forEach((y) => c.push(y));
const pageBreak = () => new L.Paragraph({ pageBreakBefore: true, children: [] });

add(
  new L.Paragraph({ children: [L.t('Milestone 4: Final Demo and Design Defense', { size: 40, bold: true, color: '24452F' })], spacing: { after: 60 } }),
  p('CPTR 445 Capstone · Ridgeline Outfitters on Microsoft Azure', { size: 24 }),
  p('Student: Ivan Vakal · Date: December 8, 2026 · Repository: https://github.com/IvanVakal/CPTR-445-FinalProject'),
  p('Written deliverables in this document: (A) Hygiene audit, OPS-9; (B) Decommissioning plan, OPS-10; (C) Live demo plan and fault fix, BCD-5/TRB-1; (D) One-page reflection.'),
);

add(h1('State of the System at the End of the Operating Period'),
  table([
    ['Measure', 'Result', 'Target'],
    ['Operating period', '2026-11-30 22:21 UTC to 2026-12-07 19:10 UTC (6.9 days)', '≥ 1 week of operation'],
    ['Availability test (OPS-7)', '1,977 of 1,977 runs passed = **100 %**, average 197 ms', 'Internal SLA 99.5 % per month'],
    ['Spend (OPS-6)', '**$16.52** of the $50 project budget (33 %)', '≤ $50'],
    ['Live release', 'v1.2.0, patch revision `v1-2-0-p20261206-20` (AUT-5 patch window, 2026-12-06)', '—'],
    ['Change records (OPS-8)', 'CR-001 to CR-015', '≥ 3'],
    ['Instructor-injected faults', 'None detected in the operating period (no alerts fired after 2026-12-01)', '—'],
  ], [2.0, 3.8, 1.8]),
  evidence('OPS-7', 'Log Analytics query `AppAvailabilityResults | where TimeGenerated > datetime(2026-11-30T22:21Z) | summarize runs=count(), ok=countif(Success==true)`; budget from `az consumption budget list`.'),
);

// ───────────────────────── A. OPS-9
add(h1('A. Hygiene Audit (OPS-9)'),
  h2('Method'),
  p('The audit is a read-only script, `scripts/evidence/hygiene-audit.sh`, so it can be repeated and compared. It checks ten areas: resource groups, inactive web revisions, container images, NSG rule usage (rule-counter logs), private DNS, untagged resources, role assignments of deleted identities, soft-deleted key vaults, log retention and archive, and cost. I ran it with a 7-day look-back on 2026-12-07 18:40 UTC (before), applied the fixes under change record **CR-014** with `scripts/evidence/hygiene-cleanup.sh` (19:01–19:08 UTC), and ran it again (after).'),
  h2('Findings: before and after'),
  table([
    ['#', 'Finding (before)', 'Action under CR-014', 'After'],
    ['1', 'NSG rule `Allow-Data-IntraSubnet` (any port inside 10.10.12.0/24) on `nsg-data-prod-cus` and `nsg-data-dr-wus3`. The data subnet holds one PostgreSQL server with high availability **disabled**, so the rule has no possible source.', 'Rule deleted in prod and DR; removed from `infra/modules/network.bicep` so the pipeline does not add it back', 'Data NSG: Allow 5432 from app subnet, Allow AzureLoadBalancer, Deny 22/3389 from Internet, Deny all. `/health/deep` = 200, `db: ok`'],
    ['2', '2 role assignments whose identity no longer exists (Storage Blob Data Reader on `stridgelinedrwus301`, Key Vault Secrets User on `kv-ridgeline-dr-wus3`), left by DR drill identities', 'Both deleted', '0 orphaned role assignments'],
    ['3', 'Empty resource group `Ridgeline_Outfitters` (0 resources, created early in the course)', 'Group deleted after confirming 0 resources', 'Only the 3 project groups remain (plus non-project groups, row 9)'],
    ['4', '9 image tags in each ACR repository (`ridgeline-storefront`, `ridgeline-waf`)', '6 oldest tags deleted per repository (12 images)', '3 per repository: the live patch release and the two rollback targets (1.2.0-19, 1.2.0-16)'],
    ['5', '9 inactive web revisions', 'Kept: `maxInactiveRevisions = 10` in Bicep caps them automatically; they cost nothing while inactive', 'Unchanged. Revisions older than v1-2-0-16 can no longer be re-activated (their images are gone); rollback uses the newest three'],
    ['6', '2 untagged project resources created by Application Insights itself (Smart Detection action group, Failure Anomalies rule)', 'Tagged Owner, Environment, CostCenter = CC-300-Shared, Project', '0 untagged project resources'],
    ['7', 'Log retention 30 days on every table; only AzureActivity at 90 days; no archive', 'AzureActivity 90 days interactive + archive to 365 days; FunctionAppLogs and AzureMetrics 30 + archive to 90 days, in prod and DR; also in `monitoring.bicep`', 'Set. AzureDiagnostics and ContainerAppConsoleLogs_CL are classic tables and Azure refused the archive setting; they keep 30 days (evidence already exported to the repo)'],
    ['8', 'Blob retention: DR exports expire after 7 days (hourly) and 28 days (weekly); soft delete 7 days', 'None needed', 'Unchanged'],
    ['9', 'Outside this project: `chatrooms-rg` (Chapter 2 homework, free F1 plan), `NetworkWatcherRG` (created by Azure), soft-deleted vault `ch04-kv-ivanav` (purges 2027-02-08)', 'Left in place: not part of Ridgeline, $0 cost', 'Reported, not changed'],
    ['10', 'Orphaned disks, NICs, snapshots, public IPs', 'None found; the one public IP (`capp-svc-lb-ip`) is the Container Apps ingress, in use', 'Clean'],
  ], [0.3, 2.6, 2.3, 2.4]),
  h2('NSG rule review'),
  p('NSG rule counters were empty for all rules in both the 1-day and the 7-day look-back, so rule usage was decided from the design, by asking what each rule allows and whether anything can send that traffic. Every remaining rule has a source and a reason, and matches the NET-4 port audit:'),
  table([
    ['NSG', 'Rule', 'Why it stays'],
    ['nsg-web', 'Allow 443 and 80 from Internet', 'Customer HTTPS; port 80 only redirects to HTTPS'],
    ['nsg-web / app / data', 'Allow AzureLoadBalancer', 'Platform health probes; removing them takes replicas out of service'],
    ['nsg-web / app', 'Allow intra-subnet', 'Container Apps and Functions instances talk to each other inside their own subnet'],
    ['nsg-data', 'Allow 5432 from app subnet only', 'The API is the only client of the database'],
    ['all', 'Deny 22/3389 from Internet; Deny all inbound (4096)', 'Controls, not allowances: they are supposed to have no allowed traffic'],
  ], [1.6, 2.6, 3.4]),
  h2('Observation during the change'),
  p('One `/health/deep` request at 19:06:25 returned 503 while the cleanup was running. The logs show the storefront\'s call to the API timed out after 8 seconds while the serverless API instance was recycling (its last log line was at 19:04:53); the request never reached the database, so the data-subnet change was not involved. The next request at 19:06:48 returned 200 in 107 ms, and 30 further checks all returned 200. It is recorded in CR-014.'),
  h2('Recommendations for ongoing hygiene'),
  bullet('**Schedule the audit.** Run `hygiene-audit.sh` monthly from GitHub Actions and file the output as an issue, so drift is seen without someone remembering to look.'),
  bullet('**Automate image clean-up.** A scheduled `az acr run` with `acr purge --filter ... --keep 3 --untagged` replaces step 4 of the cleanup.'),
  bullet('**Stop changes outside the pipeline.** An Azure Policy (or a resource lock on the NSGs, removed only by the pipeline) would block hand-made firewall rules: the kind of change used for the live fault (CR-015).'),
  bullet('**Use DCR-based log tables** in a new build so every table, including the app\'s console logs, can have archive retention.'),
  bullet('**Review access every quarter** with the orphaned-assignment check; delete identities and their role assignments together in DR scripts.'),
  bullet('**Lock down `/health/deep`.** Anyone on the internet can call it today, and every request opens a database connection and shows the version number. Only the pipeline\'s smoke test calls it automatically (the availability test and the Container Apps probes use the light `/health`). In production I would remove the version from the public response, require a secret header that only the pipeline sends, and rate-limit the path at the WAF, so the check cannot be used to map the system or to load the database.'),
  bullet('**Watch cost by tag** weekly in Cost Management (CostCenter split fixed in CR-013), alongside the 50/80/100 % budget alerts.'),
  evidence('OPS-9', '`evidence/m4/OPS-9_hygiene-audit-before.txt`, `evidence/m4/OPS-9_cleanup-cr014.txt`, `evidence/m4/OPS-9_hygiene-audit-after.txt`, `docs/change-records/CR-014.md`, Bicep diff in the CR-014 commit.'),
);

// ───────────────────────── B. OPS-10
add(pageBreak(), h1('B. Decommissioning Plan (OPS-10)'),
  p('When: after the Milestone 4 demo and grading, under one change record (CR-DECOM). Goal: **no customer data, no access and no cost left behind, and proof of each.** The full plan with every command is `docs/decommission-plan.md`; this section is the plan in the order it must be run.'),
  h2('Before you start'),
  p('Sign in with `az login` as the subscription Owner (MFA) and `gh auth login` with admin rights on the repository; run `source scripts/env.sh prod`; open CR-DECOM from the template. Expected time: about one hour of work, plus the 7-day Key Vault purge wait and the optional 30-day hold of the final export.'),
  h2('Order and dependencies'),
  table([
    ['Order', 'Phase', 'Why it comes here'],
    ['1', 'Data retention', 'Nothing is deleted until the last copy of data is saved and the evidence is exported.'],
    ['2', 'Account and access removal', 'Removing the pipeline\'s OIDC trust first means a push to `main` cannot recreate what is being deleted.'],
    ['3', 'Resource deletion', 'Locks come off just before the groups are deleted; DR goes first because it holds the last data copy.'],
    ['4', 'Verification', 'Proves that data, access and cost are gone. The budget is deleted last because it watches the teardown.'],
  ], [0.7, 2.0, 4.9]),
  h2('1. Data retention'),
  table([
    ['Data', 'Class (SEC-1)', 'Decision'],
    ['Customers, orders', 'Confidential', 'Delete. Test data only. The final hourly export in `stridgelinedrwus301/db-exports` is kept 30 days (blob expiry) in case grading needs it, then deleted.'],
    ['Product catalog, images', 'Public', 'Kept in Git (`app/storefront/static-content`, seed in `app/api/src/db.js`).'],
    ['Logs, metrics, alerts', 'Internal', 'Deleted with the workspace; evidence already exported to `evidence/`. Run the evidence scripts one last time.'],
    ['Code, IaC, docs, evidence', 'Internal', 'Keep: archive the GitHub repository (read-only).'],
    ['Key Vault secret', 'Restricted', 'Destroyed with the vault: soft delete, then purge after the 7-day retention.'],
  ], [1.8, 1.2, 4.6]),
  h2('2. Account and access removal'),
  num('Delete the pipeline\'s federated credentials (`github-main`, `github-main-immutable`) on `id-ridgeline-github-cus-01`: nothing can deploy after this.', 'steps'),
  num('Delete the GitHub Actions secrets and variables; disable the workflows (including `synthetic-traffic`).', 'steps'),
  num('Remove subscription-scope role assignments of the pipeline identity (Contributor, conditioned RBAC Administrator) and the auditors\' Security Reader.', 'steps'),
  num('Delete the Entra groups `grp-ridgeline-operators` and `grp-ridgeline-auditors`; check `az role assignment list --all --query "[?contains(scope,\'ridgeline\')]"` is empty.', 'steps'),
  num('Delete the custom role "Ridgeline Operator" (only after its assignments are gone: Azure refuses otherwise).', 'steps'),
  num('Delete the four `pa-inherit-tag-ifmissing-*` policy assignments and their Tag Contributor roles. Leave `sys.regionrestriction` and `SecurityCenterBuiltIn` (they belong to Azure for Students and Defender). Delete budget `budget-ridgeline-capstone` last.', 'steps'),
  h2('3. Resource deletion'),
  table([
    ['Step', 'Action', 'Dependency'],
    ['1', 'Disable the availability test; deactivate the web revision', 'Stops alert storms and new orders before anything breaks'],
    ['2', 'Delete locks `lock-psql-cannotdelete` and `lock-kv-cannotdelete` (SEC-7)', 'Locks block group deletion by design'],
    ['3', '`az group delete -n rg-ridgeline-dr-wus3-01` (after the 30-day hold, or at once)', 'Holds the last copy of customer data'],
    ['4', '`az group delete -n rg-ridgeline-prod-cus-01`', 'Removes app, API, database, storage, ACR, workspace, alerts, identities; Azure removes `rg-ridgeline-caeinfra-prod-cus-01` with the Container Apps environment'],
    ['5', 'Delete the subscription activity-log diagnostic setting `diag-activitylog-to-log-ridgeline`', 'It points at the deleted workspace'],
    ['6', 'Purge the soft-deleted key vaults after 7 days (`az keyvault purge`)', 'Purge protection allows it only after retention'],
    ['7', 'Run `hygiene-audit.sh 1`; remove anything still listed for the project', 'Catches anything created outside Bicep'],
  ], [0.5, 3.6, 3.5]),
  h2('4. Verification (attached to CR-DECOM)'),
  bullet('`az resource list --query "[?tags.Project==\'ridgeline-capstone\']"` returns an empty list.'),
  bullet('`az role assignment list --all --query "[?contains(scope,\'ridgeline\')]"` is empty; groups and custom role are gone.'),
  bullet('`az keyvault list-deleted` shows no `kv-ridgeline-*` after the purge date.'),
  bullet('Cost Management grouped by the `Project` tag shows $0.00 for the two days after deletion (data lags about 24 h).'),
  bullet('The GitHub repository is archived and its secrets list is empty.'),
  evidence('OPS-10', '`docs/decommission-plan.md` (commands for every step).'),
);

// ───────────────────────── C. Demo
add(h1('C. Live Demo Plan and Fault Fix (BCD-5, TRB-1)'),
  p('The 20-minute demo follows `docs/demo-runsheet.md`: client problem → architecture → the running store across all tiers → pipeline and blue-green release → **live fault fix** → operations results → hygiene and decommissioning → lessons.'),
  p('**Why a fault fix and not a live failover:** the regional failover was already measured in the drill (RTO 15 min 46 s, RPO 49 min 22 s against targets of 4 h and 1 h); repeating it would take most of the 20 minutes. The live fault is a blocked database port (runbook entry 2), planned as change record **CR-015**: the rule that allows TCP 5432 from the app subnet is switched to Deny, as a bad firewall change would. It is diagnosed with the CompTIA steps (identify, theory, test, plan, implement, verify, document) using `/health` against `/health/deep`, the database state, the NSG rule list and the activity log, then set back to Allow. `scripts/demo-fault.sh` injects the fault, watches for the failure, restores the rule and prints the recovery time. **Rehearsal on 2026-12-07:** the site failed within 10 s of the change, the cause was found in under 30 s, and the whole outage lasted **36 s**. The rehearsal also caught a flaw in the first version of the script (Azure refuses a rule priority above 100), which is recorded in CR-015.'),
  table([
    ['Item', 'Recorded at the demo'],
    ['T0, fault injected', ''],
    ['Fault detected (`/health/deep` 503)', ''],
    ['Root cause identified', ''],
    ['Service verified (`/health/deep` 200)', ''],
    ['Recovery time (printed by the script)', ''],
  ], [3.6, 4.0]),
  evidence('TRB-1', '`docs/change-records/CR-015.md`, `scripts/demo-fault.sh`, `docs/runbook.md` entry 2.'),
);

// ───────────────────────── D. Reflection
add(pageBreak(), h1('D. Reflection'),
  p('I built an online store for Ridgeline Outfitters as four tiers on Azure: an NGINX/ModSecurity filter in front of a Container Apps web tier, a serverless Functions API, and a PostgreSQL database with no public endpoint, with a cold recovery site in West US 3. Everything is in Bicep and reaches production through a pipeline with a blue-green release. It ran for a week at 100 % measured availability and cost $16.52 of the $50 budget.'),
  p('**What I learned.** The biggest lesson was the difference between a design that looks right and one that has been tested. My recovery plan passed every review, but the first DR drill failed three times: Azure for Students allows only one Container Apps environment, the database size I planned was refused in the recovery region, and the pipeline\'s sign-in expired during a long step. None of these show up in a template; they only appear when you run it. This is why the course treats the RTO and RPO as numbers to measure in a drill and not to write down. The same happened with cost: my CostCenter showback put almost everything under one tag because I had assigned the policy that replaces tags instead of the one that fills them "if missing" (CR-013). The configuration was valid; it just did the wrong thing.'),
  p('**Course concepts in practice.** Choosing PaaS over VMs moved patching and the operating system to Microsoft under the shared responsibility model, which is why my AUT-5 patching plan is short. Least privilege was real work: the pipeline\'s role-administrator permission is limited by a condition to a list of roles, and that condition blocked a feature I later dropped. The CompTIA troubleshooting method helped most when I was under pressure: with 503 errors under load (INC-003), writing a theory and testing it against the logs found a connection-pool limit instead of the "need more replicas" fix I first assumed. Composite SLA math showed that putting services in series lowers availability, which set my 99.5 % internal SLA.'),
  p('**What was difficult.** Platform limits of a student subscription (one container environment, region policy, SKU restrictions), and keeping documentation, change records and evidence in step with every change. A small change made in the GitHub web editor started a full production deployment (CR-012), which taught me why every change needs a record first.'),
  p('**What I would do differently and why.** I would deploy the recovery site in week one and rehearse it monthly, because the drill was where every real design flaw appeared. I would add tests for governance (tags, policies) the same way the app has unit tests, because CR-013 was a silent failure that cost reports would only reveal much later. I would also create log tables as DCR-based from the start, so archive retention works on every table, keep one always-ready API instance to remove cold-start timeouts, and protect `/health/deep` from the start (no version number, a secret header that only the pipeline sends, and a WAF rate limit) instead of leaving it public.'),
  p('**AI tools.** I used Claude (Anthropic) in the Claude desktop app to help write code, Bicep and scripts, run tests and queries in my subscription, diagnose incidents and draft documents. I reviewed every change and checked every number against the evidence files.'),
);

build(process.argv[2], 'Milestone 4: Final Demo and Design Defense', c).then(() => console.log('written', process.argv[2]));
