"""Independent check of the dashboard's target figures. Works out section targets from the target rows and the day's
active consumers, rolls them up, and compares with the CSV files the dashboard page downloaded.
Usage: dash_targets_check.py sections.json monthly_targets.json month csv_dir
Rule: a Section row is used as given; every other section of a division with a Division row gets its share by active consumers."""
import json, sys, csv, glob, os, re
from collections import defaultdict
secs, mt, month, cdir = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))[1:], sys.argv[3], sys.argv[4]
def n(x): return re.sub(r'\s+', ' ', str(x or '').strip().upper())
exp = {}   # (lvl, key...) -> [cons, target, collection]
for d, rows in secs.items():
    rws = [r for r in mt if r[0] == d and r[1] == month]
    sec_t = {(n(r[4]), n(r[5]), n(r[6])): float(r[7]) for r in rws if r[2] == 'Section'}
    sec_r = {(n(r[4]), n(r[5]), n(r[6])): float(r[9]) for r in rws if r[2] == 'Section' and len(r) > 9 and str(r[9]).strip() != ''}   # changed on the dashboard: per consumer
    div_t = {n(r[4]): float(r[7]) for r in rws if r[2] == 'Division'}
    div_has_sec = {k[0] for k in sec_t}
    div_act = defaultdict(float)
    for r in rows: div_act[n(r[2])] += float(r[5] or 0)
    for r in rows:
        c, dv, sb, sc, act, col = n(r[1]), n(r[2]), n(r[3]), n(r[4]), float(r[5] or 0), float(r[15] or 0)
        k = (dv, sb, sc)
        if k in sec_r: t = sec_r[k] * act / 1e5          # changed on the dashboard: follows active consumers
        elif k in sec_t: t = sec_t[k]                    # a section row always wins
        elif dv in div_t and div_act[dv] > 0: t = div_t[dv] * act / div_act[dv]   # others: share of the division target
        else: continue
        for key in (('c', d, c), ('d', d, c, dv), ('s', d, c, dv, sb), ('x', d, c, dv, sb, sc)):
            e = exp.setdefault(key, [0.0, 0.0, 0.0]); e[0] += act; e[1] += t; e[2] += col
bad = 0; checked = 0
for lvl, f in (('c', 'Circles'), ('d', 'Divisions'), ('s', 'SubDivisions'), ('x', 'Sections')):
    path = glob.glob(os.path.join(cdir, '*_%s.csv' % f))[0]
    rows = list(csv.reader(open(path, encoding='utf-8-sig')))[1:]
    got = {}
    for r in rows:
        nk = {'c': 2, 'd': 3, 's': 4, 'x': 5}[lvl]
        if r[nk + 1] == '': continue                       # no target
        got[(lvl,) + tuple(r[:nk])] = r
    want = {k: v for k, v in exp.items() if k[0] == lvl}
    if set(got) != set(want): print(f, 'different units:', len(set(got) ^ set(want))); bad += 1
    for k, (cons, t, col) in want.items():
        r = got.get(k)
        if not r: continue
        nk = len(k) - 1
        vals = [float(x) if x != '' else 0.0 for x in r[nk:nk + 6]]
        exp_vals = [cons, t, t * 1e5 / cons if cons else 0, col, col / t * 100 if t else 0, t - col]
        tol = [0.5, 0.006, 1.0, 0.006, 0.06, 0.006]
        checked += 1
        if any(abs(a - b) > tl for a, b, tl in zip(vals, exp_vals, tol)):
            bad += 1
            if bad < 8: print('DIFF', k, vals, [round(x, 3) for x in exp_vals])
    print('%-12s units %4d  target %12.2f  collected %11.2f' % (f, len(want), sum(v[1] for v in want.values()), sum(v[2] for v in want.values())))
print('checked', checked, 'units; differences:', bad)
sys.exit(1 if bad else 0)
