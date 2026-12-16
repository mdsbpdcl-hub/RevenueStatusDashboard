# Tests

The sample report files are not in this repository (they hold real figures). Put them in a folder and run:

```
# 1. desktop app (v1.5) vs browser engine: every cell of every sheet of the Excel report, and the upload data
python3 py_reference.py <desktop app folder> <reports folder> <out_py>
node node_run.js <desktop app folder>/config <reports folder> <out_js>
python3 compare.py <out_py>/*.xlsx <out_js>/*.xlsx <out_py>/payload_py.json <out_js>/payload_js.json

# 2. changed layouts and bad files (12 cases), both engines, compared
python3 make_cases.py <reports folder> <cases folder>
HERE=$PWD ./run_cases.sh <desktop app folder> <cases folder> <out folder>

# 3. the page in a real browser against a stand-in of the web app running the real Code.gs
CFG_DIR=<desktop app folder>/config node server.js &
IN_DIR=<reports folder> node e2e.js
```

Wording that names a desktop file (`settings.ini`, `collection_targets.csv`, `master_hierarchy.csv`) reads "the settings", "the targets list" or "the master list" on the web; `compare.py` allows for that and for the Notes sheet.

# Dashboard targets (v1.7)

```
python3 build_targets.py <target files folder> <data folder>      # rows for the Monthly_Targets tab (names matched to the dashboard)
node dash_server.js <sections.json> <monthly_targets.json> &        # real Code.gs + Dashboard.html with one day's figures
node dash_e2e.js <out folder>                                       # opens the Targets view, downloads its tables, screenshots
python3 dash_targets_check.py <sections.json> <monthly_targets.json> 2026-12 <out folder>   # independent recalculation
```

# Top & Bottom view and PDF export

```
node dash_server.js <sections.json> <monthly_targets.json> &
node tb_e2e.js <out folder> <node_modules ...>   # Top & Bottom figures only; its PDF steps used the old in-view buttons, now covered by pres_e2e.js
python3 tb_check.py <sections.json> <monthly_targets.json> 2026-12 <out folder>         # recomputes every top/bottom list
```


## Header PDF menu and full-screen circle view
`node pres_e2e.js <out dir> <node_modules dir>` with `dash_server.js` running. Makes every PDF from the header menu (Bihar, one circle, and from the full-screen view), steps through every circle with the buttons, keys and list, switches to NBPDCL, and checks 390, 820 and 1920 px widths.

## Officer names and district map (v1.9)
```
node officers_test.js master.json hr.json sections.json officers_out.json [officers_tab.json]   # runs refreshOfficers() from Code.gs
OFF_MASTER=master.json OFF_HR=hr.json node dash_server.js <sections.json> <monthly_targets.json> &
node map_e2e.js <out dir>     # map, legend, district panel, officer lines on every full-screen circle, 390/820 px, NBPDCL
```
`master.json` / `hr.json` hold each tab as rows (first row = headings).

## Sections without a target
```
node dash_server.js sections_1216.json mt_with_section_list.json &
node notarget_e2e.js <out dir>   # "Without target" filter; sets one per consumer and one with no active consumers (fixed)
```

## Revenue progress review PDF
```
node dash_server.js sections_two_dates.json monthly_targets.json &   # e.g. 09-12 and 16-12 reports
FONT_DIR=<unpacked @expo-google-fonts/tinos> node pr_e2e.js <out dir>   # makes the progress review for Bihar and for Purnea circle
```
The comparison report is the latest one at least 7 days earlier in the same month (else the first of the month); none on the first report of a month.
