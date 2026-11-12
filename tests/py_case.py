import sys, json, glob, os, datetime as dt
sys.path.insert(0, sys.argv[1])
import revenue_report_app as A
s = A.Settings(sys.argv[1] + "/config")
files = sorted(glob.glob(sys.argv[2] + "/*"))
sel, rows, errs = A.sort_files(files, s)
res = A.run_job(sel, dt.date(2026, 10, 21), sys.argv[3], s, today=dt.date(2026, 11, 12))
json.dump({"rows": [[os.path.basename(r["path"]), r["discom"], r["kind_title"], r["note"], r["ok"]] for r in rows], "errors": errs,
           "fail": res.fail_count, "warn": res.warn_count, "report": os.path.basename(res.report_path) if res.report_path else None, "error": res.error}, open(sys.argv[3] + "/py.json", "w"), indent=1)
if res.payload: json.dump(res.payload, open(sys.argv[3] + "/payload_py.json", "w"))
