"""Builds test cases (changed layouts and bad files) from the four sample reports. Usage: make_cases.py in_dir out_dir"""
import sys, os, csv, shutil, random, openpyxl
src, out = sys.argv[1], sys.argv[2]
F = {"smon": "SubDivision_or_Section_Wise_Monitoring_For_Billing_And_Collection_Report_1.xlsx", "nmon": "SubDivision_or_Section_Wise_Monitoring_For_Billing_And_Collection_Report_4.xlsx",
     "ssrc": "Source_Wise_Collection_Report.xlsx", "nsrc": "Source_Wise_Collection_Report_12.xlsx"}
def rows(k):
    ws = openpyxl.load_workbook(os.path.join(src, F[k])).active
    return [list(r) for r in ws.iter_rows(values_only=True)]
R = {k: rows(k) for k in F}
def hdr(rs):
    for i, r in enumerate(rs):
        if any(isinstance(c, str) and "division" in c.lower() for c in r if c): return i
def save_xlsx(path, rs):
    wb = openpyxl.Workbook(); ws = wb.active
    for r in rs: ws.append(r)
    wb.save(path)
def save_csv(path, rs):
    with open(path, "w", newline="", encoding="utf-8") as f: csv.writer(f).writerows([["" if c is None else c for c in r] for r in rs])
def case(name, files):
    d = os.path.join(out, name); os.makedirs(d, exist_ok=True)
    for fn, rs in files.items():
        p = os.path.join(d, fn)
        if isinstance(rs, bytes): open(p, "wb").write(rs)
        elif fn.endswith(".csv"): save_csv(p, rs)
        else: save_xlsx(p, rs)
def all4(**over):
    base = {"smon.xlsx": R["smon"], "ssrc.xlsx": R["ssrc"], "nmon.xlsx": R["nmon"], "nsrc.xlsx": R["nsrc"]}
    base.update(over); return {k: v for k, v in base.items() if v is not None}
random.seed(7)
# 1 all as CSV
case("c01_csv", {"smon.csv": R["smon"], "ssrc.csv": R["ssrc"], "nmon.csv": R["nmon"], "nsrc.csv": R["nsrc"]})
# 2 columns reordered + extra unknown column + title rows removed
def reorder(rs):
    h = hdr(rs); body = rs[h:]
    n = max(len(r) for r in body); idx = list(range(n)); random.shuffle(idx)
    return [[(r + [None] * n)[i] for i in idx] + ["x" if j else "Remarks"] for j, r in enumerate(body)]
case("c02_reordered", all4(**{"smon.xlsx": reorder(R["smon"]), "nsrc.xlsx": reorder(R["nsrc"])}))
# 3 a monitoring column dropped (smart billed) and 50 rows removed from the end (with total row kept -> total mismatch FAIL)
def drop_col(rs, word):
    h = hdr(rs); j = [i for i, c in enumerate(rs[h]) if c and word in str(c).lower()][0]
    return [r[:j] + r[j + 1:] for r in rs]
case("c03_dropcol", all4(**{"smon.xlsx": drop_col(drop_col(R["smon"], "non-smart billing"), "paying"), "nmon.xlsx": drop_col(R["nmon"], "non-smart consumers")}))
def cut(rs, n):
    h = hdr(rs); body = rs[h + 1:]
    tot = [r for r in body if any(isinstance(c, str) and "total" in c.lower() for c in r if c)]
    data = [r for r in body if r not in tot]
    return rs[:h + 1] + data[:-n] + tot
case("c04_rows_removed", all4(**{"nmon.xlsx": cut(R["nmon"], 50)}))
# 5 duplicated row (exact repeat) -> FAIL; and one row with text in a number cell
def dup(rs):
    h = hdr(rs); r2 = [list(r) for r in rs]; r2.insert(h + 5, list(r2[h + 4])); return r2
def badnum(rs):
    h = hdr(rs); r2 = [list(r) for r in rs]
    j = max(i for i, c in enumerate(r2[h + 3]) if isinstance(c, (int, float)))
    r2[h + 3][j] = "abc"; return r2
case("c05_dup_badnum", all4(**{"smon.xlsx": dup(R["smon"]), "nsrc.xlsx": badnum(R["nsrc"])}))
# 6 no heading rows (data only) for a source-wise file
case("c06_headerless", all4(**{"ssrc.xlsx": [r for r in R["ssrc"][hdr(R["ssrc"]) + 1:]]}))
# 7 only SB files, no source-wise for NB, plus a damaged xlsx and a fake .xls
case("c07_partial_bad", {"smon.xlsx": R["smon"], "ssrc.xlsx": R["ssrc"], "nmon.xlsx": R["nmon"], "broken.xlsx": b"PK\x03\x04garbage", "old.xls": b"\xd0\xcf\x11\xe0" + b"\0" * 600})
# 8 same file twice
case("c08_same_twice", all4(**{"smon_copy.xlsx": R["smon"]}))
# 9 two monitoring for one DISCOM (NB monitoring renamed but cut differently)
case("c09_two_mon", all4(**{"nmon2.xlsx": cut(R["nmon"], 3)}))
# 10 headings renamed (loose matching)
def rename(rs, mapping):
    h = hdr(rs); r2 = [list(r) for r in rs]
    r2[h] = [mapping.get(str(c).strip(), c) if c else c for c in r2[h]]; return r2
case("c10_renamed", all4(**{"smon.xlsx": rename(R["smon"], {"Total Current Assessment (Rs. In Lakhs)": "Current Assessment Rs Lakh", "Total Receipt": "Receipts", "Total Collection (Rs. In Lakhs)": "Collection (Rs Lakh)", "Total Billed Unit": "Billed Units"}),
                            "ssrc.xlsx": rename(R["ssrc"], {"Amount Collected(Rs.)": "Amount Collected (Rs.)", "No Of Receipts": "No. of Receipts"})}))
# 11 Discom column removed from source-wise files (DISCOM found from Divisions)
def drop_discom(rs):
    h = hdr(rs); j = [i for i, c in enumerate(rs[h]) if c and str(c).strip().lower() == "discom"][0]
    return [r[:j] + r[j + 1:] for r in rs]
case("c11_no_discom_col", all4(**{"ssrc.xlsx": drop_discom(R["ssrc"]), "nsrc.xlsx": drop_discom(R["nsrc"])}))
# 12 blank lines and a repeated heading in the middle, and title rows above the heading
def noisy(rs):
    h = hdr(rs); r2 = [["Revenue report"], [], ["Date: 21-10-2026"]] + [list(r) for r in rs[:h + 1]]
    body = [list(r) for r in rs[h + 1:]]
    return r2 + body[:100] + [[], list(rs[h])] + body[100:]
case("c12_noisy", all4(**{"nmon.xlsx": noisy(R["nmon"]), "nsrc.xlsx": noisy(R["nsrc"])}))
