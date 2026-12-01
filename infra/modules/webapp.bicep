// Web tier: Container Apps environment in snet-web + the storefront app (ARC-2, ARC-5).
// Each replica = nginx-waf sidecar (ModSecurity + OWASP CRS, NET-7) in front of the storefront.
// Multiple-revision mode enables blue-green releases (AUT-3, AUT-4).
param location string
param sfx string
param tags object
param webSubnetId string
param workspaceName string
param acrName string
param keyVaultName string
param staticStorageName string
param deployApp bool
@description('App exists already; used to read its address when it is not redeployed.')
param appExists bool = false
param storefrontImage string
param wafImage string
param revisionSuffix string
param liveRevision string
param appVersion string
param apiBaseUrl string
param customDomain string
@description('Second phase of custom-domain setup: bind the managed certificate (NET-6).')
param bindCertificate bool = false
@description('Azure Maps accounts exist only in a few regions; the service itself is global.')
param mapsLocation string = 'eastus'

var appName = 'ca-ridgeline-web-${sfx}'

resource law 'Microsoft.OperationalInsights/workspaces@2023-09-01' existing = { name: workspaceName }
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

// Address autocomplete at checkout (CR-011). Entra-only: shared keys are disabled, the web identity
// gets the read-only "Azure Maps Data Reader" role, and the browser never sees a key or token (SEC-3).
resource maps 'Microsoft.Maps/accounts@2023-06-01' = {
  name: 'map-ridgeline-${sfx}-01'
  location: mapsLocation
  tags: tags
  sku: { name: 'G2' }
  kind: 'Gen2'
  properties: {
    disableLocalAuth: true
  }
}
resource mapsReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(maps.id, uami.id, 'maps-data-reader')
  scope: maps
  properties: {
    principalId: uami.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '423170ca-a8f6-4b0f-8487-9e4eb8f49bfa')
  }
}

resource cae 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: 'cae-ridgeline-${sfx}-01'
  location: location
  tags: tags
  properties: {
    vnetConfiguration: {
      infrastructureSubnetId: webSubnetId
      internal: false
    }
    workloadProfiles: [{ name: 'Consumption', workloadProfileType: 'Consumption' }]
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: law.properties.customerId
        sharedKey: law.listKeys().primarySharedKey
      }
    }
    infrastructureResourceGroup: 'rg-ridgeline-caeinfra-${sfx}-01'
    zoneRedundant: false
  }
}

var certName = 'mc-${replace(customDomain, '.', '-')}'
var traffic = empty(liveRevision)
  ? [{ latestRevision: true, weight: 100 }]
  : [{ revisionName: liveRevision, weight: 100, label: 'production' }]

resource app 'Microsoft.App/containerApps@2024-03-01' = if (deployApp) {
  name: appName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${uami.id}': {} }
  }
  dependsOn: [acrPull, kvUser, blobReader]
  properties: {
    environmentId: cae.id
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Multiple'
      maxInactiveRevisions: 10
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false // HTTP is redirected to HTTPS (NET-6)
        traffic: traffic
        customDomains: empty(customDomain) ? [] : [
          {
            name: customDomain
            bindingType: bindCertificate ? 'SniEnabled' : 'Disabled'
            certificateId: bindCertificate ? '${cae.id}/managedCertificates/${certName}' : null
          }
        ]
      }
      registries: [{ server: acr.properties.loginServer, identity: uami.id }]
      secrets: [
        {
          name: 'session-secret'
          keyVaultUrl: '${kv.properties.vaultUri}secrets/session-secret'
          identity: uami.id
        }
      ]
    }
    template: {
      revisionSuffix: empty(revisionSuffix) ? null : revisionSuffix
      containers: [
        {
          name: 'nginx-waf'
          image: wafImage
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: [
            { name: 'BACKEND', value: 'http://localhost:3000' }
            { name: 'PORT', value: '8080' }
            { name: 'MODSEC_RULE_ENGINE', value: 'On' }
            { name: 'BLOCKING_PARANOIA', value: '1' }
            { name: 'ANOMALY_INBOUND', value: '5' }
            { name: 'SERVER_TOKENS', value: 'off' }
          ]
          probes: [
            {
              type: 'Readiness'
              httpGet: { path: '/health', port: 8080 }
              initialDelaySeconds: 5
              periodSeconds: 10
            }
          ]
        }
        {
          name: 'storefront'
          image: storefrontImage
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: [
            { name: 'PORT', value: '3000' }
            { name: 'APP_VERSION', value: appVersion }
            { name: 'API_BASE_URL', value: apiBaseUrl }
            { name: 'STATIC_ACCOUNT', value: staticStorageName }
            { name: 'AZURE_CLIENT_ID', value: uami.properties.clientId }
            { name: 'MAPS_CLIENT_ID', value: maps.properties.uniqueId }
            { name: 'SESSION_SECRET', secretRef: 'session-secret' }
          ]
          probes: [
            {
              type: 'Liveness'
              httpGet: { path: '/health', port: 3000 }
              initialDelaySeconds: 5
              periodSeconds: 15
            }
          ]
        }
      ]
      scale: {
        minReplicas: 2
        maxReplicas: 5
        rules: [
          {
            name: 'http-concurrency'
            http: { metadata: { concurrentRequests: '50' } }
          }
        ]
      }
    }
  }
}

resource appExisting 'Microsoft.App/containerApps@2024-03-01' existing = if (!deployApp && appExists) {
  name: appName
}

resource cert 'Microsoft.App/managedEnvironments/managedCertificates@2024-03-01' = if (deployApp && !empty(customDomain)) {
  parent: cae
  name: certName
  location: location
  tags: tags
  dependsOn: [app]
  properties: {
    subjectName: customDomain
    domainControlValidation: 'CNAME'
  }
}

resource appDiag 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (deployApp) {
  name: 'diag-to-log'
  scope: app
  properties: {
    workspaceId: law.id
    metrics: [{ category: 'AllMetrics', enabled: true }]
  }
}

output appId string = (deployApp || appExists) ? resourceId('Microsoft.App/containerApps', appName) : ''
output appName string = appName
output fqdn string = deployApp ? app!.properties.configuration.ingress.fqdn : (appExists ? appExisting!.properties.configuration.ingress.fqdn : '')
output latestRevision string = deployApp ? app!.properties.latestRevisionName : ''
output envDefaultDomain string = cae.properties.defaultDomain
output envStaticIp string = cae.properties.staticIp
output mapsAccountName string = maps.name
