// Test server for the dashboard page: the real Code.gs on an in-memory store, seeded with one day's figures and targets.
// Usage: node dash_server.js <sections_json> <monthly_targets_json>
const http = require('http'), fs = require('fs'), path = require('path'), makeEnv = require('./gas_mock.js');
const offSrc = process.env.OFF_MASTER && process.env.OFF_HR ? { '1SEZbKHGZhO8Yc5A-6wvomph_fbmuagYvLcQhSwDhjXU': JSON.parse(fs.readFileSync(process.env.OFF_MASTER, 'utf8')), '1exxTr0e4LErCmuRSrRD0_1J25zVHPoK1shOcoPPJCSk': JSON.parse(fs.readFileSync(process.env.OFF_HR, 'utf8')) } : {};
const env = makeEnv(offSrc), ss = env._ss;
const secs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), mt = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const num = v => (v !== '' && v != null && !isNaN(v) ? Number(v) : v);
const H = ['Period', 'Circle', 'Division', 'Sub Division', 'Section', 'Active Consumers', 'Smart Consumers', 'Non-Smart Consumers', 'Smart Billed', 'Non-Smart Billed', 'Total Billed', 'Billed Units', 'Current Assessment', 'Paying Consumers', 'Receipts', 'Collection', 'Channel Collection', 'Counter Collection', 'Channel Receipts'];
function put(name, rows) { const sh = ss.insertSheet(name); sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows); }
Object.keys(secs).forEach(d => {
  const rows = secs[d].map(r => r.map((v, i) => (i < 5 ? v : num(v))));
  put(d + '_Sections', [H].concat(rows));
  put(d + '_Channels', [['Period', 'Circle', 'Division', 'Payment Source', 'Receipts', 'Unique Payers', 'Amount']]);
  put(d + '_Targets', [['Month', 'Circle', 'Division', 'Target']]);
  const periods = [...new Set(rows.map(r => r[0]))].sort();   // one summary row per report date
  put(d + '_Summary', [['Period', 'Updated At', 'Sections', 'Active Consumers', 'Smart Consumers', 'Total Billed', 'Current Assessment', 'Collection', 'Paying Consumers', 'Receipts', 'Channel Collection', 'Counter Collection', 'Files', 'App Version', 'Not In Files']].concat(
    periods.map(pd => { const rr = rows.filter(r => r[0] === pd), s = (i) => rr.reduce((a, r) => a + (Number(r[i]) || 0), 0);
      return [pd, pd + ' 11:45:19', rr.length, s(5), s(6), s(10), s(12), s(15), s(13), s(14), s(16), s(17), 'test', '1.5', '']; })));
});
if (mt.length > 1) put('Monthly_Targets', mt);
env.adminSetPassword('ALL', process.env.TEST_PW || 'test-pass');   // test password only
if (process.env.OFF_MASTER) console.log(env.refreshOfficers().message);
const page = fs.readFileSync(path.join(__dirname, '../apps_script/Dashboard.html'), 'utf8').replace('<head>', `<head><script>
window.google={script:{run:(function(){function R(ok,bad){this.ok=ok;this.bad=bad;}
R.prototype.withSuccessHandler=function(f){return new R(f,this.bad);};R.prototype.withFailureHandler=function(f){return new R(this.ok,f);};
R.prototype.saveSectionTarget=function(){var me=this;fetch('/api',{method:'POST',body:JSON.stringify({fn:'saveSectionTarget',args:[].slice.call(arguments)})}).then(function(r){return r.json();}).then(function(x){me.ok&&me.ok(x);});};
R.prototype.getDashboard=function(){var me=this;fetch('/api',{method:'POST',body:JSON.stringify({fn:'getDashboard',args:[].slice.call(arguments)})}).then(function(r){return r.json();}).then(function(x){me.ok&&me.ok(x);}).catch(function(e){me.bad&&me.bad(e);});};
return new R();})()}};</script>`);
http.createServer((req, res) => {
  if (req.url === '/_addday' && req.method === 'POST') {   // test only: copy the day to a new date, one section's consumers scaled
    let b = ''; req.on('data', c => b += c); req.on('end', () => { const q = JSON.parse(b);
      Object.keys(secs).forEach(d => { const sh = ss.getSheetByName(d + '_Sections'), sm = ss.getSheetByName(d + '_Summary');
        const day = sh.data.slice(1).filter(r => r[0] === sh.data[1][0]).map(r => { const n = r.slice(); n[0] = q.period;
          if (q.d === d && r[2] === q.div && r[3] === q.sub && r[4] === q.sec) n[5] = Math.round(r[5] * q.factor); return n; });
        day.forEach(r => sh.data.push(r)); const s0 = sm.data[1].slice(); s0[0] = q.period; s0[1] = q.period + ' 11:45:19'; sm.data.push(s0); });
      env._props.DATA_VERSION = String(Date.now()); res.writeHead(200); res.end('{"ok":true}'); }); return;
  }
  if (req.url === '/_targets') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ mt: ss.getSheetByName('Monthly_Targets').data, log: (ss.getSheetByName('Upload_Log') ? ss.getSheetByName('Upload_Log').data : []) })); }
  if (req.url === '/api' && req.method === 'POST') {
    let b = ''; req.on('data', c => b += c); req.on('end', () => {
      const q = JSON.parse(b); let out;
      try { out = env[q.fn].apply(null, q.args); } catch (e) { res.writeHead(500); return res.end(String(e.stack)); }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
    }); return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(page);
}).listen(Number(process.env.PORT || 8090), () => console.log('dashboard test server ready'));
