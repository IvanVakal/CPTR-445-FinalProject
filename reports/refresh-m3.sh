#!/usr/bin/env bash
# Refresh the live numbers in Milestone 3 (OPS-2 baseline, OPS-6 cost, OPS-7 uptime, fired alerts) and rebuild the document.
# Run any time after 2026-12-02 22:21 UTC (end of the 48-hour baseline):   reports/refresh-m3.sh
# Read-only against Azure. Load-test windows are excluded from the baseline.
set -euo pipefail
cd "$(dirname "$0")"
REPO=$(cd .. && pwd)
W=$(az monitor log-analytics workspace show -g rg-ridgeline-prod-cus-01 -n log-ridgeline-prod-cus-01 --query customerId -o tsv)
START=2026-11-30T22:21:00Z
EXCL="| where not(TimeGenerated between (datetime(2026-12-01T01:44:00Z) .. datetime(2026-12-01T02:05:00Z))) and not(TimeGenerated between (datetime(2026-12-01T03:15:00Z) .. datetime(2026-12-01T03:35:00Z)))"
q() { az monitor log-analytics query -w "$W" -o json --analytics-query "$1"; }
TMP=$(mktemp -d)

echo "querying baseline..."
q "AzureMetrics | where TimeGenerated > datetime($START) and ResourceProvider=='MICROSOFT.APP' and MetricName in ('UsageNanoCores','WorkingSetBytes','RxBytes','TxBytes','Replicas') $EXCL | summarize avg=avg(Average), p95=percentile(Average,95), mx=max(Maximum) by MetricName" > "$TMP/web.json"
q "AzureMetrics | where TimeGenerated > datetime($START) and ResourceProvider=='MICROSOFT.DBFORPOSTGRESQL' and Resource=~'psql-ridgeline-prod-cus-01' and MetricName in ('cpu_percent','memory_percent','storage_percent','disk_iops_consumed_percentage','active_connections','cpu_credits_remaining') $EXCL | summarize avg=avg(Average), p95=percentile(Average,95), mx=max(Maximum) by MetricName" > "$TMP/db.json"
q "ContainerAppConsoleLogs_CL | where TimeGenerated > datetime($START) and ContainerName_s=='storefront' $EXCL | extend j=parse_json(Log_s) | where tostring(j.msg)=='request' and tostring(j.path) !startswith '/static' | summarize n=count(), p50=percentile(todouble(j.ms),50), p95=percentile(todouble(j.ms),95), mx=max(todouble(j.ms))" > "$TMP/rt.json"
q "AppAvailabilityResults | where TimeGenerated > datetime($START) | summarize runs=count(), ok=countif(Success==true), avgMs=avg(DurationMs), p95=percentile(DurationMs,95)" > "$TMP/avail.json"
echo "querying alerts..."
az rest --method get --url "https://management.azure.com/subscriptions/$(az account show --query id -o tsv)/providers/Microsoft.AlertsManagement/alerts?api-version=2019-05-05-preview&timeRange=30d" \
  --query "value[].{rule:properties.essentials.alertRule, sev:properties.essentials.severity, state:properties.essentials.monitorCondition, fired:properties.essentials.startDateTime, resolved:properties.essentials.monitorConditionResolvedDateTime}" -o json > "$TMP/alerts.json"
echo "querying cost..."
"$REPO/scripts/evidence/cost-showback.sh" 2026-11-01 "$(date -u +%F)" 2>/dev/null | grep -v WARNING > "$REPO/evidence/m3/OPS-6_showback.txt" || true

python3 -I - "$TMP" "$REPO" <<'PY'
import json, sys, datetime
tmp, repo = sys.argv[1], sys.argv[2]
def num(v):
    try: return float(v) if isinstance(v, str) and v.strip() not in ("",) and v.replace(".", "", 1).replace("-", "", 1).replace("e", "", 1).isdigit() else v
    except ValueError: return v
def L(f):
    d = json.load(open(f"{tmp}/{f}"))
    return [{k: num(v) for k, v in r.items()} for r in d] if isinstance(d, list) and d and isinstance(d[0], dict) and "TableName" in d[0] else d
