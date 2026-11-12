#!/bin/bash
# Runs every case through the desktop engine and the browser engine and compares the results.
APP=$1; CASES=$2; OUT=$3; HERE=$(cd "$(dirname "$0")" && pwd)
rm -rf "$OUT"; mkdir -p "$OUT"; total=0; okc=0
for c in "$CASES"/*/; do
  n=$(basename "$c"); total=$((total+1)); mkdir -p "$OUT/$n/py" "$OUT/$n/js"
  python3 -W ignore "$HERE/py_case.py" "$APP" "$c" "$OUT/$n/py" >/dev/null 2>&1 || echo "  python error in $n"
  node "$HERE/js_case.js" "$APP/config" "$c" "$OUT/$n/js" || echo "  node error in $n"
  r=$(python3 - "$OUT/$n" <<'PY'
import json, sys, glob, subprocess
d = sys.argv[1]; p = json.load(open(d + "/py/py.json")); j = json.load(open(d + "/js/js.json"))
msg = []
for k in ("rows", "errors", "fail", "warn", "report"):
    a, b = p[k], j[k]
    if k == "errors" or k == "rows": a = json.dumps(a).replace("master_hierarchy.csv", "the master list").replace("settings.ini", "the settings"); b = json.dumps(b)
    if a != b: msg.append("%s: py=%s js=%s" % (k, a, b))
if (p["error"] is None) != (j["error"] is None): msg.append("error: py=%s js=%s" % (p["error"], j["error"]))
xa = glob.glob(d + "/py/*.xlsx"); xb = glob.glob(d + "/js/*.xlsx")
if xa and xb:
    args = ["python3", "-W", "ignore", sys.argv[0].replace("-", "") if False else "compare.py", xa[0], xb[0]]
    pa, pb = glob.glob(d + "/py/payload_py.json"), glob.glob(d + "/js/payload_js.json")
    if pa and pb: args += [pa[0], pb[0]]
    out = subprocess.run(args, capture_output=True, text=True, cwd=__import__("os").environ["HERE"])
    last = [l for l in out.stdout.splitlines() if "differences" in l]
    if out.returncode or any(not l.rstrip().endswith(" 0") and "differences: 0" not in l for l in last): msg.append(out.stdout[-1500:])
    msg.insert(0, " | ".join(l.strip() for l in last))
elif xa or xb: msg.append("report made by only one engine: py=%s js=%s" % (bool(xa), bool(xb)))
print("\n    ".join(msg) if msg else "no report (both)")
PY
)
  echo "$n: fail=$(python3 -c "import json;print(json.load(open('$OUT/$n/py/py.json'))['fail'])") warn=$(python3 -c "import json;print(json.load(open('$OUT/$n/py/py.json'))['warn'])") :: $r"
done
