// Runs the JS engine on the sample files with the desktop config; writes report + payload.
const fs = require('fs'), path = require('path');
const E = require('../js/engine.js');
function csv(p) { // simple CSV (config files have no quoted commas)
  return fs.readFileSync(p, 'utf8').replace(/^﻿/, '').split(/\r?\n/).slice(1).filter(l => l.trim()).map(l => l.split(','));
}
function iniSettings(p) {
  const out = {}; fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach(l => { const m = /^\s*([A-Za-z_]+)\s*=\s*(.*)$/.exec(l); if (m && !/^\s*[;#]/.test(l)) out[m[1].toLowerCase()] = m[2].trim(); }); return out;
}
module.exports = async function run(cfgDir, inDir, outDir, opts = {}) {
  const S = E.makeSettings({ mappingIni: fs.readFileSync(path.join(cfgDir, 'column_mapping.ini'), 'utf8'),
    settings: iniSettings(path.join(cfgDir, 'settings.ini')), master: csv(path.join(cfgDir, 'master_hierarchy.csv')),
    targets: opts.targets || csv(path.join(cfgDir, 'collection_targets.csv')), aliases: csv(path.join(cfgDir, 'name_aliases.csv')), source: 'test' });
  const files = (opts.files || fs.readdirSync(inDir).filter(f => /\.(xlsx|csv)$/i.test(f)).sort().map(f => path.join(inDir, f)))
    .map(p => ({ name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(p)) }));
  const sorted = await E.sortFiles(files, S);
  if (opts.verbose) sorted.rows.forEach(r => console.log('[file]', r.name, r.discom, r.kindTitle, r.note));
  if (sorted.errors.length && !opts.ignoreSortErrors) return { sorted };
  const res = await E.runJob(sorted.selection, opts.date || '2026-10-21', S, { today: opts.today || '2026-11-12' });
  if (res.workbook) {
    const bytes = await res.workbook.toBytes();
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, res.reportName), bytes);
    if (res.payload) fs.writeFileSync(path.join(outDir, 'payload_js.json'), JSON.stringify(res.payload));
  }
  return { sorted, res, S };
};
if (require.main === module) {
  module.exports(process.argv[2], process.argv[3], process.argv[4], { verbose: true }).then(r => {
    if (!r.res) { console.log('SORT ERRORS', r.sorted.errors); return; }
    console.log(r.res.reportName, 'fail', r.res.failCount, 'warn', r.res.warnCount);
    r.res.summaryLines.forEach(l => console.log(l));
  }).catch(e => { console.error(e); process.exit(1); });
}
