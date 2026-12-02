const fs = require('fs');
const L = require('./lib');
const { p, h1, h2, h3, bullet, num, table, code, evidence, note, build } = L;

const REPO = require('path').resolve(__dirname, '..');
const EV = `${REPO}/evidence/m2`;
const read = (f) => fs.readFileSync(`${EV}/${f}`, 'utf8');
// Pull one command block (from "$ <match>" to the next "$ " line) out of an evidence file.
function block(f, match, maxLines = 40) {
  const lines = read(f).split('\n');
  const i = lines.findIndex((l) => l.startsWith('$ ') && l.includes(match));
  if (i < 0) return `(not found: ${match})`;
  const out = [];
  for (let j = i; j < lines.length && (j === i || !lines[j].startsWith('$ ')); j++) {
    if (/^WARNING|Discriminator/.test(lines[j])) continue;
    out.push(lines[j].length > 150 ? lines[j].slice(0, 147) + '...' : lines[j]);
  }
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.slice(0, maxLines).join('\n');
}
const COMMITS = require('child_process').execSync('git log --oneline | wc -l', { cwd: REPO, encoding: 'utf8' }).trim();
const SITE = 'https://ca-ridgeline-web-prod-cus.ashyplant-86e7e949.centralus.azurecontainerapps.io';
const GH = 'https://github.com/IvanVakal/CPTR-445-FinalProject';

const c = [];
const add = (...x) => x.flat(Infinity).forEach((y) => c.push(y));

add(
  new L.Paragraph({ children: [L.t('Milestone 2: Build Complete', { size: 40, bold: true, color: '24452F' })], spacing: { after: 60 } }),
  p('CPTR 445 Capstone · Ridgeline Outfitters on Microsoft Azure', { size: 24 }),
  p('Student: Ivan Vakal · Date: December 1, 2026'),
  p('Requirements covered: AUT-1 to AUT-7, NET-2, NET-3, NET-5 to NET-7, SEC-2 to SEC-9 (plus README)'),
  table([
    ['Deliverable', 'Where'],
    ['Git repository', `${GH} (public), branch main, tags v1.0.0, v1.1.0, v1.1.1 and v1.2.0`],
    ['Deployed environment', `Resource group rg-ridgeline-prod-cus-01 (Central US). Live site: ${SITE}`],
    ['Pipeline definition', '.github/workflows/ci-cd.yml, rollback.yml, dr-failover.yml'],
    ['Infrastructure code', 'infra/main.bicep, infra/modules/*.bicep, infra/governance.bicep'],
    ['Raw evidence', 'evidence/m2/*.txt in the repository: one file per requirement ID, each starting with the exact command and collection time'],
  ], [1.3, 4]),
);

add(h1('Build Summary'),
  p('The Milestone 1 design is now running in Azure and can be rebuilt from the repository alone. Every component in the request path was deployed by Bicep, released by the pipeline, and verified with the tests and commands shown below.'),
  table([
    ['Design decision (M1)', 'As built', 'Status'],
    ['Web tier: Container Apps, 2–5 replicas', 'ca-ridgeline-web-prod-cus, min 2 / max 5, HTTP scale rule 50 concurrent requests', 'Built'],
    ['WAF filtering layer', 'nginx-waf sidecar: ModSecurity v3 + OWASP CRS 4, blocking, paranoia 1', 'Built, tested'],
    ['API: Functions Flex Consumption', 'func-ridgeline-api-prod-cus-01, Node 20, VNet-integrated in snet-app, inbound only from snet-web', 'Built'],
    ['PostgreSQL Flexible Server, private only', 'psql-ridgeline-prod-cus-01, B1ms, PG 16, public access Disabled, Entra-only auth', 'Built'],
    ['Static storage Hot / GRS', 'stridgelineprodcus01, Standard_GRS, Hot, no anonymous or shared-key access', 'Built'],
    ['Hourly export to West US 3', 'Timer function → stridgelinedrwus301 (rg-ridgeline-dr-wus3-01)', 'Built; defect fixed (CR-004)'],
    ['GitHub Container Registry', 'Changed to Azure Container Registry Basic (crridgelineprodcus01), see note', 'Changed'],
  ], [2.2, 3.4, 1.2]),
  note('Design change: images are stored in Azure Container Registry (Basic, about $0.17/day) instead of GitHub Container Registry. A private GHCR package would need a stored pull token (a secret, SEC-3), and making it public was not wanted. ACR lets the web app pull images with its managed identity, so no registry password exists. ACR Tasks are blocked on Azure for Students subscriptions, so images are built on the GitHub Actions runner.'),
);

