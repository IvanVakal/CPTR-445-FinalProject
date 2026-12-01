// OPS-5 operations dashboard (Azure Monitor Workbook): health, performance against the OPS-2 baseline, alerts, cost.
param location string
param sfx string
param tags object
param workspaceId string
param webAppName string

var sub = subscription().subscriptionId
var costQuery = {
  version: 'ARMEndpoint/1.0'
  data: '{"type":"ActualCost","timeframe":"MonthToDate","dataset":{"granularity":"None","aggregation":{"cost":{"name":"Cost","function":"Sum"}},"grouping":[{"type":"TagKey","name":"CostCenter"}]}}'
  headers: []
  method: 'POST'
  path: '/subscriptions/${sub}/providers/Microsoft.CostManagement/query'
  urlParams: [{ key: 'api-version', value: '2023-03-01' }]
  batchDisabled: false
  transformers: [
    {
      type: 'jsonpath'
      settings: {
        tablePath: '$.properties.rows'
        columns: [
          { path: '$[0]', columnid: 'CostUSD' }
          { path: '$[2]', columnid: 'CostCenter' }
        ]
      }
    }
  ]
}

func kql(title string, query string, viz string) object => {
  type: 3
  content: {
    version: 'KqlItem/1.0'
    title: title
    query: query
    size: 0
    timeContext: { durationMs: 86400000 }
    queryType: 0
    resourceType: 'microsoft.operationalinsights/workspaces'
    visualization: viz
  }
}

var items = [
  { type: 1, content: { json: '# Ridgeline Outfitters — operations (${sfx})\nHealth, performance against the 48-hour baseline (OPS-2), alerts and cost. Time range: last 24 h.' } }
  kql('Availability (synthetic test, 3 US locations)', 'AppAvailabilityResults | summarize Availability=round(100.0*countif(Success==true)/count(),2), Runs=count(), AvgMs=round(avg(DurationMs),0)', 'tiles')
  kql('Storefront response time p95 vs 48-hour baseline (ms)', 'let req = ContainerAppConsoleLogs_CL | where ContainerName_s == "storefront" | extend j=parse_json(Log_s) | where tostring(j.msg)=="request" and tostring(j.path) !startswith "/static" | extend ms=todouble(j.ms); let base = toscalar(req | where TimeGenerated between (ago(3d) .. ago(1d)) | summarize percentile(ms,95)); req | where TimeGenerated > ago(1d) | summarize p95=percentile(ms,95) by bin(TimeGenerated,15m) | extend baseline_p95=base', 'timechart')
  kql('Requests and errors per 15 min', 'ContainerAppConsoleLogs_CL | where ContainerName_s == "storefront" | extend j=parse_json(Log_s) | where tostring(j.msg)=="request" | summarize requests=count(), errors5xx=countif(toint(j.status)>=500) by bin(TimeGenerated,15m)', 'timechart')
  kql('Web replicas, CPU (cores) and memory (MB)', 'AzureMetrics | where ResourceProvider=="MICROSOFT.APP" and Resource=~"${webAppName}" and MetricName in ("Replicas","UsageNanoCores","WorkingSetBytes") | extend v=case(MetricName=="UsageNanoCores", Average/1e9, MetricName=="WorkingSetBytes", Average/1048576, Maximum) | summarize value=max(v) by MetricName, bin(TimeGenerated,15m)', 'timechart')
  kql('Database CPU %, memory %, connections', 'AzureMetrics | where ResourceProvider=="MICROSOFT.DBFORPOSTGRESQL" and MetricName in ("cpu_percent","memory_percent","active_connections") | summarize value=max(Maximum) by MetricName, bin(TimeGenerated,15m)', 'timechart')
  kql('WAF blocks and API errors', 'union (ContainerAppConsoleLogs_CL | where ContainerName_s=="nginx-waf" and Log_s has "ModSecurity: Access denied" | extend Source="WAF block"), (FunctionAppLogs | where Level=="Error" | extend Source="API error") | summarize count() by Source, bin(TimeGenerated,15m)', 'barchart')
  {
    type: 3
    content: {
      version: 'KqlItem/1.0'
      title: 'Alerts fired (last 7 days)'
      query: 'alertsmanagementresources | where properties.essentials.startDateTime > ago(7d) | project Fired=todatetime(properties.essentials.startDateTime), Rule=tostring(split(properties.essentials.alertRule,"/")[-1]), Severity=tostring(properties.essentials.severity), State=tostring(properties.essentials.monitorCondition) | order by Fired desc'
      size: 0
      queryType: 1
      resourceType: 'microsoft.resourcegraph/resources'
      crossComponentResources: ['/subscriptions/${sub}']
      visualization: 'table'
    }
  }
  {
    type: 3
    content: {
      version: 'KqlItem/1.0'
      title: 'Cost this month by CostCenter (USD, budget $50)'
      query: string(costQuery)
      size: 0
      queryType: 12
      visualization: 'table'
    }
  }
]

resource workbook 'Microsoft.Insights/workbooks@2023-06-01' = {
  name: guid(resourceGroup().id, 'ridgeline-ops-dashboard')
  location: location
  tags: tags
  kind: 'shared'
  properties: {
    displayName: 'Ridgeline operations dashboard (${sfx})'
    category: 'workbook'
    sourceId: workspaceId
    serializedData: string({
      version: 'Notebook/1.0'
      items: items
      fallbackResourceIds: [workspaceId]
    })
  }
}

output workbookId string = workbook.id
