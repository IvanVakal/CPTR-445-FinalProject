// Alerting (OPS-3) and availability / certificate monitoring (OPS-7, NET-6).
// Thresholds are justified against the OPS-2 baseline in docs/operations.
param location string
param sfx string
param tags object
param alertEmail string
param workspaceId string
param appInsightsId string
param webAppId string
param webUrl string
param postgresId string

resource ag 'Microsoft.Insights/actionGroups@2023-01-01' = {
  name: 'ag-ridgeline-${sfx}-01'
  location: 'global'
  tags: tags
  properties: {
    groupShortName: 'ridgeline'
    enabled: true
    emailReceivers: [{ name: 'operator', emailAddress: alertEmail, useCommonAlertSchema: true }]
  }
}

// 1. Metric alert: server errors seen by customers.
resource web5xx 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: 'alert-web-5xx-${sfx}'
  location: 'global'
  tags: tags
  properties: {
    description: 'More than 5 HTTP 5xx responses in 5 minutes (baseline: 0).'
    severity: 1
    enabled: true
    scopes: [webAppId]
    evaluationFrequency: 'PT1M'
    windowSize: 'PT5M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          name: '5xx'
          criterionType: 'StaticThresholdCriterion'
          metricNamespace: 'Microsoft.App/containerApps'
          metricName: 'Requests'
          dimensions: [{ name: 'statusCodeCategory', operator: 'Include', values: ['5xx'] }]
          operator: 'GreaterThan'
          threshold: 5
          timeAggregation: 'Total'
        }
      ]
    }
    actions: [{ actionGroupId: ag.id }]
  }
}

// 2. Metric alert: database CPU saturation (B1ms burst credits).
resource dbCpu 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: 'alert-db-cpu-${sfx}'
  location: 'global'
  tags: tags
  properties: {
    description: 'Database CPU above 80% for 15 minutes.'
    severity: 2
    enabled: true
    scopes: [postgresId]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT15M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          name: 'cpu'
          criterionType: 'StaticThresholdCriterion'
          metricNamespace: 'Microsoft.DBforPostgreSQL/flexibleServers'
          metricName: 'cpu_percent'
          operator: 'GreaterThan'
          threshold: 80
          timeAggregation: 'Average'
        }
      ]
    }
    actions: [{ actionGroupId: ag.id }]
  }
}

// 3. Metric alert: container restarts (crash loop / failed probes).
resource restarts 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: 'alert-web-restarts-${sfx}'
  location: 'global'
  tags: tags
  properties: {
    description: 'Any container restart in 15 minutes.'
    severity: 2
    enabled: true
    scopes: [webAppId]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT15M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          name: 'restarts'
          criterionType: 'StaticThresholdCriterion'
          metricNamespace: 'Microsoft.App/containerApps'
          metricName: 'RestartCount'
          operator: 'GreaterThan'
          threshold: 0
          timeAggregation: 'Maximum'
        }
      ]
    }
    actions: [{ actionGroupId: ag.id }]
  }
}

// 4. Log alert: WAF blocking a burst of requests (attack or false positive after a release).
resource wafBlocks 'Microsoft.Insights/scheduledQueryRules@2023-03-15-preview' = {
  name: 'alert-waf-blocks-${sfx}'
  location: location
  tags: tags
  properties: {
    description: 'More than 20 ModSecurity blocks in 5 minutes.'
    severity: 2
    enabled: true
    scopes: [workspaceId]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT5M'
    skipQueryValidation: true
    criteria: {
      allOf: [
        {
          query: 'ContainerAppConsoleLogs_CL | where ContainerName_s == "nginx-waf" | where Log_s has "ModSecurity: Access denied"'
          timeAggregation: 'Count'
          operator: 'GreaterThan'
          threshold: 20
          failingPeriods: { numberOfEvaluationPeriods: 1, minFailingPeriodsToAlert: 1 }
        }
      ]
    }
    actions: { actionGroups: [ag.id] }
  }
}

// 5. Log alert: API errors (database unreachable, failed exports).
resource apiErrors 'Microsoft.Insights/scheduledQueryRules@2023-03-15-preview' = {
  name: 'alert-api-errors-${sfx}'
  location: location
  tags: tags
  properties: {
    description: 'More than 3 API error log entries in 15 minutes.'
    severity: 2
    enabled: true
    scopes: [workspaceId]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT15M'
    skipQueryValidation: true
    criteria: {
      allOf: [
        {
          query: 'FunctionAppLogs | where Level == "Error"'
          timeAggregation: 'Count'
          operator: 'GreaterThan'
          threshold: 3
          failingPeriods: { numberOfEvaluationPeriods: 1, minFailingPeriodsToAlert: 1 }
        }
      ]
    }
    actions: { actionGroups: [ag.id] }
  }
}

// Availability test from 3 US locations every 15 minutes, with TLS certificate checks (OPS-7, NET-6).
resource webtest 'Microsoft.Insights/webtests@2022-06-15' = {
  name: 'avail-ridgeline-web-${sfx}'
  location: location
  tags: union(tags, { 'hidden-link:${appInsightsId}': 'Resource' })
  kind: 'standard'
  properties: {
    SyntheticMonitorId: 'avail-ridgeline-web-${sfx}'
    Name: 'Storefront /health (${sfx})'
    Enabled: true
    Frequency: 900
    Timeout: 30
    Kind: 'standard'
    RetryEnabled: true
    Locations: [
      { Id: 'us-il-ch1-azr' }
      { Id: 'us-tx-sn1-azr' }
      { Id: 'us-ca-sjc-azr' }
    ]
    Request: {
      RequestUrl: '${webUrl}/health'
      HttpVerb: 'GET'
      ParseDependentRequests: false
    }
    ValidationRules: {
      ExpectedHttpStatusCode: 200
      SSLCheck: true
      SSLCertRemainingLifetimeCheck: 14
    }
  }
}

// 6. Availability / certificate alert: fires when 2 of 3 locations fail (includes cert < 14 days).
resource availAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: 'alert-availability-${sfx}'
  location: 'global'
  tags: union(tags, { 'hidden-link:${appInsightsId}': 'Resource', 'hidden-link:${webtest.id}': 'Resource' })
  properties: {
    description: 'Storefront health check failing from 2+ locations, or TLS certificate expires in < 14 days.'
    severity: 1
    enabled: true
    scopes: [webtest.id, appInsightsId]
    evaluationFrequency: 'PT1M'
    windowSize: 'PT15M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.WebtestLocationAvailabilityCriteria'
      webTestId: webtest.id
      componentId: appInsightsId
      failedLocationCount: 2
    }
    actions: [{ actionGroupId: ag.id }]
  }
}
