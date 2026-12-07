// Central Log Analytics workspace + Application Insights (OPS-1).
param location string
param sfx string
param tags object

resource law 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-ridgeline-${sfx}-01'
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    workspaceCapping: { dailyQuotaGb: 1 } // protects the $50 budget
    publicNetworkAccessForIngestion: 'Enabled'
    publicNetworkAccessForQuery: 'Enabled'
  }
}

// OPS-9 retention and archive (CR-014): 30 days interactive everywhere; audit and platform logs kept
// longer in the low-cost archive tier. Values: [table, interactive days, total days incl. archive].
// AzureDiagnostics and ContainerAppConsoleLogs_CL are classic tables: the tables API refuses them, so they
// keep the 30-day workspace retention (enough for NSG counters and app logs; evidence is exported to the repo).
var tableRetention = [
  ['AzureActivity', 90, 365]
  ['FunctionAppLogs', 30, 90]
  ['AzureMetrics', 30, 90]
]
resource tables 'Microsoft.OperationalInsights/workspaces/tables@2022-10-01' = [for t in tableRetention: {
  parent: law
  name: t[0]
  properties: {
    retentionInDays: t[1]
    totalRetentionInDays: t[2]
  }
}]

resource appi 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-ridgeline-${sfx}-01'
  location: location
  tags: tags
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: law.id
    IngestionMode: 'LogAnalytics'
    RetentionInDays: 30
  }
}

output workspaceId string = law.id
output workspaceName string = law.name
output appInsightsId string = appi.id
output appInsightsConnectionString string = appi.properties.ConnectionString
