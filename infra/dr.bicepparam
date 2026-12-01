// Cold recovery site, West US 3 (BCD-3). Deployed only for the DR drill or a real disaster. Personal values (object ID, UPN, alert email) come from environment
// variables / GitHub Actions variables so they never live in the repository.
using 'main.bicep'

param env = 'dr'
param webHosting = 'appservice'
param dbSkuName = readEnvironmentVariable('DR_DB_SKU', 'Standard_D2ds_v5')
param dbSkuTier = readEnvironmentVariable('DR_DB_TIER', 'GeneralPurpose')
param location = 'westus3'
param regionCode = 'wus3'
param vnetPrefix = '10.20'
param createDrExportStorage = false
param exportEnabled = false
param restoreOnEmpty = true
param appVersion = readEnvironmentVariable('APP_VERSION', '0.0.0')
param storefrontImage = readEnvironmentVariable('STOREFRONT_IMAGE', '')
param wafImage = readEnvironmentVariable('WAF_IMAGE', '')
param deployWebApp = readEnvironmentVariable('DEPLOY_WEB_APP', 'true') == 'true'
param webAppExists = readEnvironmentVariable('WEB_APP_EXISTS', 'false') == 'true'
param seedSessionSecret = readEnvironmentVariable('SEED_SESSION_SECRET', 'true') == 'true'
param revisionSuffix = readEnvironmentVariable('REVISION_SUFFIX', '')
param liveRevision = readEnvironmentVariable('LIVE_REVISION', '')
param dbAdminObjectId = readEnvironmentVariable('DB_ADMIN_OBJECT_ID')
param dbAdminUpn = readEnvironmentVariable('DB_ADMIN_UPN')
param pipelinePrincipalId = readEnvironmentVariable('PIPELINE_PRINCIPAL_ID', '')
param alertEmail = readEnvironmentVariable('ALERT_EMAIL')
param customDomain = readEnvironmentVariable('DR_CUSTOM_DOMAIN', '')
param bindCertificate = readEnvironmentVariable('BIND_CERTIFICATE', 'false') == 'true'
