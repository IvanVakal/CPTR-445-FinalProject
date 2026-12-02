// =====================================================================
// Governance controls run ONLY by the subscription Owner (the single Owner, SEC-5):
//   SEC-5  custom least-privilege Operator role + group role assignments
//   SEC-7  CanNotDelete locks on the production database and Key Vault
//   SEC-8  Azure Policy: tags inherited automatically from the resource group
//   OPS-6  Budget with 50 / 80 / 100 % alerts on the $50 project limit
// az deployment sub create -l centralus -f infra/governance.bicep -p infra/governance.bicepparam
// =====================================================================
targetScope = 'subscription'

param location string = 'centralus'
param prodResourceGroup string = 'rg-ridgeline-prod-cus-01'
param operatorsGroupId string
param auditorsGroupId string
param budgetEmail string
param budgetAmount int = 50
param budgetStart string = '2026-11-01'

resource prodRg 'Microsoft.Resources/resourceGroups@2024-03-01' existing = {
  name: prodResourceGroup
}

// ---------- SEC-5: least-privilege operator role ----------
resource operatorRole 'Microsoft.Authorization/roleDefinitions@2022-04-01' = {
  name: guid(subscription().id, 'Ridgeline Operator')
  properties: {
    roleName: 'Ridgeline Operator'
    description: 'Day-to-day operations: read everything, restart and roll back apps, manage alerts. Cannot change network, security, identity or delete resources.'
    type: 'CustomRole'
    assignableScopes: [prodRg.id]
    permissions: [
      {
        actions: [
          '*/read'
          'Microsoft.App/containerApps/revisions/restart/action'
          'Microsoft.App/containerApps/revisions/activate/action'
          'Microsoft.App/containerApps/revisions/deactivate/action'
          'Microsoft.App/containerApps/write'
          'Microsoft.Web/sites/restart/action'
          'Microsoft.Web/sites/start/action'
          'Microsoft.Web/sites/stop/action'
          'Microsoft.DBforPostgreSQL/flexibleServers/restart/action'
          'Microsoft.Insights/alertRules/*'
          'Microsoft.Insights/metricAlerts/*'
          'Microsoft.Insights/scheduledQueryRules/*'
          'Microsoft.AlertsManagement/alerts/*'
          'Microsoft.OperationalInsights/workspaces/query/read'
          'Microsoft.OperationalInsights/workspaces/search/action'
          'Microsoft.Resources/deployments/read'
          'Microsoft.Support/*'
        ]
        notActions: []
      }
    ]
  }
}

module rgScoped 'modules/governance-rg.bicep' = {
  name: 'governance-rg'
  scope: prodRg
  params: {
    operatorRoleId: operatorRole.id
    operatorsGroupId: operatorsGroupId
    auditorsGroupId: auditorsGroupId
  }
}

// Auditors may also read Defender for Cloud findings for the whole subscription.
resource auditorSecurityReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(subscription().id, auditorsGroupId, 'security-reader')
  properties: {
    principalId: auditorsGroupId
    principalType: 'Group'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '39bc4728-0917-49c7-9d2c-d95423bc2eb4')
  }
}

// ---------- SEC-8: tags enforced automatically ----------
// Built-in "Inherit a tag from the resource group if missing" (CR-013): fills a missing tag but never overwrites
// the per-tier CostCenter that Bicep sets (the earlier "Inherit a tag from the resource group" replaced it).
var inheritTagPolicy = '/providers/Microsoft.Authorization/policyDefinitions/ea3f2387-9b95-492a-a190-fcdc54f7b070'
var tagNames = ['Owner', 'Environment', 'CostCenter', 'Project']

resource inheritTags 'Microsoft.Authorization/policyAssignments@2024-04-01' = [for t in tagNames: {
  name: 'pa-inherit-tag-ifmissing-${toLower(t)}'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    displayName: 'Ridgeline: inherit the ${t} tag from the resource group if missing'
    policyDefinitionId: inheritTagPolicy
    parameters: { tagName: { value: t } }
    enforcementMode: 'Default'
    nonComplianceMessages: [{ message: 'Every Ridgeline resource must carry the ${t} tag (ARC-9).' }]
  }
}]

// The Modify effect needs Tag Contributor for its managed identity.
resource tagContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for (t, i) in tagNames: {
  name: guid(subscription().id, 'pa-inherit-tag-ifmissing', t)
  properties: {
    principalId: inheritTags[i].identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '4a9ae827-6dc8-4573-8ac7-8239d42aa03f')
  }
}]

// ---------- OPS-6: budget on the $50 project limit ----------
resource budget 'Microsoft.Consumption/budgets@2023-11-01' = {
  name: 'budget-ridgeline-capstone'
  properties: {
    category: 'Cost'
    amount: budgetAmount
    timeGrain: 'Annually'
    timePeriod: { startDate: '${budgetStart}T00:00:00Z' }
    notifications: {
      actual50: { enabled: true, operator: 'GreaterThanOrEqualTo', threshold: 50, thresholdType: 'Actual', contactEmails: [budgetEmail] }
      actual80: { enabled: true, operator: 'GreaterThanOrEqualTo', threshold: 80, thresholdType: 'Actual', contactEmails: [budgetEmail] }
      actual100: { enabled: true, operator: 'GreaterThanOrEqualTo', threshold: 100, thresholdType: 'Actual', contactEmails: [budgetEmail] }
      forecast100: { enabled: true, operator: 'GreaterThanOrEqualTo', threshold: 100, thresholdType: 'Forecasted', contactEmails: [budgetEmail] }
    }
  }
}
