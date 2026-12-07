#!/usr/bin/env bash
# Live fault for the Milestone 4 demo (TRB-1, runbook entry 2 "Blocked port"), logged as CR-015.
#   scripts/demo-fault.sh inject   flips rule Allow-Postgres-From-App (5432 from the app subnet) to DENY:
#                                  a bad firewall change. (A separate deny rule cannot go above it: the
#                                  allow rule already has the highest priority Azure allows, 100.)
#   scripts/demo-fault.sh watch    polls /health/deep every 5 s until it fails (shows the outage starting)
#   scripts/demo-fault.sh fix      sets the rule back to Allow and polls until healthy; prints the recovery time
# State (T0 = inject time) is kept in /tmp/ridgeline-demo-t0 so "fix" can state the outage length.
set -uo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh prod
NSG=nsg-data-prod-cus
RULE=Allow-Postgres-From-App
SITE=https://ca-ridgeline-web-prod-cus.ashyplant-86e7e949.centralus.azurecontainerapps.io
T0F=/tmp/ridgeline-demo-t0
deep() { python3 -I -c "
import urllib.request,urllib.error,sys
try: r=urllib.request.urlopen(sys.argv[1]+'/health/deep',timeout=20); print(r.status, r.read().decode()[:140])
except urllib.error.HTTPError as e: print(e.code, e.read().decode()[:140].replace(chr(10),' '))
except Exception as e: print('ERR', e)" "$SITE"; }
access() { az network nsg rule update -g "$RG" --nsg-name "$NSG" -n "$RULE" --access "$1" --query access -o tsv --only-show-errors; }

case "${1:-}" in
  inject)
    a=$(access Deny) || { say "inject FAILED: nothing changed"; exit 1; }
    date +%s > "$T0F"; say "fault injected: $NSG/$RULE access is now $a (5432 from the app subnet)"
    say "existing DB connections close after 30 s idle; new ones are then blocked (expect 503 within ~1 min)";;
  watch)
    for i in $(seq 1 36); do r=$(deep); say "/health/deep -> $r"; case "$r" in 200*) sleep 5;; *) break;; esac; done;;
  fix)
    a=$(access Allow) || { say "fix FAILED: run scripts/deploy.sh prod infra"; exit 1; }
    say "$NSG/$RULE access is now $a"
    for i in $(seq 1 60); do r=$(deep); say "/health/deep -> $r"; case "$r" in 200*) break;; *) sleep 5;; esac; done
    if [ -f "$T0F" ]; then s=$(( $(date +%s) - $(cat "$T0F") )); say "outage window from injection to healthy: $((s/60)) min $((s%60)) s"; rm -f "$T0F"; fi;;
  *) echo "usage: $0 inject|watch|fix"; exit 1;;
esac
