# Patching (AUT-5)

**Maintenance window:** Sunday 08:00–10:00 UTC (Sunday 02:00–04:00 US Central), the lowest-traffic period.
Changes inside the window still follow the change process (OPS-8).

## Who patches what (shared responsibility)

| Component | Microsoft (provider) patches | I (customer) patch | How / when |
|---|---|---|---|
| Container Apps hosts, Kubernetes, Envoy ingress | Host OS, container runtime, platform | — | Continuous, transparent |
| Storefront image (Node 20 Alpine) | — | Base image, OS packages, npm dependencies | `ci-cd` scheduled run every Sunday 08:00 UTC rebuilds with `--pull --no-cache`, `apk upgrade`; Trivy blocks HIGH/CRITICAL; `npm audit` on every build |
| WAF image (ModSecurity + OWASP CRS) | — | Base image, CRS rule updates | Same scheduled rebuild picks up the newest `owasp/modsecurity-crs:nginx-alpine` |
| Azure Functions (Flex Consumption) | Host OS, Functions host, Node.js runtime patch versions | Node.js major version (20 → 22), npm dependencies | Runtime set in `functions.bicep`; deps audited every build |
| PostgreSQL Flexible Server | OS and PostgreSQL minor versions | Major version upgrades (16 → 17), schema | Custom maintenance window Sunday 08:00 UTC in `database.bicep`; 5-day advance notice by Service Health |
| Storage, Key Vault, ACR, Log Analytics | Everything | Configuration only | n/a |
| Pipeline runners (GitHub-hosted) | GitHub | Action versions (`@v4`, pinned Trivy) | Reviewed each milestone |

## Automation and reporting

* Schedule: `.github/workflows/ci-cd.yml` → `schedule: cron '0 8 * * 0'`.
* The patched build is released with the **same blue-green gate** as a normal release; version `X.Y.Z-pYYYYMMDD`.
* Report: each run's summary lists test results, `npm audit`, the Trivy table and the deployed revision; a failed
  patch run sends the GitHub failure e-mail and production stays on the previous revision.
* PostgreSQL maintenance events appear in the Activity Log (Service Health) in the central workspace.
