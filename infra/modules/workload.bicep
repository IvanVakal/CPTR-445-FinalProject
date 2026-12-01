// Orchestrates every resource inside one environment resource group.
param env string
param location string
param regionCode string
param vnetPrefix string
param baseTags object
param appVersion string
param storefrontImage string
param wafImage string
param revisionSuffix string
param deployWebApp bool
param webHosting string
param dbSkuName string
param dbSkuTier string
param webAppExists bool
param liveRevision string
param dbAdminObjectId string
param dbAdminUpn string
param pipelinePrincipalId string
param alertEmail string
param customDomain string
param bindCertificate bool
param drExportStorageName string
param exportEnabled bool
param restoreOnEmpty bool
@secure()
param sessionSecret string
param seedSessionSecret bool

var sfx = '${env}-${regionCode}'
var webTags = union(baseTags, { CostCenter: 'CC-100-Web' })
var dataTags = union(baseTags, { CostCenter: 'CC-200-Data' })
var sharedTags = union(baseTags, { CostCenter: 'CC-300-Shared' })
// stridgeline<env><region>01 collides with the DR export account in the DR site, so the DR site uses instance 02.
var staticStorageName = env == 'dr' ? 'stridgelinewebdrwus302' : 'stridgeline${env}${regionCode}01'

module monitoring 'monitoring.bicep' = {
  name: 'monitoring'
  params: {
    location: location
    sfx: sfx
    tags: sharedTags
  }
}

module network 'network.bicep' = {
  name: 'network'
  params: {
    location: location
    sfx: sfx
    vnetPrefix: vnetPrefix
    webDelegation: webHosting == 'appservice' ? 'Microsoft.Web/serverFarms' : 'Microsoft.App/environments'
    tags: sharedTags
    workspaceId: monitoring.outputs.workspaceId
  }
}

module keyvault 'keyvault.bicep' = {
  name: 'keyvault'
  params: {
    location: location
    name: 'kv-ridgeline-${sfx}'
    tags: sharedTags
    workspaceId: monitoring.outputs.workspaceId
    sessionSecret: sessionSecret
    seedSessionSecret: seedSessionSecret
  }
}

module staticStorage 'storage.bicep' = {
  name: 'static-storage'
  params: {
    location: location
    name: staticStorageName
    tags: dataTags
    workspaceId: monitoring.outputs.workspaceId
    uploaderPrincipalId: pipelinePrincipalId
  }
}

module acr 'acr.bicep' = {
  name: 'acr'
  params: {
    location: location
    name: 'crridgeline${env}${regionCode}01'
    tags: sharedTags
    workspaceId: monitoring.outputs.workspaceId
    pushPrincipalId: pipelinePrincipalId
  }
}

module functions 'functions.bicep' = {
  name: 'functions'
  params: {
    location: location
    sfx: sfx
    tags: webTags
    storageTags: dataTags
    appSubnetId: network.outputs.appSubnetId
    webSubnetId: network.outputs.webSubnetId
    workspaceId: monitoring.outputs.workspaceId
    appInsightsConnectionString: monitoring.outputs.appInsightsConnectionString
    dbHost: '${'psql-ridgeline-${sfx}-01'}.postgres.database.azure.com'
    appVersion: appVersion
    drExportStorageName: drExportStorageName
    exportEnabled: exportEnabled
    restoreOnEmpty: restoreOnEmpty
  }
}

module database 'database.bicep' = {
  name: 'database'
  params: {
    location: location
    name: 'psql-ridgeline-${sfx}-01'
    tags: dataTags
    dataSubnetId: network.outputs.dataSubnetId
    privateDnsZoneId: network.outputs.postgresDnsZoneId
    workspaceId: monitoring.outputs.workspaceId
    skuName: dbSkuName
    skuTier: dbSkuTier
    humanAdminObjectId: dbAdminObjectId
    humanAdminUpn: dbAdminUpn
    appPrincipalId: functions.outputs.principalId
    appPrincipalName: functions.outputs.name
  }
}

// The DR site reads the export it restores from (BCD-3/BCD-5).
resource drExport 'Microsoft.Storage/storageAccounts@2023-05-01' existing = if (restoreOnEmpty) {
  name: drExportStorageName
}
resource drExportRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (restoreOnEmpty) {
  name: guid(drExportStorageName, 'reader', env)
  scope: drExport
  properties: {
    principalId: functions.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1') // Storage Blob Data Reader
  }
}

module webAs 'webapp-appservice.bicep' = if (webHosting == 'appservice') {
  name: 'webapp-appservice'
  params: {
    location: location
    sfx: sfx
    tags: webTags
    webSubnetId: network.outputs.webSubnetId
    workspaceId: monitoring.outputs.workspaceId
    acrName: acr.outputs.name
    keyVaultName: keyvault.outputs.name
    staticStorageName: staticStorage.outputs.name
    deployApp: !empty(storefrontImage)
    storefrontImage: storefrontImage
    wafImage: wafImage
    appVersion: appVersion
    apiBaseUrl: 'https://${functions.outputs.hostName}/api'
  }
}

module web 'webapp.bicep' = if (webHosting == 'containerapps') {
  name: 'webapp'
  params: {
    location: location
    sfx: sfx
    tags: webTags
    webSubnetId: network.outputs.webSubnetId
    workspaceName: monitoring.outputs.workspaceName
    acrName: acr.outputs.name
    keyVaultName: keyvault.outputs.name
    staticStorageName: staticStorage.outputs.name
    deployApp: deployWebApp && !empty(storefrontImage)
    appExists: webAppExists
    storefrontImage: storefrontImage
    wafImage: wafImage
    revisionSuffix: revisionSuffix
    liveRevision: liveRevision
    appVersion: appVersion
    apiBaseUrl: 'https://${functions.outputs.hostName}/api'
    customDomain: customDomain
    bindCertificate: bindCertificate
  }
}

module alerts 'alerts.bicep' = if (webHosting == 'containerapps' && ((deployWebApp && !empty(storefrontImage)) || webAppExists)) {
  name: 'alerts'
  params: {
    location: location
    sfx: sfx
    tags: sharedTags
    alertEmail: alertEmail
    workspaceId: monitoring.outputs.workspaceId
    appInsightsId: monitoring.outputs.appInsightsId
    webAppId: web!.outputs.appId
    webUrl: empty(customDomain) ? 'https://${web!.outputs.fqdn}' : 'https://${customDomain}'
    postgresId: database.outputs.id
  }
}

module dashboard 'dashboard.bicep' = {
  name: 'dashboard'
  params: {
    location: location
    sfx: sfx
    tags: sharedTags
    workspaceId: monitoring.outputs.workspaceId
    webAppName: webHosting == 'appservice' ? webAs!.outputs.appName : web!.outputs.appName
  }
}

output workspaceId string = monitoring.outputs.workspaceId
output functionPrincipalId string = functions.outputs.principalId
output functionAppName string = functions.outputs.name
output webFqdn string = webHosting == 'appservice' ? webAs!.outputs.fqdn : web!.outputs.fqdn
output webAppName string = webHosting == 'appservice' ? webAs!.outputs.appName : web!.outputs.appName
output latestRevision string = webHosting == 'appservice' ? '' : web!.outputs.latestRevision
output envDefaultDomain string = webHosting == 'appservice' ? '' : web!.outputs.envDefaultDomain
output acrLoginServer string = acr.outputs.loginServer
output staticStorageName string = staticStorage.outputs.name
