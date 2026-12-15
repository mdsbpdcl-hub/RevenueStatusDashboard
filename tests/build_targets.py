"""Builds the Monthly_Targets rows from the user's target files (names matched to dashboard spellings)."""
import json, re, sys, csv, openpyxl, warnings; warnings.filterwarnings('ignore')
A = sys.argv[1]; OUT = sys.argv[2]
def n(s): return re.sub(r'\s+', ' ', str(s or '').strip().upper())
data = json.load(open(OUT + '/sections_1215.json'))
divcircle = {d: {n(r[2]): n(r[1]) for r in rows} for d, rows in data.items()}
secs = {d: {(n(r[2]), n(r[3]), n(r[4])): n(r[1]) for r in rows} for d, rows in data.items()}
# SBPDCL December list uses other spellings; Nov list uses dashboard spellings in the same order.
SB_DEC_NAMES = {'DAKBANGLOW': 'DAKBUNGLOW', 'PATALIPUTRA': 'PATLIPUTRA', 'PATNA CITY': 'PATNACITY', 'KANKARBAGH': 'KANKARBAGH(1)',
                'RAM KRISHNA NAGAR': 'KANKARBAGH(2)', 'RAJENDRA NAGAR': 'RAJENDRANAGAR', 'MASAURI': 'MASAURHI', 'PATNA (RURAL)': 'PATNA',
                'BIHARSHARIF U': 'BIHARSARIF(U)', 'BIHARSHARIFF(RURAL)': 'BIHARSARIF', 'BHABHUA': 'BHABUA'}
rows = []
def div_file(f, month, fname, names={}):
    for r in openpyxl.load_workbook(A + f, data_only=True).active.iter_rows(min_row=2, values_only=True):
        if not r[0] or r[1] is None or 'TOTAL' in n(r[0]): continue
        dv = names.get(n(r[0]), n(r[0]))
        assert dv in divcircle['SBPDCL'], dv
        rows.append(['SBPDCL', month, 'Division', divcircle['SBPDCL'][dv], dv, '', '', float(r[1]), fname + ((' (named ' + str(r[0]).strip() + ')') if dv != n(r[0]) else '')])
div_file('b9b186eb-SBPDCL_Division_Target_Nov_26.xlsx', '2026-11', 'SBPDCL_Division_Target_Nov_26.xlsx')
div_file('e2e5ad4e-SBPDCL_Target_Dec_2026.xlsx', '2026-12', 'SBPDCL_Target_Dec_2026.xlsx', SB_DEC_NAMES)
def sec_file(f, sheet, first, cols, month, fname):
    c, dv, sb, sc, t = cols
    for r in openpyxl.load_workbook(A + f, data_only=True)[sheet].iter_rows(min_row=first, values_only=True):
        if r[sc] in (None, '') or r[t] is None: continue
        k = (n(r[dv]), n(r[sb]), n(r[sc]))
        assert k in secs['NBPDCL'], k
        assert secs['NBPDCL'][k] == n(r[c]), k
        rows.append(['NBPDCL', month, 'Section', n(r[c]), k[0], k[1], k[2], float(r[t]), fname])
sec_file('39105b38-NBPDCL_Section_Target_Oct_26.xlsx', 'Sheet2', 3, (1, 2, 3, 4, 10), '2026-10', 'NBPDCL_Section_Target_Oct_26.xlsx')
F = 'cee5218b-NBPDCL_Division__Sub_division__Section_wise_target_Dec_26.xlsx'
sec_file(F, 'Section', 2, (1, 2, 3, 4, 7), '2026-11', 'NBPDCL_Division__Sub_division__Section_wise_target_Dec_26.xlsx')
sec_file(F, 'Section', 2, (1, 2, 3, 4, 8), '2026-12', 'NBPDCL_Division__Sub_division__Section_wise_target_Dec_26.xlsx')
head = ['DISCOM', 'Month (YYYY-MM)', 'Level', 'Circle', 'Division', 'Sub Division', 'Section', 'Target (Rs Lakh)', 'From file']
json.dump([head] + rows, open(OUT + '/monthly_targets.json', 'w'))
from collections import defaultdict
s = defaultdict(lambda: [0, 0.0])
for r in rows: s[(r[0], r[1], r[2])][0] += 1; s[(r[0], r[1], r[2])][1] += r[7]
for k, v in sorted(s.items()): print(k, v[0], 'rows', round(v[1], 2), 'lakh')
