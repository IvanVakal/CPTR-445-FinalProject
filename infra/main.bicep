// =====================================================================
// Ridgeline Outfitters - full environment (AUT-1)
// Deploys into EMPTY resource groups from this repository alone.
//   prod:  az deployment sub create -l centralus -f infra/main.bicep -p infra/prod.bicepparam
//   dr:    az deployment sub create -l westus3   -f infra/main.bicep -p infra/dr.bicepparam
// Governance (policy, custom role, locks, budget) is in governance.bicep and
// is run only by the subscription Owner (separation of duties, SEC-5).
// =====================================================================
targetScope = 'subscription'

@description('Environment code used in names and the Environment tag.')
@allowed(['prod', 'dr', 'dev'])
param env string = 'prod'

@description('Azure region for this environment.')
param location string = 'centralus'

@description('Short region code used in names (cus = Central US, wus3 = West US 3).')
param regionCode string = 'cus'

@description('First two octets of the VNet (10.10 = prod, 10.20 = dr, 10.30 = dev).')
param vnetPrefix string = '10.10'

@description('Region of the off-region backup storage account (BCD-2/BCD-3).')
param drLocation string = 'westus3'

@description('Create the off-region DR export storage account (only the prod deployment owns it).')
param createDrExportStorage bool = true

@description('Name of the DR export storage account (also read by the DR environment).')
param drExportStorageName string = 'stridgelinedrwus301'

@description('Owner tag value.')
param owner string = 'ivanvakal'

@description('Release version shown in the app and logs (AUT-7).')
param appVersion string = '0.0.0'

@description('Storefront image. Empty = do not deploy the web app yet (first bootstrap run).')
param storefrontImage string = ''

@description('WAF (nginx + ModSecurity CRS) sidecar image.')
param wafImage string = ''

@description('Web tier hosting: containerapps (production) or appservice (recovery site: the subscription allows only one Container Apps environment).')
@allowed(['containerapps', 'appservice'])
param webHosting string = 'containerapps'

@description('PostgreSQL SKU and tier for this region (B1ms is not accepted in West US 3 for this subscription).')
param dbSkuName string = 'Standard_B1ms'
param dbSkuTier string = 'Burstable'

@description('Deploy (create or update) the web Container App in this run. Infra-only runs leave an existing app untouched; release runs deploy it.')
param deployWebApp bool = true

@description('The web Container App already exists (so alerts can bind to it when it is not redeployed).')
param webAppExists bool = false

@description('Revision suffix for the new web revision (e.g. v1-2-0). Empty = platform generated.')
param revisionSuffix string = ''

@description('Revision that keeps 100% of traffic while a new revision is staged (blue-green, AUT-4). Empty = latest revision gets traffic.')
param liveRevision string = ''

@description('Entra object ID of the human database administrator.')
param dbAdminObjectId string

@description('UPN of the human database administrator.')
param dbAdminUpn string

@description('Principal ID of the CI/CD pipeline identity (gets AcrPush and blob upload rights).')
param pipelinePrincipalId string = ''

@description('Email address that receives alerts.')
param alertEmail string

@description('Custom host name for the storefront, e.g. shop.example.com. Empty = not bound yet.')
param customDomain string = ''

@description('Second phase of custom-domain setup: bind the managed TLS certificate.')
param bindCertificate bool = false

@description('Run the hourly off-region database export (prod only).')
param exportEnabled bool = true

@description('Restore the latest DR export into an empty database on startup (DR site only).')
param restoreOnEmpty bool = false

@description('Write the session-signing secret to Key Vault. Only on first deployment (or a deliberate rotation): rotating it on every run would force a new web revision.')
param seedSessionSecret bool = true

@description('Session-signing secret value (generated).')
@secure()
param sessionSecret string = newGuid()

var project = 'ridgeline-capstone'
var baseTags = {
  Owner: owner
  Environment: env
  Project: project
}
var rgName = 'rg-ridgeline-${env}-${regionCode}-01'
var drRgName = 'rg-ridgeline-dr-wus3-01'

resource rg 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: rgName
  location: location
  tags: union(baseTags, { CostCenter: 'CC-300-Shared' })
}

resource drRg 'Microsoft.Resources/resourceGroups@2024-03-01' = if (createDrExportStorage) {
  name: drRgName
  location: drLocation
  tags: {
    Owner: owner
    Environment: 'dr'
    Project: project
    CostCenter: 'CC-300-Shared'
  }
}

module workload 'modules/workload.bicep' = {
  name: 'workload-${env}'
  scope: rg
  params: {
    env: env
    location: location
    regionCode: regionCode
    vnetPrefix: vnetPrefix
    baseTags: baseTags
    appVersion: appVersion
    storefrontImage: storefrontImage
    wafImage: wafImage
    revisionSuffix: revisionSuffix
    deployWebApp: deployWebApp
    webHosting: webHosting
    dbSkuName: dbSkuName
    dbSkuTier: dbSkuTier
    webAppExists: webAppExists
    liveRevision: liveRevision
    dbAdminObjectId: dbAdminObjectId
    dbAdminUpn: dbAdminUpn
    pipelinePrincipalId: pipelinePrincipalId
    alertEmail: alertEmail
    customDomain: customDomain
    bindCertificate: bindCertificate
    drExportStorageName: drExportStorageName
    exportEnabled: exportEnabled
    restoreOnEmpty: restoreOnEmpty
    sessionSecret: sessionSecret
    seedSessionSecret: seedSessionSecret
  }
}

// Off-region copy of the database (hourly export target), BCD-2 / BCD-3.
module drStorage 'modules/dr-storage.bicep' = if (createDrExportStorage) {
  name: 'dr-export-storage'
  scope: resourceGroup(drRgName)
  dependsOn: [drRg]
  params: {
    location: drLocation
    name: drExportStorageName
    tags: {
      Owner: owner
      Environment: 'dr'
      Project: project
      CostCenter: 'CC-200-Data'
    }
    writerPrincipalId: workload.outputs.functionPrincipalId
    workspaceId: workload.outputs.workspaceId
  }
}

// Subscription activity log -> central workspace (OPS-1).
resource activityLog 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (env == 'prod') {
  name: 'diag-activitylog-to-log-ridgeline'
  properties: {
    workspaceId: workload.outputs.workspaceId
    logs: [
      { category: 'Administrative', enabled: true }
      { category: 'Security', enabled: true }
      { category: 'ServiceHealth', enabled: true }
      { category: 'Alert', enabled: true }
      { category: 'Recommendation', enabled: true }
      { category: 'Policy', enabled: true }
      { category: 'Autoscale', enabled: true }
      { category: 'ResourceHealth', enabled: true }
    ]
  }
}

output resourceGroup string = rg.name
output webFqdn string = workload.outputs.webFqdn
output webAppName string = workload.outputs.webAppName
output functionAppName string = workload.outputs.functionAppName
output acrLoginServer string = workload.outputs.acrLoginServer
output staticStorageName string = workload.outputs.staticStorageName
output newRevision string = workload.outputs.latestRevision
output envDefaultDomain string = workload.outputs.envDefaultDomain
