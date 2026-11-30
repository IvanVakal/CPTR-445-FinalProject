#!/usr/bin/env bash
# Roll production back to an earlier revision (AUT-4 rollback path, AUT-6).
#   scripts/rollback.sh <prod|dr> [revision]   (default: newest revision that is not live)
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh "${1:?env}"
CUR=$(az containerapp ingress traffic show -g "$RG" -n "$APP" --query "[?weight==\`100\`].revisionName | [0]" -o tsv)
TARGET=${2:-$(az containerapp revision list -g "$RG" -n "$APP" --all --query "sort_by([?name!='$CUR'], &properties.createdTime)[-1].name" -o tsv)}
say "rolling back $APP from $CUR to $TARGET"
START=$(date +%s)
az containerapp revision activate -g "$RG" -n "$APP" --revision "$TARGET" -o none
for i in $(seq 1 60); do
  s=$(az containerapp revision show -g "$RG" -n "$APP" --revision "$TARGET" --query properties.runningState -o tsv)
  [ "$s" = Running ] || [ "$s" = RunningAtMaxScale ] && break; sleep 5
done
az containerapp ingress traffic set -g "$RG" -n "$APP" --revision-weight "$TARGET=100" "$CUR=0" -o none
az containerapp revision label add -g "$RG" -n "$APP" --label production --revision "$TARGET" --no-prompt --yes -o none
FQDN=$(az containerapp show -g "$RG" -n "$APP" --query properties.configuration.ingress.fqdn -o tsv)
curl -fsS "https://$FQDN/health"; echo
az containerapp revision deactivate -g "$RG" -n "$APP" --revision "$CUR" -o none
say "rollback complete in $(( $(date +%s) - START ))s; live revision is $TARGET"
