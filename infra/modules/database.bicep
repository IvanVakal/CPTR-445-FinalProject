// PostgreSQL Flexible Server, private access only (ARC-3), Entra-only authentication (SEC-3:
// no database password exists anywhere), TLS enforced, encrypted at rest with service-managed keys (SEC-2),
// custom maintenance window Sunday 08:00 UTC (AUT-5).
param location string
param name string
param tags object
param dataSubnetId string
param privateDnsZoneId string
param workspaceId string
param skuName string = 'Standard_B1ms'
param skuTier string = 'Burstable'
param humanAdminObjectId string
param humanAdminUpn string
param appPrincipalId string
param appPrincipalName string

resource pg 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: name
  location: location
  tags: tags
  sku: { name: skuName, tier: skuTier }
  properties: {
    version: '16'
    storage: { storageSizeGB: 32, autoGrow: 'Disabled' }
    backup: { backupRetentionDays: 7, geoRedundantBackup: 'Disabled' }
    network: {
      delegatedSubnetResourceId: dataSubnetId
      privateDnsZoneArmResourceId: privateDnsZoneId
      publicNetworkAccess: 'Disabled'
    }
    highAvailability: { mode: 'Disabled' }
    authConfig: {
      activeDirectoryAuth: 'Enabled'
      passwordAuth: 'Disabled'
      tenantId: tenant().tenantId
    }
    maintenanceWindow: { customWindow: 'Enabled', dayOfWeek: 0, startHour: 8, startMinute: 0 }
  }
}

// Administrators are added one at a time: the server rejects concurrent operations.
resource humanAdmin 'Microsoft.DBforPostgreSQL/flexibleServers/administrators@2024-08-01' = {
  parent: pg
  name: humanAdminObjectId
  properties: {
    principalType: 'User'
    principalName: humanAdminUpn
    tenantId: tenant().tenantId
  }
}

resource appAdmin 'Microsoft.DBforPostgreSQL/flexibleServers/administrators@2024-08-01' = {
  parent: pg
  name: appPrincipalId
  dependsOn: [humanAdmin]
  properties: {
    principalType: 'ServicePrincipal'
    principalName: appPrincipalName
    tenantId: tenant().tenantId
  }
}

resource db 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: pg
  name: 'ridgeline'
  dependsOn: [appAdmin]
  properties: { charset: 'UTF8', collation: 'en_US.utf8' }
}

resource diag 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'diag-to-log'
  scope: pg
  properties: {
    workspaceId: workspaceId
    logs: [{ categoryGroup: 'allLogs', enabled: true }]
    metrics: [{ category: 'AllMetrics', enabled: true }]
  }
}

output id string = pg.id
output fqdn string = pg.properties.fullyQualifiedDomainName
