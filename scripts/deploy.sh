#!/usr/bin/env bash
# Deploy the environment from this repository (AUT-1, AUT-2, AUT-4).
#   scripts/deploy.sh <prod|dr> infra            # infrastructure only; live app revision is left untouched
#   scripts/deploy.sh <prod|dr> release <tag>     # API code + blue-green web release of image tag <tag>
# Requires: az CLI logged in. Personal values come from env vars (see README).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh "${1:?env}"
MODE=${2:?infra|release}

live_query() { az containerapp show -g "$RG" -n "$APP" --query "$1" -o tsv 2>/dev/null || true; }
live_revision() {
  az containerapp ingress traffic show -g "$RG" -n "$APP" --query "[?weight==\`100\`].revisionName | [0]" -o tsv 2>/dev/null || true
}
# Seed the Key Vault session secret only if it does not exist yet (checked through the management plane).
KV=kv-ridgeline-$SFX
if az resource show --ids "/subscriptions/$(az account show --query id -o tsv)/resourceGroups/$RG/providers/Microsoft.KeyVault/vaults/$KV/secrets/session-secret" -o none 2>/dev/null; then
  export SEED_SESSION_SECRET=false
else
  export SEED_SESSION_SECRET=true
fi
bicep_deploy() {
  az deployment sub create -l "$LOC" -n "$1" -f infra/main.bicep -p "$PARAMS" --only-show-errors \
    --query properties.outputs -o json
}

if [ "$MODE" = infra ]; then
  # Re-apply all infrastructure. An existing web app is left untouched (it changes only in a release run),
  # so an infra run can never create or move a revision.
  if [ -n "$(live_query id)" ]; then export DEPLOY_WEB_APP=false WEB_APP_EXISTS=true; else export DEPLOY_WEB_APP=true WEB_APP_EXISTS=false; fi
  export STOREFRONT_IMAGE=$(live_query "properties.template.containers[?name=='storefront'].image | [0]")
  export WAF_IMAGE=$(live_query "properties.template.containers[?name=='nginx-waf'].image | [0]")
  export APP_VERSION=$(live_query "properties.template.containers[?name=='storefront'] | [0].env[?name=='APP_VERSION'] | [0].value")
  export LIVE_REVISION=$(live_revision)
  export REVISION_SUFFIX=$(live_query "properties.template.revisionSuffix")
  APP_VERSION=${APP_VERSION:-0.0.0}
  say "infra deploy env=$ENVN liveRevision=${LIVE_REVISION:-none} image=${STOREFRONT_IMAGE:-none}"
  bicep_deploy "infra-$ENVN-$(date -u +%Y%m%d%H%M%S)"
  exit 0
fi

[ "$MODE" = release ] || { echo "unknown mode $MODE"; exit 1; }
TAG=${3:?image tag}
export APP_VERSION=${APP_VERSION:-$TAG}
LOGIN=$(az acr show -n "$ACR" --query loginServer -o tsv)
export STOREFRONT_IMAGE="$LOGIN/ridgeline-storefront:$TAG"
export WAF_IMAGE="$LOGIN/ridgeline-waf:$TAG"
export DEPLOY_WEB_APP=true
if [ "$ENVN" != dr ] && [ -n "$(live_query id)" ]; then export WEB_APP_EXISTS=true; else export WEB_APP_EXISTS=false; fi
SUFFIX="v$(echo "$TAG" | tr 'A-Z.+_' 'a-z---' | cut -c1-30)"
export REVISION_SUFFIX=$SUFFIX
NEW="$APP--$SUFFIX"

say "1/5 deploying API package to $FUNC"
( cd app/api && rm -rf ../../api.zip && npm ci --omit=dev --no-audit --no-fund >/dev/null && zip -qr ../../api.zip . -x 'test/*' )
az functionapp deployment source config-zip -g "$RG" -n "$FUNC" --src api.zip --only-show-errors -o none

