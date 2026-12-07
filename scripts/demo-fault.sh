#!/usr/bin/env bash
# Live fault for the Milestone 4 demo (TRB-1, runbook entry 2 "Blocked port"), logged as CR-015.
#   scripts/demo-fault.sh inject   adds a DENY for PostgreSQL (5432) from the app subnet, above the allow rule
#   scripts/demo-fault.sh watch    polls /health/deep every 5 s until it fails (shows the outage starting)
#   scripts/demo-fault.sh fix      removes the deny rule and polls until healthy; prints the recovery time
# State (T0 = inject time) is kept in /tmp/ridgeline-demo-t0 so "fix" can state the outage length.
set -uo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh prod
NSG=nsg-data-prod-cus
RULE=Deny-Postgres-From-App-DEMO
SITE=https://ca-ridgeline-web-prod-cus.ashyplant-86e7e949.centralus.azurecontainerapps.io
T0F=/tmp/ridgeline-demo-t0
deep() { python3 -I -c "
import urllib.request,urllib.error,sys
try: r=urllib.request.urlopen(sys.argv[1]+'/health/deep',timeout=20); print(r.status, r.read().decode()[:140])
except urllib.error.HTTPError as e: print(e.code, e.read().decode()[:140].replace(chr(10),' '))
except Exception as e: print('ERR', e)" "$SITE"; }

case "${1:-}" in
  inject)
    az network nsg rule create -g "$RG" --nsg-name "$NSG" -n "$RULE" --priority 90 --direction Inbound --access Deny \
      --protocol Tcp --source-address-prefixes 10.10.11.0/24 --destination-address-prefixes 10.10.12.0/24 \
      --destination-port-ranges 5432 --description "CR-015 live demo fault" -o none --only-show-errors
    date +%s > "$T0F"; say "fault injected: $NSG/$RULE (priority 90, Deny 5432 from app subnet)"
    say "existing DB connections close after 30 s idle; new ones are then blocked (expect 503 within ~1 min)";;
  watch)
    for i in $(seq 1 36); do r=$(deep); say "/health/deep -> $r"; case "$r" in 200*) sleep 5;; *) break;; esac; done;;
  fix)
    az network nsg rule delete -g "$RG" --nsg-name "$NSG" -n "$RULE" --only-show-errors && say "deny rule removed"
    for i in $(seq 1 60); do r=$(deep); say "/health/deep -> $r"; case "$r" in 200*) break;; *) sleep 5;; esac; done
    if [ -f "$T0F" ]; then s=$(( $(date +%s) - $(cat "$T0F") )); say "outage window from injection to healthy: $((s/60)) min $((s%60)) s"; fi;;
  *) echo "usage: $0 inject|watch|fix"; exit 1;;
esac
