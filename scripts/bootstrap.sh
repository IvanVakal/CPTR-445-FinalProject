#!/usr/bin/env bash
# One-time setup run by the subscription Owner (the only Owner, SEC-5). Creates:
#  - the pipeline identity (user-assigned managed identity + GitHub OIDC federation, so no client secret exists)
#  - its least-privilege roles: Contributor + a CONDITIONED RBAC Administrator that can only grant the
#    data-plane roles the workload needs (it cannot grant Owner/Contributor/User Access Administrator)
#  - the operator and auditor Entra groups (SEC-5)
#  - the GitHub Actions secrets/variables the pipeline reads
# Usage: ALERT_EMAIL=you@example.com scripts/bootstrap.sh
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh prod
REPO=${REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}
SUB=$(az account show --query id -o tsv)
TENANT=$(az account show --query tenantId -o tsv)
ME_ID=$(az ad signed-in-user show --query id -o tsv)
ME_UPN=$(az ad signed-in-user show --query userPrincipalName -o tsv)
TAGS="Owner=ivanvakal Environment=prod Project=ridgeline-capstone CostCenter=CC-300-Shared"

az group create -n "$RG" -l "$LOC" --tags $TAGS -o none
az identity create -g "$RG" -n id-ridgeline-github-cus-01 -l "$LOC" --tags $TAGS -o none
PIPE_CLIENT=$(az identity show -g "$RG" -n id-ridgeline-github-cus-01 --query clientId -o tsv)
PIPE_PRINCIPAL=$(az identity show -g "$RG" -n id-ridgeline-github-cus-01 --query principalId -o tsv)
az identity federated-credential create -g "$RG" --identity-name id-ridgeline-github-cus-01 -n github-main \
  --issuer https://token.actions.githubusercontent.com --subject "repo:$REPO:ref:refs/heads/main" \
  --audiences api://AzureADTokenExchange -o none 2>/dev/null || true
# GitHub may send the immutable-ID subject format (owner@ownerId/repo@repoId); trust that form too.
OWNER_ID=$(gh api "repos/$REPO" -q .owner.id); REPO_ID=$(gh api "repos/$REPO" -q .id)
az identity federated-credential create -g "$RG" --identity-name id-ridgeline-github-cus-01 -n github-main-immutable \
  --issuer https://token.actions.githubusercontent.com \
  --subject "repo:${REPO%%/*}@$OWNER_ID/${REPO#*/}@$REPO_ID:ref:refs/heads/main" \
  --audiences api://AzureADTokenExchange -o none 2>/dev/null || true

az role assignment create --assignee-object-id "$PIPE_PRINCIPAL" --assignee-principal-type ServicePrincipal \
  --role Contributor --scope "/subscriptions/$SUB" -o none
# AcrPull, AcrPush, Key Vault Secrets User, Storage Blob Data Reader/Contributor/Owner, Queue + Table Data Contributor,
# Azure Maps Data Reader (added by CR-011)
ALLOWED="7f951dda-4ed3-4680-a7ca-43fe172d538d, 8311e382-0749-4cb8-b61a-304f252e45ec, 4633458b-17de-408a-b874-0445c86b69e6, 2a2b9908-6ea1-4ae2-8e65-a410df84e7d1, ba92f5b4-2d11-453d-a403-e96b0029c9fe, b7e6dc6d-f1e8-4753-8033-0f276bb0955b, 974c5e8b-45b9-4653-ba55-5f855dd0fb88, 0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3, 423170ca-a8f6-4b0f-8487-9e4eb8f49bfa"
COND="((!(ActionMatches{'Microsoft.Authorization/roleAssignments/write'})) OR (@Request[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {$ALLOWED})) AND ((!(ActionMatches{'Microsoft.Authorization/roleAssignments/delete'})) OR (@Resource[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {$ALLOWED}))"
az role assignment create --assignee-object-id "$PIPE_PRINCIPAL" --assignee-principal-type ServicePrincipal \
  --role "Role Based Access Control Administrator" --scope "/subscriptions/$SUB" \
  --condition "$COND" --condition-version 2.0 -o none

for g in operators auditors; do
  az ad group show -g grp-ridgeline-$g >/dev/null 2>&1 || \
    az ad group create --display-name grp-ridgeline-$g --mail-nickname grp-ridgeline-$g \
      --description "Ridgeline capstone $g (SEC-5)" -o none
done

gh secret set AZURE_CLIENT_ID -R "$REPO" -b "$PIPE_CLIENT"
gh secret set AZURE_TENANT_ID -R "$REPO" -b "$TENANT"
gh secret set AZURE_SUBSCRIPTION_ID -R "$REPO" -b "$SUB"
gh secret set DB_ADMIN_UPN -R "$REPO" -b "$ME_UPN"
gh secret set ALERT_EMAIL -R "$REPO" -b "${ALERT_EMAIL:?set ALERT_EMAIL}"
gh variable set DB_ADMIN_OBJECT_ID -R "$REPO" -b "$ME_ID"
gh variable set PIPELINE_PRINCIPAL_ID -R "$REPO" -b "$PIPE_PRINCIPAL"
echo "Bootstrap complete. Pipeline identity principalId=$PIPE_PRINCIPAL"
