#!/usr/bin/env bash
# OPS-9 hygiene audit (READ-ONLY). Finds orphaned resources, unused firewall rules and checks retention settings.
# It changes nothing: every finding is printed with the command that would fix it, to be run under a change request.
#   scripts/evidence/hygiene-audit.sh [days=7] > evidence/m4/OPS-9_hygiene-audit.txt
set -uo pipefail
cd "$(dirname "$0")/../.."
source scripts/env.sh prod
DAYS=${1:-7}
SUB=$(az account show --query id -o tsv)
W=$(az monitor log-analytics workspace show -g "$RG" -n log-ridgeline-prod-cus-01 --query customerId -o tsv)
hdr() { echo; echo "## $*"; }
echo "# OPS-9 hygiene audit, $(date -u +%FT%TZ), look-back ${DAYS} days"

hdr "1. Resource groups in the subscription (anything not ridgeline-* is outside this project)"
az group list --query "[].{name:name,location:location,project:tags.Project}" -o table
echo "Fix for a leftover group (after confirming it is unused): az group delete -n <name>"

hdr "2. Inactive web revisions (kept for rollback; keep the newest 2, remove older)"
az containerapp revision list -g "$RG" -n "$APP" --all --query "sort_by(@,&properties.createdTime)[].{name:name,active:properties.active,traffic:properties.trafficWeight,created:properties.createdTime}" -o table
echo "Note: maxInactiveRevisions=10 in webapp.bicep caps these automatically."

hdr "3. Container images in ACR (tags older than the last 3 releases are candidates)"
for repo in ridgeline-storefront ridgeline-waf; do
  echo "- $repo"; az acr repository show-tags -n "$ACR" --repository "$repo" --orderby time_desc -o tsv 2>/dev/null | awk 'NR<=3{print "    keep   "$0} NR>3{print "    remove "$0}'
done
echo "Fix: az acr repository delete -n $ACR --image <repo>:<tag> --yes"

hdr "4. NSG rules with no matched traffic in ${DAYS} days (candidates for removal or justification)"
az monitor log-analytics query -w "$W" -o table --analytics-query "
AzureDiagnostics | where Category == 'NetworkSecurityGroupRuleCounter' and TimeGenerated > ago(${DAYS}d)
| summarize hits=sum(matchedConnections_d) by nsg=Resource, rule=ruleName_s, direction=direction_s
| order by hits asc" 2>&1 | grep -v '^TableName' || true
echo "Rules never listed above had no counter events at all. Deny rules with 0 hits stay (they are controls, not allowances)."

hdr "5. Private DNS zones and links"
az network private-dns zone list --query "[].{zone:name,rg:resourceGroup,records:numberOfRecordSets,links:numberOfVirtualNetworkLinks}" -o table

hdr "6. Untagged resources (policy should have tagged them)"
az resource list --query "[?tags.Project==null || tags.CostCenter==null].{name:name,rg:resourceGroup,type:type}" -o table

hdr "7. Role assignments whose principal no longer exists"
az role assignment list --all --query "[?principalName==''].{id:principalId,role:roleDefinitionName,scope:scope}" -o table
echo "Fix: az role assignment delete --ids <assignment id>"

hdr "8. Soft-deleted Key Vaults (names held until purge date)"
az keyvault list-deleted --query "[].{name:name,deleted:properties.deletionDate,purge:properties.scheduledPurgeDate}" -o table

hdr "9. Log retention and archive settings"
az monitor log-analytics workspace list --query "[].{workspace:name,retentionDays:retentionInDays,dailyCapGB:workspaceCapping.dailyQuotaGb}" -o table
for t in ContainerAppConsoleLogs_CL FunctionAppLogs AzureDiagnostics AzureActivity; do
  az monitor log-analytics workspace table show -g "$RG" --workspace-name log-ridgeline-prod-cus-01 -n "$t" \
    --query "{table:name,retention:retentionInDays,totalRetention:totalRetentionInDays,plan:plan}" -o tsv 2>/dev/null
done
echo "Archive: set totalRetentionInDays (e.g. 90) on audit tables: az monitor log-analytics workspace table update -g $RG --workspace-name log-ridgeline-prod-cus-01 -n AzureActivity --total-retention-time 90"
echo "Blob retention: DR exports expire after 7 days (hourly) / 28 days (weekly) via lifecycle rules:"
az storage account management-policy show -g rg-ridgeline-dr-wus3-01 --account-name stridgelinedrwus301 --query "policy.rules[].{rule:name,prefix:definition.filters.prefixMatch[0],deleteAfterDays:definition.actions.baseBlob.delete.daysAfterModificationGreaterThan}" -o table

hdr "10. Cost check"
az consumption budget show --budget-name budget-ridgeline-capstone --query "{budget:amount,spent:currentSpend.amount}" -o table 2>/dev/null
