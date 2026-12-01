#!/usr/bin/env bash
# Collects Milestone 2 evidence (read-only commands) into evidence/m2/, one file per requirement ID.
set -uo pipefail
cd "$(dirname "$0")/../.."
source scripts/env.sh prod
SUB=$(az account show --query id -o tsv)
O=evidence/m2; mkdir -p $O
run() { local f=$O/collected-$1.txt; shift; { echo "\$ $*"; echo "# collected $(ts)"; eval "$@"; echo; } >> "$f" 2>&1; }
rm -f $O/collected-*.txt  # only this script's own output files
FQDN=$(az containerapp show -g $RG -n $APP --query properties.configuration.ingress.fqdn -o tsv)

run AUT-1 "az resource list -g $RG --query \"[].{name:name,type:type,location:location}\" -o table"
run AUT-1 "az deployment sub list --query \"[?starts_with(name,'infra-') || starts_with(name,'release-')].{name:name,state:properties.provisioningState,time:properties.timestamp}\" -o table"
run ARC-9 "az resource list -g $RG --query \"[].{name:name,Owner:tags.Owner,Env:tags.Environment,CostCenter:tags.CostCenter,Project:tags.Project}\" -o table"
run AUT-3_AUT-4 "az containerapp revision list -g $RG -n $APP --all --query \"[].{name:name,active:properties.active,traffic:properties.trafficWeight,created:properties.createdTime,state:properties.runningState}\" -o table"
run AUT-3_AUT-4 "az containerapp ingress traffic show -g $RG -n $APP -o table"
run AUT-7 "curl -sS https://$FQDN/health"
run AUT-7 "curl -sSI https://$FQDN/ | grep -i x-app-version"
run AUT-7 "git tag -n"
run AUT-5 "az postgres flexible-server show -g $RG -n psql-ridgeline-prod-cus-01 --query maintenanceWindow"
run NET-2_NET-3 "for n in web app data; do echo \"== nsg-\$n-prod-cus\"; az network nsg rule list -g $RG --nsg-name nsg-\$n-prod-cus --query \"sort_by(@, &priority)[].{prio:priority,name:name,dir:direction,access:access,proto:protocol,src:sourceAddressPrefix,dst:destinationAddressPrefix,ports:join(',',destinationPortRanges)}\" -o table; done"
run NET-2_NET-3 "az network vnet subnet list -g $RG --vnet-name vnet-ridgeline-prod-cus-01 --query \"[].{subnet:name,prefix:addressPrefix,nsg:networkSecurityGroup.id}\" -o table"
run NET-3 "nmap -Pn -p 22,80,443,3389,5432 $FQDN 2>/dev/null || echo 'nmap not installed'; for p in 22 3389 5432; do nc -z -G 5 $FQDN \$p && echo \"\$p OPEN\" || echo \"\$p closed/filtered\"; done"
run NET-3 "az postgres flexible-server show -g $RG -n psql-ridgeline-prod-cus-01 --query \"{publicAccess:network.publicNetworkAccess,subnet:network.delegatedSubnetResourceId,dnsZone:network.privateDnsZoneArmResourceId}\""
run NET-5 "az network private-dns record-set a list -g $RG -z ridgeline-prod-cus.private.postgres.database.azure.com --query \"[].{name:name,ip:aRecords[0].ipv4Address}\" -o table"
run NET-5 "nslookup psql-ridgeline-prod-cus-01.postgres.database.azure.com"
run NET-5 "nslookup $FQDN"
run NET-6 "echo | openssl s_client -connect $FQDN:443 -servername $FQDN 2>/dev/null | openssl x509 -noout -subject -issuer -dates"
run NET-6 "curl -sS -o /dev/null -w 'http -> %{http_code} %{redirect_url}\n' http://$FQDN/health"
run NET-6 "az monitor app-insights web-test list -g $RG --query \"[].{name:name,freq:frequency,ssl:request.requestUrl,validation:validationRules}\" -o json"
run NET-7 "curl -sS -o /dev/null -w '%{http_code}\n' \"https://$FQDN/?q=<script>alert(1)</script>\""
run NET-7 "curl -sS -o /dev/null -w '%{http_code}\n' \"https://$FQDN/product/1%20UNION%20SELECT%20password%20FROM%20users\""
run NET-7 "curl -sS -o /dev/null -w '%{http_code}\n' \"https://$FQDN/../../etc/passwd\""
run NET-7 "curl -sS -o /dev/null -w '%{http_code}\n' https://$FQDN/"
run SEC-2 "az storage account list -g $RG --query \"[].{name:name,https:enableHttpsTrafficOnly,tls:minimumTlsVersion,sharedKey:allowSharedKeyAccess,blobEnc:encryption.services.blob.enabled,keySource:encryption.keySource}\" -o table"
run SEC-2 "az postgres flexible-server show -g $RG -n psql-ridgeline-prod-cus-01 --query \"{storageEncryption:dataEncryption.type}\""
run SEC-2 "az postgres flexible-server parameter show -g $RG -s psql-ridgeline-prod-cus-01 -n require_secure_transport --query \"{name:name,value:value}\""
run SEC-2 "az postgres flexible-server parameter show -g $RG -s psql-ridgeline-prod-cus-01 -n ssl_min_protocol_version --query \"{name:name,value:value}\""
run SEC-2 "az functionapp show -g $RG -n $FUNC --query \"{httpsOnly:httpsOnly,minTls:siteConfig.minTlsVersion}\""
run SEC-3 "az keyvault show -n kv-ridgeline-prod-cus --query \"{rbac:properties.enableRbacAuthorization,softDelete:properties.enableSoftDelete,purgeProtection:properties.enablePurgeProtection}\""
run SEC-3 "az keyvault secret list --vault-name kv-ridgeline-prod-cus --query \"[].{name:name,enabled:attributes.enabled,updated:attributes.updated}\" -o table"
run SEC-3 "az containerapp show -g $RG -n $APP --query \"{identity:identity.type,secrets:properties.configuration.secrets,registries:properties.configuration.registries}\""
run SEC-3 "az postgres flexible-server show -g $RG -n psql-ridgeline-prod-cus-01 --query authConfig"
run SEC-3 "az postgres flexible-server microsoft-entra-admin list -g $RG -s psql-ridgeline-prod-cus-01 --query \"[].{name:principalName,type:principalType}\" -o table"
run SEC-3 "az functionapp config appsettings list -g $RG -n $FUNC --query \"[].name\" -o tsv"
run SEC-3 "az acr show -n $ACR --query adminUserEnabled"
run SEC-5 "az role assignment list --all --query \"[?contains(scope,'$SUB')].{principal:principalName,type:principalType,role:roleDefinitionName,scope:scope}\" -o table"
run SEC-5 "az role definition list --custom-role-only true --query \"[].{name:roleName,scopes:assignableScopes}\" -o json"
run SEC-7 "az lock list --query \"[].{name:name,level:level,resource:id}\" -o table"
run SEC-8 "az policy assignment list --query \"[].{name:displayName,enforcement:enforcementMode,scope:scope}\" -o table"
run SEC-8 "az policy state summarize --query \"policyAssignments[].{assignment:policyAssignmentId,nonCompliant:results.nonCompliantResources}\" -o table"
run SEC-9 "az security pricing list --query \"value[].{plan:name,tier:pricingTier}\" -o table"
run SEC-9 "az security assessment list --query \"[?status.code=='Unhealthy'].{rec:displayName,severity:metadata.severity,resource:resourceDetails.Id}\" -o table"
echo "evidence written to $O"
