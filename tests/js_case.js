const fs = require('fs'), path = require('path'), run = require('./node_run.js');
const [cfg, dir, out] = process.argv.slice(2);
const files = fs.readdirSync(dir).sort().map(f => path.join(dir, f));
run(cfg, dir, out, { files, ignoreSortErrors: true }).then(r => {
  const res = r.res || {};
  fs.writeFileSync(path.join(out, 'js.json'), JSON.stringify({ rows: r.sorted.rows.map(x => [x.name, x.discom, x.kindTitle, x.note, x.ok]), errors: r.sorted.errors,
    fail: res.failCount, warn: res.warnCount, report: res.reportName || null, error: res.error || null }, null, 1));
}).catch(e => { console.error(e); process.exit(1); });
