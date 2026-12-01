// Web tier for the recovery site (BCD-3) on App Service for Containers.
// Why not Container Apps here: Azure for Students allows ONE Container Apps environment per subscription and
// production holds it, so the 2026-12-01 DR drill could not create a second one (MaxNumberOfGlobalEnvironmentsInSubExceeded).
// Same images, same WAF-in-front design: nginx-waf is the main container (port 8080) and the storefront runs as a
// sidecar on localhost:3000. Same user-assigned identity pattern: ACR pull, Key Vault reference and Blob read, no secrets.
param location string
param sfx string
param tags object
param webSubnetId string
param workspaceId string
param acrName string
param keyVaultName string
param staticStorageName string
param deployApp bool
param storefrontImage string
param wafImage string
param appVersion string
param apiBaseUrl string

var appName = 'app-ridgeline-web-${sfx}-01'

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = { name: acrName }
resource kv 'Microsoft.KeyVault/vaults@2023-07-01' existing = { name: keyVaultName }
resource st 'Microsoft.Storage/storageAccounts@2023-05-01' existing = { name: staticStorageName }

resource uami 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-ridgeline-web-${sfx}-01'
  location: location
  tags: tags
}

resource acrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(acr.id, uami.id, 'acrpull')
  scope: acr
  properties: {
    principalId: uami.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')
  }
}
resource kvUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(kv.id, uami.id, 'kv-secrets-user')
  scope: kv
  properties: {
    principalId: uami.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '4633458b-17de-408a-b874-0445c86b69e6')
  }
}
resource blobReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(st.id, uami.id, 'blob-reader')
  scope: st
  properties: {
    principalId: uami.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1')
  }
}

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: 'asp-ridgeline-web-${sfx}-01'
  location: location
  tags: tags
  kind: 'linux'
  sku: { name: 'B1', tier: 'Basic' }
  properties: { reserved: true }
}

resource site 'Microsoft.Web/sites@2024-04-01' = if (deployApp) {
  name: appName
  location: location
  tags: tags
  kind: 'app,linux,container'
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${uami.id}': {} }
  }
  dependsOn: [acrPull, kvUser, blobReader]
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    virtualNetworkSubnetId: webSubnetId // outbound through snet-web, so the API access restriction admits it
    vnetRouteAllEnabled: true
    keyVaultReferenceIdentity: uami.id
    siteConfig: {
      linuxFxVersion: 'SITECONTAINERS'
      acrUseManagedIdentityCreds: true
      acrUserManagedIdentityID: uami.properties.clientId
      alwaysOn: true
      http20Enabled: true
      minTlsVersion: '1.2'
      ftpsState: 'Disabled'
      healthCheckPath: '/health'
      appSettings: [
        { name: 'WAF_BACKEND', value: 'http://localhost:3000' }
        { name: 'WAF_PORT', value: '8080' }
        { name: 'WAF_RULE_ENGINE', value: 'On' }
        { name: 'WAF_PARANOIA', value: '1' }
        { name: 'WAF_ANOMALY_INBOUND', value: '5' }
        { name: 'SF_PORT', value: '3000' }
        { name: 'APP_VERSION', value: appVersion }
        { name: 'API_BASE_URL', value: apiBaseUrl }
        { name: 'STATIC_ACCOUNT', value: staticStorageName }
        { name: 'AZURE_CLIENT_ID', value: uami.properties.clientId }
        { name: 'SESSION_SECRET', value: '@Microsoft.KeyVault(SecretUri=${kv.properties.vaultUri}secrets/session-secret)' }
      ]
    }
  }
}

// In site containers, environmentVariables map a container variable (name) to an app setting (value).
resource waf 'Microsoft.Web/sites/sitecontainers@2024-04-01' = if (deployApp) {
  parent: site
  name: 'nginx-waf'
  properties: {
    image: wafImage
    isMain: true
    targetPort: '8080'
    authType: 'UserAssigned'
    userManagedIdentityClientId: uami.properties.clientId
    environmentVariables: [
      { name: 'BACKEND', value: 'WAF_BACKEND' }
      { name: 'PORT', value: 'WAF_PORT' }
      { name: 'MODSEC_RULE_ENGINE', value: 'WAF_RULE_ENGINE' }
      { name: 'BLOCKING_PARANOIA', value: 'WAF_PARANOIA' }
      { name: 'ANOMALY_INBOUND', value: 'WAF_ANOMALY_INBOUND' }
    ]
  }
}

resource storefront 'Microsoft.Web/sites/sitecontainers@2024-04-01' = if (deployApp) {
  parent: site
  name: 'storefront'
  properties: {
    image: storefrontImage
    isMain: false
    targetPort: '3000'
    authType: 'UserAssigned'
    userManagedIdentityClientId: uami.properties.clientId
    environmentVariables: [
      { name: 'PORT', value: 'SF_PORT' }
      { name: 'APP_VERSION', value: 'APP_VERSION' }
      { name: 'API_BASE_URL', value: 'API_BASE_URL' }
      { name: 'STATIC_ACCOUNT', value: 'STATIC_ACCOUNT' }
      { name: 'AZURE_CLIENT_ID', value: 'AZURE_CLIENT_ID' }
      { name: 'SESSION_SECRET', value: 'SESSION_SECRET' }
    ]
  }
}

resource diag 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (deployApp) {
  name: 'diag-to-log'
  scope: site
  properties: {
    workspaceId: workspaceId
    logs: [
      { category: 'AppServiceHTTPLogs', enabled: true }
      { category: 'AppServiceConsoleLogs', enabled: true }
      { category: 'AppServicePlatformLogs', enabled: true }
    ]
    metrics: [{ category: 'AllMetrics', enabled: true }]
  }
}

output appName string = appName
output fqdn string = deployApp ? site!.properties.defaultHostName : ''
