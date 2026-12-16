// Sections with no target: the "Without target" filter, setting one (per consumer) and one with no active consumers (fixed amount).
// dash_server.js must be running with a section-wise target list (test password 'test-pass').
const { chromium } = require('playwright'); const fs = require('fs'); const OUT = process.argv[2];
const num = t => Number(String(t).replace(/[^0-9.\-]/g, '')) || 0;
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1440, height: 900 } }), errs = [];
  p.on('pageerror', e => errs.push(String(e)));
  await p.goto('http://localhost:8090/'); await p.waitForSelector('.tab[data-t="tgt"]');
  await p.evaluate(() => { window.__rcd.S.discom = 'SBPDCL'; window.__rcd.render(); });
  await p.click('.tab[data-t="tgt"]'); await p.waitForSelector('#tgLv');
  const lvl = async l => { await p.click(`#tgLv button[data-l="${l}"]`); await p.waitForTimeout(150); };
  const rows = () => p.$$eval('.tbl tbody tr', trs => trs.map(tr => [...tr.children].map(td => td.innerText.trim())));
  const divT = async dv => { await lvl('d'); await p.fill('#tgQ', dv); await p.waitForTimeout(200); const r = (await rows()).find(x => x[0] === dv); await p.fill('#tgQ', ''); return r ? num(r[3]) : null; };
  const before = await divT('NEW CAPITAL');
  await lvl('x'); console.log('filter button:', await p.textContent('#tgNo'));
  await p.click('#tgNo'); await p.waitForTimeout(200);
  const list = await rows(); console.log('sections without target listed:', list.length, list.map(r => r[0]).join(', '));
  await p.screenshot({ path: OUT + '/without_target.png' });
  async function setT(name, t) {
    const idx = (await rows()).findIndex(r => r[0] === name);
    await p.click(`[data-edit="${idx}"]`); await p.waitForSelector('.tedit'); await p.fill('#teT', String(t));
    const note = await p.textContent('#tePc'); await p.fill('#teP', 'test-pass'); await p.click('#teGo');
    await p.waitForSelector('.tedit', { state: 'detached', timeout: 20000 }); await p.waitForTimeout(1200); return note;
  }
  console.log('RAJ BHAVAN note:', await setT('RAJ BHAVAN', 5));
  await lvl('x'); if (!(await p.$('#tgNo[aria-pressed="true"]'))) { await p.click('#tgNo'); await p.waitForTimeout(200); }
  console.log('ASHIANA note:', await setT('ASHIANA', 1));
  await lvl('x'); if (!(await p.$('#tgNo[aria-pressed="true"]'))) { await p.click('#tgNo'); await p.waitForTimeout(200); }
  console.log('still without target:', (await rows()).length);
  const after = await divT('NEW CAPITAL');
  console.log('New Capital target', before, '->', after, '(expected +6)');
  const mt = await (await p.request.get('http://localhost:8090/_targets')).json();
  mt.mt.filter(r => r[6] === 'RAJ BHAVAN' || (r[6] === 'ASHIANA' && r[4] === 'NEW CAPITAL')).forEach(r => console.log('row:', r.slice(4, 10).join(' | ')));
  console.log('log:', mt.log.slice(-2).map(r => r.join(' | ').slice(0, 160)));
  console.log('page errors:', errs.length ? errs : 'none'); await b.close();
})();
