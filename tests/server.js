// Test servers: the page on :8080 and an Apps Script stand-in on :8081 (302 redirect on POST, like the real one).
const http = require('http'), fs = require('fs'), path = require('path'), makeEnv = require('./gas_mock.js');
const ROOT = path.join(__dirname, '..');
const env = makeEnv();
const pw = process.env.TEST_PW || 'testpass1';
env.adminSetPassword('ALL', pw);
// seed the settings tabs from the desktop config
const cfgDir = process.env.CFG_DIR;
env.ensureConfigTabs_(env._ss);
if (cfgDir) {
  const csv = f => fs.readFileSync(path.join(cfgDir, f), 'utf8').split(/\r?\n/).slice(1).filter(l => l.trim()).map(l => l.split(','));
  const m = csv('master_hierarchy.csv').map(r => r.concat(['']));
  env._ss.getSheetByName('Config_Master').getRange(2, 1, m.length, 6).setValues(m);
  if (process.env.TARGETS) { const t = JSON.parse(process.env.TARGETS); env._ss.getSheetByName('Config_Targets').getRange(2, 1, t.length, 5).setValues(t); }
}
if (process.env.VIEW_CODE) env.adminSetViewCode('ALL', process.env.VIEW_CODE, true);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.ini': 'text/plain', '.svg': 'image/svg+xml' };
http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  if (p === '/config/app-config.json') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ webAppUrl: 'http://localhost:8081/exec' })); }
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(8080);
const answers = {}; let n = 0; global.calls = [];
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const cors = { 'Access-Control-Allow-Origin': '*' };
  if (req.method === 'POST' && u.pathname === '/exec') {
    let body = ''; req.on('data', c => body += c); req.on('end', () => {
      if (req.headers['content-type'] && !/^text\/plain/.test(req.headers['content-type'])) { res.writeHead(400); return res.end('not a simple request'); }
      const out = env.doPost({ postData: { contents: body } });
      const id = 'r' + (++n); answers[id] = out.text;
      fs.appendFileSync(path.join(__dirname, 'server_calls.log'), JSON.stringify({ t: 'POST', ok: JSON.parse(out.text).ok, code: JSON.parse(out.text).code, bytes: body.length, hasPwField: /"password"/.test(body) }) + '\n');
      res.writeHead(302, Object.assign({ Location: 'http://localhost:8081/echo?id=' + id }, cors)); res.end();
    });
    return;
  }
  if (req.method === 'GET' && u.pathname === '/echo') { res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); return res.end(answers[u.searchParams.get('id')] || '{}'); }
  if (req.method === 'GET' && u.pathname === '/exec') {
    const out = env.doGet({ parameter: Object.fromEntries(u.searchParams) });
    if (out.text !== undefined) { res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); return res.end(out.text); }
    res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html><body>Dashboard stand-in</body></html>');
  }
  if (req.method === 'GET' && u.pathname === '/state') {
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors));
    return res.end(JSON.stringify({ sheets: env._sheets.map(s => [s.name, s.getLastRow()]), log: (env._ss.getSheetByName('Upload_Log') || { data: [] }).data, props: Object.keys(env._props) }));
  }
  res.writeHead(404, cors); res.end();
}).listen(8081, () => console.log('servers ready'));
