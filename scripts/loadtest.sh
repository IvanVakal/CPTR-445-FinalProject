#!/usr/bin/env bash
# OPS-4: drive enough concurrency to trigger the HTTP scale rule (50 concurrent requests per replica),
# then stop and watch scale-in. Records replica count every 15 s.
#   scripts/loadtest.sh [prod] [connections=250] [seconds=300]
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh "${1:-prod}"
C=${2:-250}; D=${3:-300}
FQDN=$(az containerapp show -g "$RG" -n "$APP" --query properties.configuration.ingress.fqdn -o tsv)
mkdir -p evidence
OUT=evidence/ops4-replicas-$(date -u +%Y%m%dT%H%MZ).csv
echo "time_utc,replicas" > "$OUT"
watch_replicas() { while true; do echo "$(ts),$(az containerapp replica list -g "$RG" -n "$APP" --query 'length(@)' -o tsv 2>/dev/null)" | tee -a "$OUT"; sleep 15; done; }
watch_replicas & W=$!
say "load: $C connections for ${D}s against https://$FQDN/"
npx --yes autocannon@7 -c "$C" -d "$D" "https://$FQDN/" | tee "evidence/ops4-autocannon-$(date -u +%Y%m%dT%H%MZ).txt"
say "load stopped; observing scale-in for 12 minutes"
sleep 720
kill $W
say "replica log: $OUT"
