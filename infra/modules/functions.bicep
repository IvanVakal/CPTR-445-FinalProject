// Serverless API on Azure Functions Flex Consumption (ARC-5), VNet-integrated into snet-app.
// Inbound is restricted to the web subnet only (NET-4 flow 2). Uses a system-assigned managed identity
// for its own storage, the database (Entra token) and the DR export account -- no keys or passwords.
param location string
param sfx string
param tags object
param storageTags object
param appSubnetId string
param webSubnetId string
param workspaceId string
param appInsightsConnectionString string
param dbHost string
param appVersion string
param drExportStorageName string
param exportEnabled bool
param restoreOnEmpty bool

var funcName = 'func-ridgeline-api-${sfx}-01'
var stName = replace('stridgelinefn${sfx}01', '-', '')

resource st 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: stName
  location: location
  tags: storageTags
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    defaultToOAuthAuthentication: true
  }
}

resource blobSvc 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: st
  name: 'default'
}

resource pkg 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobSvc
  name: 'app-package'
}

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: 'asp-ridgeline-api-${sfx}-01'
  location: location
  tags: tags
  kind: 'functionapp'
  sku: { tier: 'FlexConsumption', name: 'FC1' }
  properties: { reserved: true }
}

resource func 'Microsoft.Web/sites@2024-04-01' = {
  name: funcName
  location: location
  tags: tags
  kind: 'functionapp,linux'
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    virtualNetworkSubnetId: appSubnetId
    publicNetworkAccess: 'Enabled'
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: '${st.properties.primaryEndpoints.blob}app-package'
          authentication: { type: 'SystemAssignedIdentity' }
        }
      }
      scaleAndConcurrency: { maximumInstanceCount: 10, instanceMemoryMB: 512 }
      runtime: { name: 'node', version: '20' }
    }
    siteConfig: {
      minTlsVersion: '1.2'
      ftpsState: 'Disabled'
      http20Enabled: true
      ipSecurityRestrictionsDefaultAction: 'Deny'
      ipSecurityRestrictions: [
        {
          name: 'allow-snet-web'
          description: 'Only the storefront (web subnet) may call the API'
          vnetSubnetResourceId: webSubnetId
          action: 'Allow'
          priority: 100
        }
      ]
      scmIpSecurityRestrictionsUseMain: false
      scmIpSecurityRestrictionsDefaultAction: 'Allow'
      appSettings: [
        { name: 'AzureWebJobsStorage__accountName', value: st.name }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: appInsightsConnectionString }
        { name: 'PGHOST', value: dbHost }
        { name: 'PGPORT', value: '5432' }
        { name: 'PGDATABASE', value: 'ridgeline' }
        { name: 'PGUSER', value: funcName }
        { name: 'APP_VERSION', value: appVersion }
        { name: 'DR_STORAGE_ACCOUNT', value: drExportStorageName }
        { name: 'EXPORT_ENABLED', value: exportEnabled ? 'true' : 'false' }
        { name: 'RESTORE_ON_EMPTY', value: restoreOnEmpty ? 'true' : 'false' }
      ]
    }
  }
}

var roles = [
  'b7e6dc6d-f1e8-4753-8033-0f276bb0955b' // Storage Blob Data Owner
  '974c5e8b-45b9-4653-ba55-5f855dd0fb88' // Storage Queue Data Contributor
  '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3' // Storage Table Data Contributor
]
resource fnStorageRoles 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for r in roles: {
  name: guid(st.id, funcName, r)
  scope: st
  properties: {
    principalId: func.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', r)
  }
}]

resource diag 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'diag-to-log'
  scope: func
  properties: {
    workspaceId: workspaceId
    logs: [{ category: 'FunctionAppLogs', enabled: true }]
    metrics: [{ category: 'AllMetrics', enabled: true }]
  }
}

resource stDiag 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'diag-to-log'
  scope: blobSvc
  properties: {
    workspaceId: workspaceId
    metrics: [{ category: 'Transaction', enabled: true }]
  }
}

output name string = func.name
output principalId string = func.identity.principalId
output hostName string = func.properties.defaultHostName
