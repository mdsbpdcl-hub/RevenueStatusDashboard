// Section target change test (dash_server.js must be running; its test password is 'test-pass').
// Changes one SBPDCL section (division target shared by consumers) and one NBPDCL section (section target as given),
// and checks the sub division, division and circle targets move by the same amount and nothing else moves.
const { chromium } = require('playwright'); const fs = require('fs');
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const num = t => Number(String(t).replace(/[^0-9.\-]/g, '')) || 0;
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1440, height: 900 } }), errs = [];
  p.on('pageerror', e => errs.push(String(e)));
  await p.goto('http://localhost:8090/'); await p.waitForSelector('.tab[data-t="tgt"]');
  await p.click('.tab[data-t="tgt"]'); await p.waitForSelector('#tgLv');
  const lvl = async l => { await p.click(`#tgLv button[data-l="${l}"]`); await p.waitForTimeout(150); };
  const find = async q => { await p.fill('#tgQ', q); await p.waitForTimeout(250); };
  const rows = () => p.$$eval('.tbl tbody tr', trs => trs.map(tr => [...tr.children].map(td => td.innerText.trim())));
  const targetOf = async (l, q, place) => { await lvl(l); await find(q); const r = (await rows()).filter(x => x[0].replace(/\s*changed$/, '') === q && (!place || x[1].indexOf(place) >= 0));
    return r.length ? num(r[0][3]) : null; };
  async function change(sec, place, newT, pw) {
    await lvl('x'); await find(sec);
    const idx = (await rows()).findIndex(x => x[0].replace(/\s*changed$/, '') === sec && x[1].indexOf(place) >= 0);
    await p.click(`[data-edit="${idx}"]`); await p.waitForSelector('.tedit');
    await p.fill('#teT', String(newT)); await p.fill('#teP', pw); await p.click('#teGo');
    if (pw !== 'test-pass') { await p.waitForFunction(() => document.getElementById('teMsg').textContent.length > 0); const m = await p.textContent('#teMsg');
      const pwLeft = await p.inputValue('#teP'); await p.click('#teNo'); return { msg: m, pwLeft }; }
    await p.waitForSelector('.tedit', { state: 'detached', timeout: 20000 }); await p.waitForTimeout(1200); return { msg: 'saved' };
  }
  const res = {};
  for (const c of [{ d: 'SB', sec: 'BOARD COLONY', sub: 'BOARD COLONY', div: 'NEW CAPITAL', circle: 'PESU(W)', add: 100 },
                   { d: 'NB', sec: 'DANDARI', sub: 'BALIA', div: 'BEGUSARAI', circle: 'BEGUSARAI', add: -5 }]) {
    const before = { x: await targetOf('x', c.sec, c.sub), s: await targetOf('s', c.sub, c.div), d: await targetOf('d', c.div), c: await targetOf('c', c.circle) };
    // a sibling section in the same division, to show it does not move
    await lvl('x'); await find(''); await p.fill('#tgQ', c.div); await p.waitForTimeout(250);
    const sib = (await rows()).find(x => x[0] !== c.sec); const sibBefore = sib ? num(sib[3]) : null;
    if (c.d === 'SB') {
      await p.click('.tab[data-t="tgt"]'); await lvl('x'); await find(c.sec);
      const idx = (await rows()).findIndex(x => x[0] === c.sec);
      await p.click(`[data-edit="${idx}"]`); await p.waitForSelector('.tedit'); await p.fill('#teT', String(before.x + c.add)); await p.waitForTimeout(100);
      await p.screenshot({ path: OUT + '/edit_dialog.png' }); await p.click('#teNo');
      res.blank = await (async () => { await p.click(`[data-edit="${idx}"]`); await p.fill('#teT', ''); await p.fill('#teP', 'x'); await p.click('#teGo'); const m = await p.textContent('#teMsg'); await p.click('#teNo'); return m; })();
      res.wrong = await change(c.sec, c.sub, before.x + c.add, 'not-the-password');
    }
    const r = await change(c.sec, c.sub, +(before.x + c.add).toFixed(2), 'test-pass');
    const after = { x: await targetOf('x', c.sec, c.sub), s: await targetOf('s', c.sub, c.div), d: await targetOf('d', c.div), c: await targetOf('c', c.circle) };
    await lvl('x'); await p.fill('#tgQ', c.div); await p.waitForTimeout(250);
    const sibAfter = sib ? num((await rows()).find(x => x[0] === sib[0])[3]) : null;
    const tagged = (await rows()).some(x => x[0].startsWith(c.sec) && /changed/.test(x[0]));
    res[c.d] = { before, after, delta: Object.fromEntries(Object.keys(before).map(k => [k, +(after[k] - before[k]).toFixed(2)])), sibling: sib && sib[0], sibBefore, sibAfter, tagged, saved: r.msg };
  }
  await lvl('x'); await p.fill('#tgQ', 'BOARD COLONY'); await p.waitForTimeout(250); await p.screenshot({ path: OUT + '/after_edit.png' });
  // next report day: Board Colony's active consumers up 10%; its target must follow, the division share of the others must not move
  const cons = async () => { await lvl('x'); await find('BOARD COLONY'); const r = (await rows()).find(x => x[0].startsWith('BOARD COLONY') && x[1].indexOf('BOARD COLONY') >= 0); return [num(r[2]), num(r[3])]; };
  const [c1, t1] = await cons(); const sibDiv1 = await targetOf('d', 'NEW CAPITAL');
  await p.request.post('http://localhost:8090/_addday', { data: { period: '2026-12-16', d: 'SBPDCL', div: 'NEW CAPITAL', sub: 'BOARD COLONY', sec: 'BOARD COLONY', factor: 1.10 } });
  await p.reload(); await p.waitForSelector('.tab[data-t="tgt"]'); await p.click('.tab[data-t="tgt"]'); await p.waitForSelector('#tgLv');
  const asOn = await p.$eval('#fPeriod', e => e.value); const [c2, t2] = await cons(); const div2 = await targetOf('d', 'NEW CAPITAL');
  res.nextDay = { asOn, consumers: [c1, c2], target: [t1, t2], expected: +(t1 * c2 / c1).toFixed(2), divisionTarget: [sibDiv1, div2] };
  const how = await p.$eval('.how', e => e.innerText.replace(/\s+/g, ' '));
  const store = await (await p.request.get('http://localhost:8090/_targets')).json();
  const edited = store.mt.filter(r => /^Edited on the dashboard/.test(String(r[8])));
  const log = store.log.filter(r => /TARGET EDITED|WRONG PASSWORD/.test(String(r[1]))).map(r => r[1] + ' | ' + r[2] + ' | ' + r[7]);
  const leak = JSON.stringify(store).includes('test-pass') || (await p.content()).includes('test-pass');
  console.log(JSON.stringify(res, null, 1));
  console.log('how line:', how);
  console.log('edited rows:', JSON.stringify(edited));
  console.log('log:', JSON.stringify(log, null, 1));
  console.log('password stored anywhere:', leak);
  console.log('page errors:', errs.length ? errs : 'none');
  await b.close();
})().catch(e => { console.error('EDIT TEST FAILED', e); process.exit(1); });
