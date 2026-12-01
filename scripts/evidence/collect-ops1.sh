#!/usr/bin/env bash
# OPS-1: which resources send logs/metrics to the central workspace (read-only).
set -uo pipefail
SUB=$(az account show --query id -o tsv)
echo "# OPS-1 diagnostic settings, collected $(date -u +%FT%TZ)"
echo "## Subscription activity log"
az monitor diagnostic-settings subscription list --query "value[].{name:name,workspace:workspaceId,categories:join(',',logs[?enabled].category)}" -o table
for RG in rg-ridgeline-prod-cus-01 rg-ridgeline-dr-wus3-01; do
  echo; echo "## $RG"
  printf "%-46s %-42s %s\n" RESOURCE TYPE "DIAGNOSTIC SETTING -> WORKSPACE"
  az resource list -g $RG --query "[].{id:id,name:name,type:type}" -o tsv | while IFS=$'\t' read -r id name type; do
    ids="$id"
    case "$type" in Microsoft.Storage/storageAccounts) ids="$id/blobServices/default";; esac
    d=$(az monitor diagnostic-settings list --resource "$ids" --query "[].{n:name,w:workspaceId}" -o tsv 2>/dev/null | awk -F'\t' '{split($2,a,"/"); print $1" -> "a[length(a)]}' | paste -sd';' -)
    case "$type" in
      Microsoft.App/managedEnvironments) d="${d:-appLogsConfiguration -> $(az containerapp env show --ids "$id" --query properties.appLogsConfiguration.destination -o tsv) (console + system logs)}";;
      Microsoft.Insights/components) d="${d:-workspace-based -> $(az resource show --ids "$id" --query properties.WorkspaceResourceId -o tsv | awk -F/ '{print $NF}')}";;
    esac
    printf "%-46s %-42s %s\n" "$name" "$type" "${d:-(none: no diagnostic categories / not applicable)}"
  done
done