// ---------------- AUT ----------------
add(h1('Automation and Deployment'));
add(h2('AUT-1: Infrastructure as Code'),
  p('All infrastructure is Bicep in `infra/`. `main.bicep` runs at subscription scope: it creates the resource groups and calls one module per concern (network, monitoring, keyvault, storage, acr, database, functions, webapp, alerts, dr-storage). Two parameter files reuse the same code for production (`prod.bicepparam`, Central US, 10.10.0.0/16) and the recovery site (`dr.bicepparam`, West US 3, 10.20.0.0/16). Personal values such as the admin object ID and alert e-mail come from environment variables or GitHub Actions variables, so they are not stored in the repository.'),
  bullet('**Empty resource group → full environment:** the first deployment `infra-prod-20261130210826` built everything in `rg-ridgeline-prod-cus-01` from nothing in 11 min 1 s; the group now holds 29 resources, all listed in the evidence file. The DR drill built the recovery environment in `rg-ridgeline-dr-wus3-01` (empty apart from the export account) from the same code with `dr.bicepparam`, after the drill showed two region-specific settings were needed: App Service web tier, General Purpose database (Milestone 3, BCD-5).'),
  bullet('**No manual steps after bootstrap:** `scripts/bootstrap.sh` is a one-time script run by the Owner. It creates the pipeline identity and its roles; everything after it is code.'),
  bullet('**Redeploys cleanly:** infrastructure runs are idempotent. An existing web app is left untouched by infra runs and changed only by releases. This was fixed after incident INC-002, see CR-005.'),
  code(block('collected-AUT-1.txt', 'deployment sub list'), 'Deployment history (az deployment sub list)'),
  evidence('AUT-1', '`evidence/m2/collected-AUT-1.txt` (resource list and deployment history); `infra/` in the repository.'),
);

add(h2('AUT-2 and AUT-3: CI/CD Pipeline and Non-Production Stage'),
  p('`.github/workflows/ci-cd.yml` runs on every push to `main`, on pull requests (tests only), and weekly in the maintenance window. The pipeline signs in to Azure with GitHub OIDC federation to a user-assigned managed identity, so no cloud credential is stored in GitHub.'),
  table([
    ['Stage', 'What it does', 'Fails the run when'],
    ['1. Test, lint, secret scan', 'Storefront tests (8), API tests (7), npm audit, Bicep build + lint, gitleaks over the full git history', 'Any test fails, a high/critical dependency vulnerability, Bicep error, or any secret found'],
    ['2. Infrastructure', '`scripts/deploy.sh prod infra` (Bicep, idempotent)', 'Deployment error'],
    ['3. Build + scan', 'Builds both images with --pull --no-cache; Trivy scan; push to ACR', 'Fixable HIGH/CRITICAL image vulnerability'],
    ['4. Release (non-prod → prod)', 'New revision with 0 % traffic + label staging = non-production stage; 7 smoke tests on the staging URL; promote only if all pass', 'Any smoke test fails: production is not touched and the green revision is deactivated'],
    ['5. Tag', 'Creates git tag v<VERSION> and a GitHub release', '—'],
  ], [1.5, 3.3, 2.6]),
  p('**Non-production environment (AUT-3):** each release first runs as its own revision with no customer traffic, reachable only at the staging label URL `https://ca-ridgeline-web-prod-cus---staging.<env-domain>`. This works like an App Service deployment slot: it is the same platform and configuration, but isolated from customers. Promotion to production is gated by the smoke tests.'),
  table([
    ['Run', 'Commit', 'Result'],
    ['46523506521', 'v1.0.0 (be1bb78)', 'Success: all 4 stages, 7/7 smoke tests, tag v1.0.0'],
    ['46549876531, 46551566889', 'v1.1.0 attempts', 'Failed at infra stage (INC-002); production untouched'],
    ['46552910937', 'v1.1.0 (c06a790)', 'Success: staging smoke 7/7 → promoted → production smoke 7/7, tag v1.1.0'],
    ['46558843796', 'v1.1.1 first push', '**Blocked by unit tests** (4 failures, a variable-shadowing bug), so nothing was deployed: the gate working'],
    ['46558895174', 'v1.1.1 (fixed)', 'Success: blue-green release, tag v1.1.1 (connection-pool fix, Milestone 3 CR-007)'],
    ['46576258375', 'v1.2.0 (2ff090b)', 'Success: storefront redesign; staging smoke 7/7 → promoted → production 7/7, tag v1.2.0 (CR-010)'],
    ['5 earlier runs', 'pipeline set-up', 'Failed before deploying: gitleaks action bug, OIDC subject, parameter type, Trivy tag; each fixed in its own commit'],
  ], [1.6, 1.6, 4]),
  p('Failures are reported clearly: GitHub marks the failed job and step, the log names the cause (for example `AADSTS700213 ... No matching federated identity record`), and the run summary includes the Trivy table.'),
  evidence('AUT-2/AUT-3', `${GH}/actions (run history); evidence/m2/AUT-4_bluegreen-run46552910937.txt.`),
);

