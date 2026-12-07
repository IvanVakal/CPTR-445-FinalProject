#!/usr/bin/env bash
# OPS-9 cleanup under change record CR-014. Applies the fixes found by hygiene-audit.sh and logs every step.
#   scripts/evidence/hygiene-cleanup.sh     (writes evidence/m4/OPS-9_cleanup-cr014.txt)
# Removes: one unused NSG rule, role assignments of deleted identities, an empty resource group,
# container images older than the newest 3 releases. Sets log retention/archive and tags two untagged resources.
set -uo pipefail
cd "$(dirname "$0")/../.."
source scripts/env.sh prod
L=evidence/m4/OPS-9_cleanup-cr014.txt
SITE=https://ca-ridgeline-web-prod-cus.ashyplant-86e7e949.centralus.azurecontainerapps.io
{
echo "# CR-014 OPS-9 cleanup, started $(ts)"

echo; echo "## 1. Remove unused NSG rule Allow-Data-IntraSubnet (prod + DR); DB high availability is disabled"
for p in "rg-ridgeline-prod-cus-01 nsg-data-prod-cus" "rg-ridgeline-dr-wus3-01 nsg-data-dr-wus3"; do
  set -- $p
  if az network nsg rule show -g "$1" --nsg-name "$2" -n Allow-Data-IntraSubnet -o none 2>/dev/null; then
    az network nsg rule delete -g "$1" --nsg-name "$2" -n Allow-Data-IntraSubnet && echo "deleted $2/Allow-Data-IntraSubnet"
  else echo "$2: rule not present"; fi
  az network nsg rule list -g "$1" --nsg-name "$2" --query "[].[priority,name,access]" -o tsv | sed "s/^/  $2 now: /"
done

echo; echo "## 2. Remove role assignments whose principal no longer exists (identities from the DR drill)"
for id in $(az role assignment list --all --query "[?principalName==''].id" -o tsv); do
  az role assignment delete --ids "$id" && echo "deleted ${id##*/roleAssignments/} on ${id%%/providers/Microsoft.Authorization*}"
done

echo; echo "## 3. Delete the empty resource group Ridgeline_Outfitters"
n=$(az resource list -g Ridgeline_Outfitters --query "length(@)" -o tsv 2>/dev/null || echo missing)
echo "resources in group: $n"
if [ "$n" = 0 ]; then az group delete -n Ridgeline_Outfitters --yes && echo "deleted Ridgeline_Outfitters"; fi

echo; echo "## 4. Remove container images older than the newest 3 releases"
for repo in ridgeline-storefront ridgeline-waf; do
  for tag in $(az acr repository show-tags -n "$ACR" --repository "$repo" --orderby time_desc -o tsv | tail -n +4); do
    az acr repository delete -n "$ACR" --image "$repo:$tag" --yes -o none && echo "deleted $repo:$tag"
  done
  echo "$repo kept: $(az acr repository show-tags -n "$ACR" --repository "$repo" --orderby time_desc -o tsv | tr '\n' ' ')"
done

echo; echo "## 5. Log retention (interactive) and archive (total) per table"
for ws in "rg-ridgeline-prod-cus-01 log-ridgeline-prod-cus-01" "rg-ridgeline-dr-wus3-01 log-ridgeline-dr-wus3-01"; do
  set -- $ws; g=$1; w=$2
  for t in "AzureActivity 90 365" "FunctionAppLogs 30 90" "AzureMetrics 30 90"; do
    set -- $t
    az monitor log-analytics workspace table update -g "$g" --workspace-name "$w" -n "$1" --retention-time "$2" --total-retention-time "$3" \
      --query "[name,retentionInDays,totalRetentionInDays]" -o tsv 2>/dev/null | tr '\n' ' ' | sed "s/^/  $w: /; s/$/\n/" || echo "  $w: $1 not present"
  done
done

echo; echo "## 6. Tag the auto-created Application Insights resources (ARC-9)"
az resource list -g "$RG" --query "[?tags.Project==null].id" -o tsv | while IFS= read -r id; do   # names contain spaces
  az resource tag --ids "$id" --is-incremental --tags Owner="Ivan Vakal" Environment=prod CostCenter=CC-300-Shared Project=ridgeline-capstone -o none \
    && echo "tagged ${id##*/}"
done

echo; echo "## 7. Verify the service"
python3 -I -c "import urllib.request,sys; print('/health/deep', urllib.request.urlopen(sys.argv[1]+'/health/deep', timeout=30).read().decode())" "$SITE"
echo "finished $(ts)"
} 2>&1 | grep -v '^WARNING' | tee "$L"
