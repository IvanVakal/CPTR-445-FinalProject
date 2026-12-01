// Key Vault for all secrets (SEC-3). RBAC mode, soft delete + purge protection.
// The CanNotDelete lock (SEC-7) is applied by governance.bicep (needs Owner).
param location string
param name string
param tags object
param workspaceId string
@secure()
param sessionSecret string
param seedSessionSecret bool = true

resource kv 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: name
  location: location
  tags: tags
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 7
    enablePurgeProtection: true
    publicNetworkAccess: 'Enabled'
    networkAcls: { defaultAction: 'Allow', bypass: 'AzureServices' }
  }
}

resource secret 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = if (seedSessionSecret) {
  parent: kv
  name: 'session-secret'
  properties: {
    value: sessionSecret
    contentType: 'text/plain'
    attributes: { enabled: true }
  }
}

resource diag 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'diag-to-log'
  scope: kv
  properties: {
    workspaceId: workspaceId
    logs: [{ categoryGroup: 'audit', enabled: true }]
    metrics: [{ category: 'AllMetrics', enabled: true }]
  }
}

output name string = kv.name
output uri string = kv.properties.vaultUri