say "2/5 uploading static content to $ST"
az storage blob upload-batch --account-name "$ST" -d static -s app/storefront/static-content \
  --auth-mode login --overwrite --only-show-errors -o none

if [ "$ENVN" = dr ]; then
  # Recovery site: web tier on App Service (one Container Apps environment per subscription). Cold site, so no
  # blue-green: deploy, then the same smoke tests. The API restores the newest export on its first request.
  say "3/5 deploying recovery web tier on App Service (app-ridgeline-web-$SFX-01)"
  bicep_deploy "release-$ENVN-$SUFFIX" > /tmp/release-outputs.json
  HOST=$(az webapp show -g "$RG" -n "app-ridgeline-web-$SFX-01" --query defaultHostName -o tsv)
  say "4/5 waiting for https://$HOST to answer"
  for i in $(seq 1 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' -m 20 "https://$HOST/health")" = 200 ] && break; sleep 10; done
  say "5/5 smoke testing the recovery site"
  scripts/smoke-test.sh "https://$HOST" "$APP_VERSION"
  say "recovery site live at https://$HOST"
  exit 0
fi

export LIVE_REVISION=$(live_revision)
say "3/5 creating revision $NEW (live: ${LIVE_REVISION:-none -> first release})"
bicep_deploy "release-$ENVN-$SUFFIX" > /tmp/release-outputs.json
FQDN=$(az containerapp show -g "$RG" -n "$APP" --query properties.configuration.ingress.fqdn -o tsv)
DOMAIN=$(az containerapp env show -g "$RG" -n "$CAE" --query properties.defaultDomain -o tsv)

wait_running() {
  for i in $(seq 1 60); do
    s=$(az containerapp revision show -g "$RG" -n "$APP" --revision "$1" --query "properties.runningState" -o tsv 2>/dev/null || echo unknown)
    case "$s" in Running|RunningAtMaxScale) say "revision $1 is $s"; return 0 ;; Failed|Degraded) say "revision $1 is $s"; return 1 ;; esac
    sleep 10
  done
  return 1
}
wait_running "$NEW"

if [ -z "$LIVE_REVISION" ] || [ "$LIVE_REVISION" = "$NEW" ]; then
  say "4/5 first release: $NEW already receives 100% traffic"
  scripts/smoke-test.sh "https://$FQDN" "$APP_VERSION"
  say "5/5 done"
  exit 0
fi

# ---- Blue-green (AUT-4): new revision gets 0% traffic and a 'staging' label until it passes smoke tests ----
az containerapp revision label add -g "$RG" -n "$APP" --label staging --revision "$NEW" --no-prompt --yes -o none
STAGING="https://$APP---staging.$DOMAIN"
say "4/5 smoke testing green revision at $STAGING (production still on $LIVE_REVISION)"
if ! scripts/smoke-test.sh "$STAGING" "$APP_VERSION"; then
  say "SMOKE TEST FAILED - production untouched on $LIVE_REVISION; deactivating $NEW"
  az containerapp revision deactivate -g "$RG" -n "$APP" --revision "$NEW" -o none || true
  exit 1
fi

say "5/5 promoting $NEW to 100% (blue $LIVE_REVISION kept for rollback)"
az containerapp ingress traffic set -g "$RG" -n "$APP" --revision-weight "$NEW=100" "$LIVE_REVISION=0" -o none
az containerapp revision label remove -g "$RG" -n "$APP" --label staging -o none || true
az containerapp revision label add -g "$RG" -n "$APP" --label production --revision "$NEW" --no-prompt --yes -o none
scripts/smoke-test.sh "https://$FQDN" "$APP_VERSION"
sleep 60  # let in-flight requests on blue finish
az containerapp revision deactivate -g "$RG" -n "$APP" --revision "$LIVE_REVISION" -o none
say "release $TAG live as $NEW; previous revision $LIVE_REVISION deactivated (rollback: scripts/rollback.sh $ENVN $LIVE_REVISION)"
