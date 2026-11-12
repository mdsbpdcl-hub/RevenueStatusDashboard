"""Writes the desktop app's report and upload data for the sample files (reference for the JS engine)."""
import sys, json, glob, datetime as dt
sys.path.insert(0, sys.argv[1])
import revenue_report_app as A
s = A.Settings(sys.argv[1] + "/config")
files = sorted(glob.glob(sys.argv[2] + "/*.xlsx"))
sel, rows, errs = A.sort_files(files, s)
res = A.run_job(sel, dt.date(2026, 10, 21), sys.argv[3], s)
print(res.report_path, res.fail_count, res.warn_count)
json.dump(res.payload, open(sys.argv[3] + "/payload_py.json", "w"))
