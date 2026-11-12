"""Compares two report workbooks cell by cell, and two upload JSON files. Usage: compare.py a.xlsx b.xlsx [a.json b.json]"""
import sys, json, openpyxl, math
IGNORE_SHEET_ROWS = {("Report_Info", "Prepared at"), ("Report_Info", "App version"), ("Report_Info", "Settings folder"), ("Report_Info", "Settings from")}
IGNORE_SHEETS_TEXT = {"Notes"}   # wording adapted for the web (where settings live)
WEB_WORDING = [("settings.ini", "the settings"), ("collection_targets.csv", "the targets list")]
def close(a, b):
    if isinstance(a, str):
        for x, y in WEB_WORDING: a = a.replace(x, y)
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-6)
    return (a if a not in ("", None) else None) == (b if b not in ("", None) else None)
a = openpyxl.load_workbook(sys.argv[1]); b = openpyxl.load_workbook(sys.argv[2])
bad = 0; cells = 0
print("sheets A:", len(a.sheetnames), "B:", len(b.sheetnames), "same order:", a.sheetnames == b.sheetnames)
for name in a.sheetnames:
    if name not in b.sheetnames: print("MISSING in B:", name); bad += 1; continue
    wa, wb = a[name], b[name]
    if (wa.max_row, wa.max_column) != (wb.max_row, wb.max_column):
        print("SIZE", name, (wa.max_row, wa.max_column), (wb.max_row, wb.max_column)); bad += 1
    if wa.freeze_panes != wb.freeze_panes or wa.auto_filter.ref != wb.auto_filter.ref:
        print("LAYOUT", name, wa.freeze_panes, wb.freeze_panes, wa.auto_filter.ref, wb.auto_filter.ref); bad += 1
    nb = 0
    for r in range(1, max(wa.max_row, wb.max_row) + 1):
        for c in range(1, max(wa.max_column, wb.max_column) + 1):
            x, y = wa.cell(r, c), wb.cell(r, c); cells += 1
            if (name, wa.cell(r, 1).value) in IGNORE_SHEET_ROWS or (name in IGNORE_SHEETS_TEXT and c == 2): continue
            if not close(x.value, y.value) or x.style_id != y.style_id and x.number_format != y.number_format:
                nb += 1
                if nb <= 6: print("DIFF %s!%s%d: %r | %r" % (name, openpyxl.utils.get_column_letter(c), r, x.value, y.value))
    if nb: print("  ", name, nb, "cells differ"); bad += nb
print("cells compared:", cells, "differences:", bad)
if len(sys.argv) > 4:
    p, q = json.load(open(sys.argv[3])), json.load(open(sys.argv[4]))
    jb = 0
    def walk(x, y, path):
        global jb
        if path in ("/appVersion", "/preparedAt"): return
        if isinstance(x, dict):
            if set(x) != set(y): print("JSON keys", path, set(x) ^ set(y)); jb += 1
            for k in x:
                if k in y: walk(x[k], y[k], path + "/" + k)
        elif isinstance(x, list):
            if len(x) != len(y): print("JSON len", path, len(x), len(y)); jb += 1; return
            for i, (u, v) in enumerate(zip(x, y)): walk(u, v, path + "/%d" % i)
        elif not close(x, y):
            jb += 1
            if jb < 10: print("JSON", path, x, y)
    walk(p, q, "")
    print("payload differences:", jb, "| sections", {d: len(p["discoms"][d]["sections"]) for d in p["discoms"]}, "| channels", {d: len(p["discoms"][d]["channels"]) for d in p["discoms"]})
sys.exit(1 if bad else 0)