add(h2('AUT-4: Rollout Strategy (Blue-Green) and Demonstration'),
  p('**Chosen: blue-green with revisions.** The live revision (blue) keeps 100 % of traffic while the new revision (green) starts, is health-checked and smoke-tested. Traffic then moves all at once. Blue stays available to re-activate.'),
  bullet('**Why:** the storefront is stateless, so two versions can run side by side. The switch is instant and the rollback is a traffic change, not a rebuild. Testing the exact artifact before customers see it fits a small store with one operator.'),
  bullet('**Rejected: rolling update.** Mixes versions during the rollout, and rollback means another rollout.'),
  bullet('**Rejected: canary.** Needs enough traffic to compare error rates between versions; at about 3 requests per second a 10 % canary would show almost nothing.'),
  code(read('AUT-4_bluegreen-run46552910937.txt').split('\n').filter((l) => /^\[|Smoke tests|PASS  GET \/health reports|new tag/.test(l)).join('\n'), 'Release v1.1.0, GitHub Actions run 46552910937 (excerpt)'),
  code(block('collected-AUT-3_AUT-4.txt', 'revision list') + '\n\n' + block('collected-AUT-3_AUT-4.txt', 'traffic show'), 'Revisions after the release'),
  p('**Tested rollback path:** see AUT-6. The rollback workflow (`.github/workflows/rollback.yml`) and `scripts/rollback.sh` re-activate the previous revision, wait for it to be Running, and then move the traffic.'),
  evidence('AUT-4', '`evidence/m2/AUT-4_bluegreen-run46552910937.txt`, `evidence/m2/collected-AUT-3_AUT-4.txt`, change record CR-003.'),
);

add(h2('AUT-5: Patching Schedule and Responsibilities'),
  p('**Maintenance window:** Sunday 08:00–10:00 UTC (02:00–04:00 US Central), the lowest-traffic period.'),
  table([
    ['Component', 'Microsoft patches', 'I patch', 'How / when'],
    ['Container Apps platform', 'Hosts, runtime, Envoy ingress', '—', 'Continuous'],
    ['Storefront + WAF images', '—', 'Base image, OS packages, npm deps, CRS rules', 'ci-cd `schedule: 0 8 * * 0` rebuilds with --pull --no-cache + apk upgrade; Trivy gate; blue-green release'],
    ['Functions (Flex)', 'OS, Functions host, Node patch versions', 'Node major version, npm deps', 'Runtime in functions.bicep; npm audit every build'],
    ['PostgreSQL', 'OS + minor versions', 'Major version, schema', 'Custom maintenance window Sun 08:00 UTC (database.bicep)'],
    ['Storage, Key Vault, ACR, Log Analytics', 'Everything', 'Configuration', '—'],
  ], [1.6, 1.8, 1.8, 2.6]),
  code(block('collected-AUT-5.txt', 'maintenanceWindow'), 'PostgreSQL maintenance window (dayOfWeek 0 = Sunday, UTC)'),
  p('**Automation and reporting:** the weekly run is a normal pipeline run, so it reports the same way: test results, npm audit, the Trivy table in the run summary, and smoke tests. A failed patch run e-mails me, and production stays on the previous revision. Full detail is in `docs/patching.md`.'),
  evidence('AUT-5', '`evidence/m2/collected-AUT-5.txt`; `.github/workflows/ci-cd.yml` (schedule); `docs/patching.md`.'),
);

add(h2('AUT-6: Snapshot Before a Significant Change and Rollback'),
  p('Before release v1.1.0 (CR-003) I took two snapshots:'),
  bullet('**Image snapshot:** container images are immutable and tagged by build (`ridgeline-storefront:1.0.0-5`, `ridgeline-waf:1.0.0-5` in ACR), and the revision that runs them is kept.'),
  bullet('**Database snapshot:** I recorded restore point 2026-12-01 00:14:41 UTC. I first tried an on-demand backup, but Azure refused it: on-demand backups are not allowed on burstable servers (`CustomerOnDemandBackupCannotBePerformedOnBurstableServer`). Continuous point-in-time backup (7 days, 5-minute log interval) is the database snapshot instead, and a real point-in-time restore was performed in the DR drill (Milestone 3).'),
  code(read('AUT-6_rollback.txt').split('\n').filter((l) => !l.startsWith('(Restored')).join('\n'), 'Rollback from the pre-change image, then roll-forward (CR-006)'),
  p('Result: production went back to v1.0.0 in **66 seconds** and forward to v1.1.0 in **80 seconds**, with `/health` checked after each step.'),
  evidence('AUT-6', '`evidence/m2/AUT-6_rollback.txt`, change record CR-006.'),
);

add(h2('AUT-7: Versioning and Visible Version'),
  bullet('`VERSION` file holds the semantic version; images are tagged `<version>-<run number>`; after promotion the pipeline creates git tag `v<version>` and a GitHub release.'),
  bullet('The running version appears in the page footer, `GET /health`, the `X-App-Version` header, the revision name (`v1-1-0-9`), and every JSON log line (`"version":"1.1.0"`).'),
  code(block('collected-AUT-7.txt', '/health') + '\n' + block('collected-AUT-7.txt', 'x-app-version') + '\n' + block('collected-AUT-7.txt', 'git tag'), 'Version in the app and in the repository'),
  evidence('AUT-7', '`evidence/m2/collected-AUT-7.txt`; tags v1.0.0, v1.1.0, v1.1.1 and v1.2.0 on GitHub.'),
);

// ---------------- NET ----------------
add(h1('Network Security'));
add(h2('NET-2 and NET-3: Default-Deny NSGs, No Management Ports'),
  p('Every subnet has its own NSG with an explicit `Deny-All-Inbound` rule at priority 4096, so Azure\'s permissive defaults (65000+) are never reached. Ports 22 and 3389 are also denied explicitly from the Internet at priority 200. No VMs exist (PaaS only). Administrative access is through the Azure portal and CLI with Entra ID and MFA, and the database is reached only from inside the VNet.'),
  code(read('collected-NET-2_NET-3-rules.txt').split('\n').slice(2).join('\n'), 'Effective custom rules on each subnet NSG'),
  code(block('collected-NET-2_NET-3.txt', 'subnet list').replace(/\/subscriptions\/[^ ]*\/networkSecurityGroups\//g, '.../'), 'Each subnet is bound to its NSG'),
  p('**The rules match the Milestone 1 port audit (NET-4).** The only internet-facing ports are 443 (and 80, which only redirects). PostgreSQL 5432 is allowed only from snet-app (10.10.11.0/24). AzureLoadBalancer is allowed for health probes. Same-subnet traffic is allowed because Container Apps and Functions need it inside their delegated subnets; I add this row to the port audit.'),
  code(block('collected-NET-3.txt', 'nmap', 20), 'Test from the internet (nmap): only 80/443 open'),
  code(block('collected-NET-3.txt', 'publicAccess'), 'Database has no public endpoint'),
  evidence('NET-2/NET-3', '`evidence/m2/collected-NET-2_NET-3-rules.txt`, `collected-NET-2_NET-3.txt`, `collected-NET-3.txt`.'),
);

add(h2('NET-5: DNS'),
  bullet('**Database → private DNS:** zone `ridgeline-prod-cus.private.postgres.database.azure.com` is linked to the VNet and resolves the server to **10.10.12.4** in snet-data. From the public internet the server name does not resolve at all (NXDOMAIN).'),
  bullet('**Front end:** the site resolves publicly as `ca-ridgeline-web-prod-cus.ashyplant-86e7e949.centralus.azurecontainerapps.io` → 57.167.35.84.'),
  code(block('collected-NET-5.txt', 'record-set a list') + '\n\n' + block('collected-NET-5.txt', 'nslookup psql', 8), 'Private record vs. public lookup'),
  note('Open item: a custom domain for the front end needs a domain name that I register outside Azure. The code is ready for it: `CUSTOM_DOMAIN` / `BIND_CERTIFICATE` pipeline variables, Container Apps managed certificate, CNAME validation (webapp.bicep). Until a domain is bound, the front end uses the platform DNS name above.'),
  evidence('NET-5', '`evidence/m2/collected-NET-5.txt`.'),
);

add(h2('NET-6: HTTPS Only, Valid Certificate, Expiry Monitored'),
  code(block('collected-NET-6.txt', 'openssl') + '\n\n' + block('collected-NET-6.txt', 'http ->'), 'Certificate and HTTP → HTTPS redirect'),
  table([
    ['Item', 'Value'],
    ['Certificate', 'CN=ashyplant-86e7e949.centralus.azurecontainerapps.io, issued by Microsoft TLS G2 RSA CA OCSP 10'],
    ['Valid', 'Nov 30 2026 → **Mar 10 2027** (expiration recorded; platform-managed, auto-renewed)'],
    ['HTTP', 'Port 80 answers 301 → https:// (ingress allowInsecure = false); HSTS header max-age=31536000'],
    ['Monitoring', 'Availability test every 15 min from 3 US locations with SSLCheck = true and SSLCertRemainingLifetimeCheck = 14 days; alert-availability-prod-cus fires when 2 of 3 locations fail, which includes a certificate with fewer than 14 days left'],
  ], [1.4, 5]),
  evidence('NET-6', '`evidence/m2/collected-NET-6.txt` (openssl output, redirect, web test validation rules).'),
);

add(h2('NET-7: Filtering Layer (WAF)'),
  p('Each web replica runs the `nginx-waf` sidecar in front of the storefront: NGINX with ModSecurity v3 and the OWASP Core Rule Set, in blocking mode with anomaly threshold 5. Customers reach the storefront only through it (ingress target port 8080 = WAF; storefront listens only on localhost:3000).'),
  code(read('collected-NET-7-waf-tests.txt'), 'Attack tests against the live site'),
  p('Every attack class is blocked with 403 while normal pages return 200. Blocked requests are logged in ContainerAppConsoleLogs_CL and feed the alert-waf-blocks log alert (OPS-3). The API behind the storefront also refuses direct internet calls:'),
  code('GET https://func-ridgeline-api-prod-cus-01.azurewebsites.net/api/health -> HTTP 403\naccess restrictions: allow-snet-web (Allow, snet-web-prod-cus), Deny all; ipSecurityRestrictionsDefaultAction = Deny', 'API access restriction'),
  evidence('NET-7', '`evidence/m2/collected-NET-7-waf-tests.txt`, `collected-NET-7.txt`; `app/waf/Dockerfile`.'),
);

// ---------------- SEC ----------------
add(h1('Identity, Secrets and Encryption'));
add(h2('SEC-2: Encryption at Rest and in Transit'),
  table([
    ['Data', 'At rest', 'In transit', 'Keys managed by'],
    ['PostgreSQL', 'AES-256, service-managed (dataEncryption = SystemManaged)', 'require_secure_transport = on, ssl_min_protocol_version = TLSv1.2; API verifies the server certificate (rejectUnauthorized)', 'Microsoft'],
    ['Storage (static, functions, DR export)', 'AES-256 (Microsoft.Storage keys)', 'HTTPS only, minimum TLS 1.2, shared-key access disabled', 'Microsoft'],
    ['Key Vault', 'HSM-backed platform encryption', 'TLS 1.2+', 'Microsoft'],
    ['Customer → web', '—', 'TLS 1.2+ at ingress, HTTP redirected, HSTS', 'Microsoft (platform certificate)'],
    ['Web → API', '—', 'HTTPS (httpsOnly = true, minTls 1.2)', 'Microsoft'],
    ['Container disks / logs', 'Platform encryption', 'TLS to Azure Monitor', 'Microsoft'],
  ], [1.6, 2, 2.8, 1.1]),
  p('**Who manages keys:** Microsoft manages every encryption key (service-managed keys), and no customer-managed keys are used. I chose this because customer-managed keys would need Key Vault Premium/HSM and key rotation work without lowering risk for this data set. I control access to the data through RBAC and managed identities.'),
  code(block('collected-SEC-2.txt', 'storage account list') + '\n\n' + block('collected-SEC-2.txt', 'require_secure_transport') + '\n' + block('collected-SEC-2.txt', 'ssl_min_protocol_version'), 'Storage and database encryption settings'),
  evidence('SEC-2', '`evidence/m2/collected-SEC-2.txt`.'),
);

add(h2('SEC-3: Key Vault, Managed Identities, No Secrets Anywhere'),
  bullet('**No passwords exist:** PostgreSQL has password authentication **disabled**. The API signs in with its managed identity (Entra token), and its only database role comes from being a Microsoft Entra administrator of the server.'),
  bullet('**Key Vault** `kv-ridgeline-prod-cus` (RBAC mode, soft delete, purge protection) holds the session-signing secret. The storefront reads it through a Key Vault reference using its user-assigned identity. Even the subscription Owner cannot read secret values without a data-plane role (the Forbidden result below).'),
  bullet('**Registry and storage:** ACR admin user is disabled; images are pulled with the managed identity. Storage shared keys are disabled, so all access goes through Entra.'),
  bullet('**Pipeline:** OIDC federation, no client secret. The repository is scanned by gitleaks on every run ("no leaks found").'),
  bullet('**App settings contain no secrets:** names only are shown below.'),
  code(block('collected-SEC-3.txt', 'authConfig') + '\n\n' + read('collected-SEC-3-db-admins.txt').split('\n').filter((l) => !l.startsWith('# ')).join('\n'), 'Database: Entra-only authentication'),
  code(block('collected-SEC-3.txt', 'appsettings list') + '\n\n' + block('collected-SEC-3.txt', 'adminUserEnabled'), 'API app settings (names) and ACR admin user'),
  code('$ az keyvault secret list --vault-name kv-ridgeline-prod-cus   (as subscription Owner)\nERROR: (Forbidden) Caller is not authorized ... Action: Microsoft.KeyVault/vaults/secrets/readMetadata/action\n       Inner error: ForbiddenByRbac', 'Key Vault RBAC: Owner has no data-plane access'),
  evidence('SEC-3', '`evidence/m2/collected-SEC-3.txt`, `collected-SEC-3-db-admins.txt`; `app/api/src/db.js` (token-based login).'),
);

add(h2('SEC-4: MFA'),
  p('The subscription is in the southern.edu Microsoft Entra tenant. University Conditional Access requires MFA for every interactive sign-in, and the Owner (the only human with access) signs in with MFA. Workload identities (pipeline, apps) cannot use MFA and use federated tokens or managed identities instead, with no passwords.'),
  p('**Proof without the admin sign-in log:** every Entra token records how the user authenticated in its `amr` (authentication methods) claim. `scripts/evidence/mfa-claims.sh` decodes only those claims from my current Azure CLI token; the token itself is never shown. `"amr": ["mfa"]` means the sign-in that issued the token used multi-factor authentication, and `acrs: ["p1"]` shows a Conditional Access authentication context was applied.'),
  code(read('SEC-4_mfa-claims.txt'), 'Token claims of the Owner account (scripts/evidence/mfa-claims.sh)'),
  p('Student accounts cannot open the tenant sign-in logs (the university administers the tenant). A supporting screenshot that any user can take: https://mysignins.microsoft.com/security-info, which lists the registered MFA methods.'),
  evidence('SEC-4', '`evidence/m2/SEC-4_mfa-claims.txt`.'),
);

add(h2('SEC-5: Least-Privilege Roles'),
  table([
    ['Role', 'Identity', 'Azure role(s) and scope', 'Cannot'],
    ['Administrator (only Owner)', 'ivanav@southern.edu', 'Owner, subscription', '—'],
    ['Deployer', 'id-ridgeline-github-cus-01 (pipeline)', 'Contributor + RBAC Administrator **with a condition**: may grant only AcrPull, AcrPush, Key Vault Secrets User and Storage data roles', 'Grant Owner/Contributor/UAA; create locks, policies or roles'],
    ['Operator', 'grp-ridgeline-operators', 'Custom **Ridgeline Operator** on the prod RG: read, restart, activate/deactivate revisions, shift traffic, manage alerts, query logs', 'Change network, Key Vault, identity; delete'],
    ['Auditor', 'grp-ridgeline-auditors', 'Reader + Log Analytics Reader (prod RG), Security Reader (subscription)', 'Change anything'],
    ['Applications', 'id-ridgeline-web-prod-cus-01; func-ridgeline-api (system)', 'AcrPull, Key Vault Secrets User, Storage Blob Data Reader; Blob Data Owner on own storage; Blob Data Contributor on DR export only', 'Anything else'],
  ], [1.3, 1.6, 3, 1.6]),
  code(block('collected-SEC-5.txt', 'role assignment list', 40).replace(/\/subscriptions\/28ab2d83-400c-4ac0-ab61-0b76a19be644/g, '/sub'), 'All role assignments in the subscription'),
  p('Only one identity holds Owner (the two Owner rows are the same account, assigned twice at subscription scope by the university). The Defender and Tag Contributor rows are platform identities created by Defender for Cloud and by the tag policies.'),
  evidence('SEC-5', '`evidence/m2/collected-SEC-5.txt`; `infra/governance.bicep`; `docs/access-management.md`.'),
);

add(h2('SEC-6: Provisioning and Deprovisioning'),
  num('**Request:** a change request names the person, role and reason.', 'steps'),
  num('**Approve:** the Administrator approves it. Access is granted only through group membership, never by a direct role assignment.', 'steps'),
  num('**Provision:** `az ad group member add -g grp-ridgeline-<role> --member-id <id>`.', 'steps'),
  num('**Review:** a weekly review of group members and role assignments.', 'steps'),
  num('**Deprovision:** remove the membership the same day, confirm no access remains, and rotate any secret the person could have read. To stop the pipeline instantly, delete its federated credential.', 'steps'),
  p('**Demonstration (2026-12-01 01:02–01:03 UTC):** a stand-in account (a managed identity, because I cannot create user accounts in the university tenant) was added to grp-ridgeline-auditors, shown to inherit Reader, Log Analytics Reader and Security Reader, and then removed. The group then had no members, and the account was deleted.'),
  code(read('SEC-6.txt').split('\n').filter((l) => !l.startsWith('(Restored')).slice(0, 34).join('\n'), 'Provision → verify → deprovision → verify'),
  evidence('SEC-6', '`evidence/m2/SEC-6.txt`; `docs/access-management.md`.'),
);

add(h2('SEC-7: Resource Locks'),
  code(block('collected-SEC-7.txt', 'lock list').replace(/\/subscriptions\/28ab2d83[^ ]*\/providers\/(Microsoft\.\w+\/\w+\/[\w-]+).*/g, '.../$1'), 'CanNotDelete locks'),
  p('Both locks are deployed by `governance.bicep` (Owner only; the pipeline cannot create or remove locks). Removing one requires a change request.'),
  evidence('SEC-7', '`evidence/m2/collected-SEC-7.txt`.'),
);

add(h2('SEC-8: Policy Enforcement'),
  bullet('**Ridgeline: inherit the <tag> tag from the resource group if missing** ×4 (Owner, Environment, CostCenter, Project). These use the Modify effect, so Azure adds a missing tag automatically on create and update. Assigned at subscription scope with a managed identity that has Tag Contributor.'),
  bullet('**Allowed resource deployment regions** (university policy): westus, westus3, centralus, mexicocentral, norwayeast. It denies everything else, and it shaped the region choice (ARC-6).'),
  code(block('collected-SEC-8.txt', 'policy assignment list') + '\n\n' + block('collected-SEC-8.txt', 'policy state summarize').replace(/\/subscriptions\/[^ ]*policyassignments\//g, '.../'), 'Policy assignments and compliance'),
  p('Non-compliant counts are resources that existed before the policies or were created by the platform (the Container Apps infrastructure resource group, the chatrooms homework app, NetworkWatcherRG). A remediation task can tag them. All Ridgeline resources carry the four tags (ARC-9 evidence).'),
  evidence('SEC-8', '`evidence/m2/collected-SEC-8.txt`, `collected-ARC-9.txt`.'),
);

add(h2('SEC-9: Security Posture (Microsoft Defender for Cloud)'),
  p('Defender for Cloud Foundational CSPM is enabled (free tier, Standard for CloudPosture/Discovery/FoundationalCspm). Every High recommendation is listed below with my decision.'),
  table([
    ['Recommendation (High)', 'Resource', 'Decision', 'Action / reason'],
    ['Container image vulnerabilities (11 npm packages: tar, glob, cross-spawn, sigstore, …)', 'ridgeline-storefront image', 'Fixed', 'They live in the npm CLI bundled with node:20-alpine, which the app never uses. Removed npm/yarn from the runtime image (commit c06a790); Trivy gate blocks new fixable HIGH/CRITICAL'],
    ['Update nginx', 'ridgeline-waf image', 'Fixed by process', 'Weekly patch rebuild pulls the newest owasp/modsecurity-crs:nginx-alpine'],
    ['Authentication should be enabled on Container Apps', 'ca-ridgeline-web-prod-cus', 'Accepted', 'A public storefront must be browsable without signing in; customer data is never shown without an order flow; WAF in front'],
    ['Container Apps should not be exposed to the public internet', 'ca-ridgeline-web-prod-cus', 'Accepted', 'It is the public storefront (ARC-2). Only 80/443 are exposed, behind the WAF'],
    ['There should be more than one owner', 'Subscription', 'Accepted', 'Conflicts with SEC-5 ("only one identity may hold Owner"); break-glass is the university tenant admin'],
    ['Privileged roles should not have permanent access (×2)', 'Subscription', 'Accepted', 'Just-in-time access (PIM) needs Entra ID P2, which is not available to student accounts. Mitigated by MFA and a single Owner'],
    ['Defender for Storage / App Service / Resource Manager plans', 'Subscription', 'Accepted', 'Paid plans (~$10+/month each) would break the $50 budget. Mitigated by WAF, private DB, shared keys off, activity log alerts'],
    ['Managed identity should be enabled on web apps', 'chatrooms-app-ivan', 'Out of scope', 'Earlier homework app in chatrooms-rg; to be deleted in the OPS-9 hygiene audit'],
  ], [2.3, 1.5, 0.9, 2.8]),
  p('Low and Medium findings were also fixed. I set a security contact e-mail and turned on high-severity alert notifications to the Owner (`az security contact create`).'),
  p('**Fix verified (re-check 2026-12-01 05:27 UTC):** the npm package findings now appear only on the old v1.0.0 image digest (`136c4842…`); every image built after commit c06a790 has none. The nginx finding comes from the upstream WAF base image and is picked up by the weekly patch rebuild when upstream publishes it.'),
  evidence('SEC-9', '`evidence/m2/collected-SEC-9.txt` (plans), `evidence/m2/SEC-9_defender-recheck.txt` (re-check), commit c06a790.'),
);

add(h1('Repository Quality (README)'),
  p('The README explains the application, the architecture (with the ARC-10 diagram), every tier and where its code is, the folder layout, how to deploy into an empty subscription, how releases and rollbacks work, the naming standard, and which AI tools were used. Supporting documents are in `docs/`: runbook, business continuity plan, patching, access management, change records and KQL queries.'),
  bullet(`**Commit history:** ${COMMITS} commits, each one change with a meaningful message (e.g. "Fix hourly DR export never running: Bicep string(bool) yields 'True'").`),
  bullet('**No secrets in the repository:** gitleaks scans the whole git history on every pipeline run (latest: "no leaks found"). Personal values are kept in GitHub Actions secrets and variables.'),
);

add(h1('Problems Found and Fixed During the Build'),
  table([
    ['Problem', 'Root cause', 'Fix'],
    ['Pipeline could not sign in to Azure (AADSTS700213)', 'GitHub sends the newer immutable-ID OIDC subject (owner@id/repo@id)', 'Second federated credential; bootstrap.sh now creates both'],
    ['Hourly DR export never ran (timer "Succeeded" in 197 ms)', 'Bicep string(true) = "True"; code compared with "true"', 'Lowercase in Bicep + case-insensitive check + log line when skipped (CR-004)'],
    ['Infra runs failed: "revision with suffix v1-0-0-5 already exists"; app stuck in Failed', 'Session secret regenerated by newGuid() on every infra run, forcing a new revision', 'Seed secret once; infra runs no longer redeploy an existing app; repaired with a new revision (CR-005)'],
    ['On-demand DB backup refused', 'Not supported on burstable SKU', 'Use point-in-time restore point as the DB snapshot (AUT-6)'],
  ], [2.4, 2.6, 2.6]),
);

add(h1('AI Tools Used'),
  p('Tool: Claude (Anthropic) in the Claude desktop app (Claude Code). As in Milestone 1, I state what it did and how I checked it.'),
  table([
    ['What the AI did', 'How I checked it'],
    ['Wrote the Bicep modules, storefront, API, WAF image, pipeline and scripts from my Milestone 1 design', 'Deployed them; tests, smoke tests and evidence commands above; read every module'],
    ['Ran the deployment, the release demonstrations, the rollback test and the evidence commands in my Azure subscription', 'Each result is in evidence/m2 with the exact command and time; I repeated key checks in the portal'],
    ['Diagnosed the four build problems listed above', 'Confirmed each cause before the fix (for example, a traffic-only update succeeded once the secret stopped rotating)'],
    ['Drafted this document', 'I checked every number against the evidence files'],
  ], [3.6, 3.6]),
  p('My own decisions: running the one-time bootstrap that grants the pipeline its rights, keeping a single Owner, accepting the Defender recommendations above, and the design itself (Milestone 1).'),
);

build(process.argv[2], 'Milestone 2: Build Complete', c).then(() => console.log('written', process.argv[2]));
