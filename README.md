# Ridgeline Outfitters on Azure — CPTR 445 Capstone

A production-style, multi-tier online store for the fictional retailer **Ridgeline Outfitters**, built on
Microsoft Azure and fully deployable from this repository.

| | |
|---|---|
| **Student** | Ivan Vakal |
| **Course** | CPTR 445 Cloud Design and Computing |
| **Primary region** | Central US (`centralus`) |
| **Recovery region** | West US 3 (`westus3`), cold site |
| **Live site** | see the latest `ci-cd` run summary / `az containerapp show` output |

![Architecture](docs/architecture.png)

## The application

Customers browse the catalog, open product pages, add items to a cart (signed cookie) and place orders.

| Tier | What it is | Azure service | Code |
|---|---|---|---|
| Filtering layer | NGINX + ModSecurity + OWASP Core Rule Set (blocking) | sidecar container in each web replica | [`app/waf`](app/waf) |
| Web | Node.js/Express storefront, server-rendered pages | Azure Container Apps, 2–5 replicas, VNet-integrated | [`app/storefront`](app/storefront) |
| Application | REST API: catalog, orders, hourly off-region export | Azure Functions, Flex Consumption, VNet-integrated | [`app/api`](app/api) |
| Data | PostgreSQL 16, private access only, Entra-only auth | Azure Database for PostgreSQL Flexible Server | [`app/api/src/schema.sql`](app/api/src/schema.sql) |
| Static content | product images | Storage account, Hot, GRS | [`app/storefront/static-content`](app/storefront/static-content) |

**No passwords exist in this system.** The API signs in to PostgreSQL with its managed identity (Entra token),
the storefront reads Blob Storage and Key Vault with a user-assigned managed identity, images are pulled from
ACR with that identity, and GitHub Actions signs in to Azure with OIDC federation.

## Repository layout

```
infra/                     Infrastructure as code (Bicep)              AUT-1
  main.bicep               subscription-scope entry point (creates the resource groups)
  prod.bicepparam          production, Central US
  dr.bicepparam            cold recovery site, West US 3
  governance.bicep         Owner-only: custom role, locks, policy, budget   SEC-5/7/8, OPS-6
  modules/                 one module per concern: network, monitoring, keyvault, storage,
                           acr, database, functions, webapp, alerts, dr-storage, workload
app/storefront/            web tier (Express) + unit tests + Dockerfile
app/api/                   Azure Functions API + unit tests
app/waf/                   WAF sidecar image
scripts/
  bootstrap.sh             one-time: pipeline identity (OIDC), groups, GitHub settings
  deploy.sh                infra | release (blue-green) for prod or dr
  smoke-test.sh            release gate
  rollback.sh              shift traffic back to an earlier revision
  loadtest.sh              autoscale test (OPS-4)
  evidence/                commands that produce the evidence (collect-m2, collect-ops1, cost-showback,
                           mfa-claims, hygiene-audit for OPS-9)
reports/                   builds the milestone Word documents; refresh-m3.sh re-queries live data
.github/workflows/
  ci-cd.yml                test → infra → build+scan → staging revision → smoke gate → production → tag
  rollback.yml             one-click rollback
  dr-failover.yml          build the West US 3 recovery site from source
docs/                      runbook, continuity plan, decommission plan, patching, access management,
                           change records CR-001..CR-010, KQL
VERSION                    release version (shown in the site footer, /health and every log line)
```

## How to deploy into an empty subscription

Prerequisites: Azure CLI ≥ 2.60 with Bicep, GitHub CLI, Owner on the subscription.

```bash
# 1. one-time, as the subscription Owner
ALERT_EMAIL=<you> scripts/bootstrap.sh

# 2. infrastructure (also what the pipeline runs on every commit)
export DB_ADMIN_OBJECT_ID=$(az ad signed-in-user show --query id -o tsv)
export DB_ADMIN_UPN=$(az ad signed-in-user show --query userPrincipalName -o tsv)
export ALERT_EMAIL=<you> PIPELINE_PRINCIPAL_ID=<from bootstrap>
scripts/deploy.sh prod infra

# 3. application: push to main and the pipeline builds, tests and releases
git push origin main

# 4. governance (Owner only)
export OPERATORS_GROUP_ID=$(az ad group show -g grp-ridgeline-operators --query id -o tsv)
export AUDITORS_GROUP_ID=$(az ad group show -g grp-ridgeline-auditors --query id -o tsv)
az deployment sub create -l centralus -f infra/governance.bicep -p infra/governance.bicepparam
```

Nothing else is configured by hand. Personal values (object ID, UPN, e-mail) are read from environment
variables / GitHub Actions variables, so they are not stored in the repository.

## Releases

* `VERSION` holds the semantic version. Every push to `main` builds image tag `<version>-<run>`.
* The new revision starts with **0 % traffic** and the `staging` label; `scripts/smoke-test.sh` must pass
  against the staging URL before traffic moves (blue-green). Production is never touched by a failed build.
* After promotion the pipeline tags the commit `v<version>` and creates a GitHub release.
* The running version is visible in the page footer, `GET /health`, the `X-App-Version` header and every log line.
* Rollback: run the **rollback** workflow, or `scripts/rollback.sh prod [revision]`.

## Naming and tags

`<type>-ridgeline-<env>-<region>-<nn>` (Cloud Adoption Framework abbreviations), e.g. `psql-ridgeline-prod-cus-01`.
Every resource carries `Owner`, `Environment`, `CostCenter`, `Project`; Azure Policy copies missing tags from the
resource group.

## AI tools used

Claude (Anthropic) in the Claude desktop app was used to draft the Bicep modules, application code, pipeline,
scripts and documentation from my Milestone 1 design. I reviewed and ran every part, and I can explain each design decision.
