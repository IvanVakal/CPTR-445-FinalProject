#!/usr/bin/env bash
# Smoke tests run against a revision before it receives production traffic (AUT-2 gate).
#   scripts/smoke-test.sh <base-url> <expected-version>
set -uo pipefail
BASE=${1:?url}; WANT=${2:?version}; FAIL=0
check() { if eval "$2"; then echo "  PASS  $1"; else echo "  FAIL  $1"; FAIL=1; fi; }

echo "Smoke testing $BASE (expect version $WANT)"
for i in $(seq 1 30); do
  v=$(curl -fsS --max-time 10 "$BASE/health" 2>/dev/null | sed -n 's/.*"version":"\([^"]*\)".*/\1/p')
  [ "$v" = "$WANT" ] && break; sleep 6
done
check "GET /health reports version $WANT"           '[ "$v" = "$WANT" ]'
check "GET /health/deep reaches API and database"    'curl -fsS --max-time 20 "$BASE/health/deep" | grep -q "\"db\":\"ok\""'
check "GET / renders the catalog from the database"  'curl -fsS --max-time 20 "$BASE/" | grep -q "Summit 38L Backpack"'
check "GET /product/1 renders"                       '[ "$(curl -s -o /dev/null -w "%{http_code}" --max-time 20 "$BASE/product/1")" = 200 ]'
check "GET /static/tent.svg served from Blob Storage" '[ "$(curl -s -o /dev/null -w "%{http_code}" --max-time 20 "$BASE/static/tent.svg")" = 200 ]'
check "WAF blocks an XSS probe with 403"             '[ "$(curl -s -o /dev/null -w "%{http_code}" --max-time 20 "$BASE/?q=<script>alert(1)</script>")" = 403 ]'
check "Plain HTTP is not served (redirect or refused)" '[ "$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 "${BASE/https:/http:}/health")" != 200 ]'
[ $FAIL = 0 ] && echo "Smoke tests passed" || echo "Smoke tests FAILED"
exit $FAIL
