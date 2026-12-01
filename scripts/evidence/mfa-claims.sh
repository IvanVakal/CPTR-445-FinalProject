#!/usr/bin/env bash
# SEC-4 evidence: decode ONLY the authentication claims of the signed-in user's Azure token.
# "amr" = authentication methods reference; "mfa" means the sign-in that issued the token used MFA.
# The token itself is never printed or stored.
set -euo pipefail
echo "# SEC-4 MFA evidence, collected $(date -u +%FT%TZ)"
echo '$ az account get-access-token | decode claims upn, tid, amr, acrs, iat (token not shown)'
az account get-access-token --query accessToken -o tsv | python3 -I -c "
import sys,json,base64,datetime
p=sys.stdin.read().strip().split('.')[1]; p+='='*(-len(p)%4); c=json.loads(base64.urlsafe_b64decode(p))
print(json.dumps({'upn':c.get('upn'),'tid':c.get('tid'),'amr':c.get('amr'),'acrs':c.get('acrs'),
  'iat':datetime.datetime.fromtimestamp(c['iat'],datetime.timezone.utc).isoformat()},indent=2))"
