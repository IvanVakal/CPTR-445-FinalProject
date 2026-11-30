// Resource-group-scoped governance: role assignments for the operator and auditor groups (SEC-5)
// and delete locks on the production database and Key Vault (SEC-7).
param operatorRoleId string
param operatorsGroupId string
param auditorsGroupId string

resource pg 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' existing = {
  name: 'psql-ridgeline-prod-cus-01'
}
resource kv 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: 'kv-ridgeline-prod-cus'
}

resource pgLock 'Microsoft.Authorization/locks@2020-05-01' = {
  name: 'lock-psql-cannotdelete'
  scope: pg
  properties: {
    level: 'CanNotDelete'
    notes: 'SEC-7: production database holds confidential customer data. Remove only via change request.'
  }
}

resource kvLock 'Microsoft.Authorization/locks@2020-05-01' = {
  name: 'lock-kv-cannotdelete'
  scope: kv
  properties: {
    level: 'CanNotDelete'
    notes: 'SEC-7: Key Vault holds restricted secrets. Remove only via change request.'
  }
}

resource operators 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, operatorsGroupId, 'ridgeline-operator')
  properties: {
    principalId: operatorsGroupId
    principalType: 'Group'
    roleDefinitionId: operatorRoleId
  }
}

resource auditorsReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, auditorsGroupId, 'reader')
  properties: {
    principalId: auditorsGroupId
    principalType: 'Group'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'acdd72a7-3385-48ef-bd42-f606fba81ae7')
  }
}

resource auditorsLogs 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, auditorsGroupId, 'log-analytics-reader')
  properties: {
    principalId: auditorsGroupId
    principalType: 'Group'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '73c42c96-874c-492b-b04d-ab87d138a893')
  }
}
