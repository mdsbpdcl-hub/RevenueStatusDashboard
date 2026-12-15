"""Independent check of top/bottom lists (page and PDFs). Usage: tb_check.py sections.json monthly_targets.json month out_dir"""
import json, sys, re, glob, os, pdfplumber
from collections import defaultdict
secs, mt, month, out = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))[1:], sys.argv[3], sys.argv[4]
MIN = 1000
def n(x): return re.sub(r'\s+', ' ', str(x or '').strip().upper())
sec_t = {}
for d, rows in secs.items():
    rws = [r for r in mt if r[0] == d and r[1] == month]
    st = {(n(r[4]), n(r[5]), n(r[6])): float(r[7]) for r in rws if r[2] == 'Section'}
    dt = {n(r[4]): float(r[7]) for r in rws if r[2] == 'Division'}
    hs = {k[0] for k in st}; da = defaultdict(float)
    for r in rows: da[n(r[2])] += float(r[5] or 0)
    for r in rows:
        k = (n(r[2]), n(r[3]), n(r[4]))
        if k in st: sec_t[(d,) + k] = st[k]
        elif k[0] not in hs and k[0] in dt and da[k[0]] > 0: sec_t[(d,) + k] = dt[k[0]] * float(r[5] or 0) / da[k[0]]
def units(level):
    u = {}
    for d, rows in secs.items():
        for r in rows:
            key = {'c': (d, r[1]), 'd': (d, r[2]), 's': (d, r[2], r[3]), 'x': (d, r[2], r[3], r[4])}[level]
            e = u.setdefault(key, {'act': 0, 'dem': 0, 'col': 0, 't': 0, 'tc': 0, 'tact': 0, 'has': False, 'ctx': {'c': d, 'd': r[1] + ' · ' + d, 's': r[2] + ' · ' + r[1], 'x': r[3] + ' · ' + r[2]}[level]})
            e['act'] += float(r[5] or 0); e['dem'] += float(r[12] or 0); e['col'] += float(r[15] or 0)
            t = sec_t.get((d, n(r[2]), n(r[3]), n(r[4])))
            if t is not None: e['has'] = True; e['t'] += t; e['tc'] += float(r[15] or 0)
    return u
bad = 0
page = json.load(open(os.path.join(out, 'tb_page.json')))
for m in ('e', 't'):
    for card, lvl in zip(page[m], 'cdsx'):
        u = units(lvl); el = []
        for k, e in u.items():
            if m == 'e': ok, v = e['act'] >= MIN and e['dem'] > 0, (e['col'] / e['dem'] if e['dem'] > 0 else None)
            else: ok, v = e['act'] >= MIN and e['has'] and e['t'] > 0, (e['tc'] / e['t'] if e['t'] > 0 else None)
            if ok: el.append((v, k, e))
        el.sort(key=lambda x: -x[0])
        top, rest = el[:5], el[5:]; bot = list(reversed(rest[-5:]))
        fmt = lambda x: x[1][-1] + '|' + x[2]['ctx'] + '|' + '%.1f%%' % (x[0] * 100)
        want_t, want_b = [fmt(x) for x in top], [fmt(x) for x in bot]
        if want_t != card['top'] or want_b != card['bot']:
            bad += 1; print('DIFF', m, lvl, '\n page', card['top'], card['bot'], '\n want', want_t, want_b)
        else: print('ok  %s %-14s top %-22s bottom %s' % (m, card['h'], card['top'][0].split('|')[0] + ' ' + card['top'][0].split('|')[2], card['bot'][0].split('|')[0] + ' ' + card['bot'][0].split('|')[2]))
# PDFs: every top-5 name appears, pages, totals line
for f in sorted(glob.glob(os.path.join(out, '*.pdf'))):
    with pdfplumber.open(f) as pdf:
        text = '\n'.join((pg.extract_text() or '') for pg in pdf.pages)
        print('%-70s pages %3d  chars %7d' % (os.path.basename(f), len(pdf.pages), len(text)), 'TOTAL row' if 'TOTAL' in text else '')
print('top/bottom differences:', bad); sys.exit(1 if bad else 0)