D = json.load(open("m3-data.json"))
now = datetime.datetime.now(datetime.timezone.utc)
start = datetime.datetime(2026, 11, 30, 22, 21, tzinfo=datetime.timezone.utc)
hours = (now - start).total_seconds() / 3600
D["asOf"] = now.strftime("%Y-%m-%d %H:%M UTC"); D["hoursLive"] = f"{hours:.1f}"
web = {r["MetricName"]: r for r in L("web.json")}; db = {r["MetricName"]: r for r in L("db.json")}
f = lambda v, d=1: f"{v:.{d}f}"
rows = []
if "UsageNanoCores" in web: r = web["UsageNanoCores"]; rows.append(["Web CPU (cores, per revision)", f(r["avg"]/1e9, 3), f(r["p95"]/1e9, 3), f(r["mx"]/1e9, 3), "< 0.05 cores; spikes on deployments"])
if "WorkingSetBytes" in web: r = web["WorkingSetBytes"]; rows.append(["Web memory (working set)", f"{r['avg']/1048576:.0f} MB", f"{r['p95']/1048576:.0f} MB", f"{r['mx']/1048576:.0f} MB", "150–200 MB (limit 1 GiB per replica)"])
if "RxBytes" in web and "TxBytes" in web: rows.append(["Web network in / out per minute", f"{web['RxBytes']['avg']/1024:.1f} KB / {web['TxBytes']['avg']/1024:.1f} KB", f"{web['RxBytes']['p95']/1024:.0f} KB / {web['TxBytes']['p95']/1024:.0f} KB", f"{web['RxBytes']['mx']/1024:.0f} KB / {web['TxBytes']['mx']/1024:.0f} KB", "Proportional to requests"])
if "Replicas" in web: r = web["Replicas"]; rows.append(["Web replicas", f(r["avg"]), f(r["p95"], 0), f(r["mx"], 0), "2 (min); more only during releases or load"])
names = [("cpu_percent", "DB CPU %", "< 20 %"), ("memory_percent", "DB memory %", "55–62 %"), ("storage_percent", "DB storage %", "flat; alert > 80 %"),
         ("disk_iops_consumed_percentage", "DB disk IOPS consumed %", "< 5 %"), ("active_connections", "DB active connections", "5–12; hard limit ~47"), ("cpu_credits_remaining", "DB CPU credits remaining", "> 10")]
for k, label, rng in names:
    if k in db: r = db[k]; rows.append([label, f(r["avg"]), f(r["p95"]), f(r["mx"]), rng])
rt = L("rt.json"); av = L("avail.json")
if rt and rt[0].get("n"):
    r = rt[0]; rows.append(["Storefront page response time (ms)", f"p50 {r['p50']:.0f}", f"{r['p95']:.0f}", f"{r['mx']:.0f}", f"n = {int(r['n'])} requests"])
if av and av[0].get("runs"):
    a = av[0]; rows.append(["Synthetic test /health (ms)", f"{a['avgMs']:.0f}", f"{a['p95']:.0f}", "—", "150–400 ms"])
    D["availRuns"], D["availOk"], D["availAvgMs"] = int(a["runs"]), int(a["ok"]), f"{a['avgMs']:.0f}"
    D["availPct"] = round(100.0 * a["ok"] / a["runs"], 2)
D["baseline"] = rows
al = L("alerts.json")
D["firedAlerts"] = "Rule                         Sev   State     Fired (UTC)           Resolved (UTC)\n" + "\n".join(
    f"{a['rule'].split('/')[-1]:<28} {a['sev']:<5} {a['state']:<9} {str(a['fired'])[:19].replace('T',' '):<21} {str(a.get('resolved') or '')[:19].replace('T',' ')}" for a in sorted(al, key=lambda a: a["fired"]))
sb = open(f"{repo}/evidence/m3/OPS-6_showback.txt").read().strip()
if sb:
    D["showback"] = sb
    for line in sb.splitlines():
        if line.startswith("Budget"):
            parts = line.split(); D["spend"] = parts[4]; D["spendPct"] = parts[6].strip("(%)")
json.dump(D, open("m3-data.json", "w"), indent=1)
print(f"updated: {hours:.1f} h live, availability {D.get('availPct')} %, {len(rows)} baseline rows, {len(al)} alerts")
PY
node m3.js "$REPO/../Milestone 3 - Operations.docx"
echo "Done. If the baseline now covers 48 h, also update the 'Status of the Operating Period' wording in m3.js."
