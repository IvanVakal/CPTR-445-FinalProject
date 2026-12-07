// One VNet, three tier subnets, default-deny NSG on every subnet (NET-1, NET-2, NET-3),
// private DNS for the database (NET-5).
param location string
param sfx string
param vnetPrefix string
@description('Delegation of the web subnet: Microsoft.App/environments (Container Apps) or Microsoft.Web/serverFarms (App Service VNet integration).')
param webDelegation string = 'Microsoft.App/environments'
param tags object
param workspaceId string

var webCidr = '${vnetPrefix}.10.0/24'
var appCidr = '${vnetPrefix}.11.0/24'
var dataCidr = '${vnetPrefix}.12.0/24'

// Rules shared by every NSG: explicit deny of management ports from the internet (NET-3)
// and a catch-all inbound deny (NET-2). Azure's own 65000+ defaults never get reached.
var denyRules = [
  {
    name: 'Deny-Mgmt-Ports-Internet'
    properties: {
      priority: 200
      direction: 'Inbound'
      access: 'Deny'
      protocol: 'Tcp'
      sourceAddressPrefix: 'Internet'
      sourcePortRange: '*'
      destinationAddressPrefix: '*'
      destinationPortRanges: ['22', '3389']
    }
  }
  {
    name: 'Deny-All-Inbound'
    properties: {
      priority: 4096
      direction: 'Inbound'
      access: 'Deny'
      protocol: '*'
      sourceAddressPrefix: '*'
      sourcePortRange: '*'
      destinationAddressPrefix: '*'
      destinationPortRange: '*'
    }
  }
]

func allow(name string, priority int, src string, dst string, proto string, ports array) object => {
  name: name
  properties: {
    priority: priority
    direction: 'Inbound'
    access: 'Allow'
    protocol: proto
    sourceAddressPrefix: src
    sourcePortRange: '*'
    destinationAddressPrefix: dst
    destinationPortRanges: ports
  }
}

var nsgDefs = [
  {
    name: 'nsg-web-${sfx}'
    rules: [
      allow('Allow-HTTPS-Internet', 100, 'Internet', webCidr, 'Tcp', ['443'])
      allow('Allow-HTTP-Redirect-Internet', 110, 'Internet', webCidr, 'Tcp', ['80'])
      allow('Allow-AzureLoadBalancer', 120, 'AzureLoadBalancer', webCidr, '*', ['0-65535'])
      allow('Allow-Web-IntraSubnet', 130, webCidr, webCidr, '*', ['0-65535'])
    ]
  }
  {
    name: 'nsg-app-${sfx}'
    rules: [
      allow('Allow-AzureLoadBalancer', 120, 'AzureLoadBalancer', appCidr, '*', ['0-65535'])
      allow('Allow-App-IntraSubnet', 130, appCidr, appCidr, '*', ['0-65535'])
    ]
  }
  {
    name: 'nsg-data-${sfx}'
    rules: [
      allow('Allow-Postgres-From-App', 100, appCidr, dataCidr, 'Tcp', ['5432'])
      allow('Allow-AzureLoadBalancer', 120, 'AzureLoadBalancer', dataCidr, '*', ['0-65535'])
      // Allow-Data-IntraSubnet removed by the OPS-9 hygiene audit (CR-014): the data subnet holds one
      // PostgreSQL server with high availability disabled, so nothing in the subnet talks to anything else.
    ]
  }
]

resource nsgs 'Microsoft.Network/networkSecurityGroups@2024-01-01' = [for n in nsgDefs: {
  name: n.name
  location: location
  tags: tags
  properties: {
    securityRules: concat(n.rules, denyRules)
  }
}]

resource nsgDiag 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = [for (n, i) in nsgDefs: {
  name: 'diag-to-log'
  scope: nsgs[i]
  properties: {
    workspaceId: workspaceId
    logs: [
      { category: 'NetworkSecurityGroupEvent', enabled: true }
      { category: 'NetworkSecurityGroupRuleCounter', enabled: true }
    ]
  }
}]

resource vnet 'Microsoft.Network/virtualNetworks@2024-01-01' = {
  name: 'vnet-ridgeline-${sfx}-01'
  location: location
  tags: tags
  properties: {
    addressSpace: { addressPrefixes: ['${vnetPrefix}.0.0/16'] }
    subnets: [
      {
        name: 'snet-web-${sfx}'
        properties: {
          addressPrefix: webCidr
          networkSecurityGroup: { id: nsgs[0].id }
          delegations: [{ name: 'web', properties: { serviceName: webDelegation } }]
          serviceEndpoints: [{ service: 'Microsoft.Web' }]
        }
      }
      {
        name: 'snet-app-${sfx}'
        properties: {
          addressPrefix: appCidr
          networkSecurityGroup: { id: nsgs[1].id }
          delegations: [{ name: 'flex', properties: { serviceName: 'Microsoft.App/environments' } }]
        }
      }
      {
        name: 'snet-data-${sfx}'
        properties: {
          addressPrefix: dataCidr
          networkSecurityGroup: { id: nsgs[2].id }
          delegations: [{ name: 'psql', properties: { serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers' } }]
        }
      }
    ]
  }
}

resource vnetDiag 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'diag-to-log'
  scope: vnet
  properties: {
    workspaceId: workspaceId
    metrics: [{ category: 'AllMetrics', enabled: true }]
  }
}

resource pgDns 'Microsoft.Network/privateDnsZones@2020-06-01' = {
  name: 'ridgeline-${sfx}.private.postgres.database.azure.com'
  location: 'global'
  tags: tags
}

resource pgDnsLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2020-06-01' = {
  parent: pgDns
  name: 'link-vnet-ridgeline-${sfx}'
  location: 'global'
  tags: tags
  properties: {
    registrationEnabled: false
    virtualNetwork: { id: vnet.id }
  }
}

output vnetId string = vnet.id
output webSubnetId string = vnet.properties.subnets[0].id
output appSubnetId string = vnet.properties.subnets[1].id
output dataSubnetId string = vnet.properties.subnets[2].id
output postgresDnsZoneId string = pgDns.id
