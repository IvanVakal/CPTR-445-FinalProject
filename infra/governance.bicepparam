using 'governance.bicep'

param operatorsGroupId = readEnvironmentVariable('OPERATORS_GROUP_ID')
param auditorsGroupId = readEnvironmentVariable('AUDITORS_GROUP_ID')
param budgetEmail = readEnvironmentVariable('ALERT_EMAIL')
