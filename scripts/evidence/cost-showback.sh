#!/usr/bin/env bash
# OPS-6 showback: actual cost grouped by the CostCenter tag (and resource group) for the project period.
# Cost Management data lags 8-24 h behind usage.
set -euo pipefail
SUB=$(az account show --query id -o tsv)
FROM=${1:-2026-11-01}; TO=${2:-$(date -u +%F)}
BODY=$(printf '{"type":"ActualCost","timeframe":"Custom","timePeriod":{"from":"%sT00:00:00Z","to":"%sT23:59:59Z"},"dataset":{"granularity":"None","aggregation":{"cost":{"name":"Cost","function":"Sum"}},"grouping":[{"type":"TagKey","name":"CostCenter"},{"type":"Dimension","name":"ResourceGroupName"}]}}' "$FROM" "$TO")
echo "Showback by CostCenter, $FROM .. $TO (USD)"
az rest --method post --url "https://management.azure.com/subscriptions/$SUB/providers/Microsoft.CostManagement/query?api-version=2023-03-01" \
  --body "$BODY" --query "properties.rows" -o tsv | awk -F'\t' '{cc=($3==""||$3=="None")?"(untagged)":$3; printf "%-16s %-28s %8.2f\n", cc, $4, $1; t[cc]+=$1; s+=$1} END {print "---"; for (k in t) printf "%-16s %37.2f\n", k, t[k]; printf "%-16s %37.2f\n", "TOTAL", s}'
az consumption budget show --budget-name budget-ridgeline-capstone --query "{budget:amount,spent:currentSpend.amount}" -o tsv 2>/dev/null | awk '{printf "Budget %s USD, spent %.2f USD (%.1f%%)\n", $1, $2, 100*$2/$1}'
