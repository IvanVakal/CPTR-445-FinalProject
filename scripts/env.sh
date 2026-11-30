# Shared naming (ARC-9). Usage: source scripts/env.sh <prod|dr>
case "${1:-prod}" in
  prod) ENVN=prod; LOC=centralus; SFX=prod-cus ;;
  dr)   ENVN=dr;   LOC=westus3;   SFX=dr-wus3 ;;
  *) echo "unknown environment $1" >&2; return 1 ;;
esac
RG=rg-ridgeline-$SFX-01
APP=ca-ridgeline-web-$SFX
FUNC=func-ridgeline-api-$SFX-01
ACR=crridgeline${SFX//-/}01
CAE=cae-ridgeline-$SFX-01
if [ "$ENVN" = dr ]; then ST=stridgelinewebdrwus302; else ST=stridgeline${SFX//-/}01; fi
PARAMS=infra/$ENVN.bicepparam
ts() { date -u +%Y-%m-%dT%H:%M:%SZ; }
say() { echo "[$(ts)] $*"; }
