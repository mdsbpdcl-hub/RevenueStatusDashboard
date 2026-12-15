// Opens the dashboard page, checks the Targets view at each level (downloads its CSV) and takes screenshots.
const { chromium } = require('playwright'); const fs = require('fs');
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts/.test(m.text())) errs.push(m.text()); });
  await p.goto('http://localhost:8090/'); await p.waitForSelector('.tab[data-t="tgt"]');
  await p.click('.tab[data-t="tgt"]'); await p.waitForSelector('#tgLv');
  for (const l of ['c', 'd', 's', 'x']) {
    await p.click(`#tgLv button[data-l="${l}"]`);
    const dl = p.waitForEvent('download'); await p.click('#tgCsv'); const d = await dl; await d.saveAs(OUT + '/' + d.suggestedFilename());
  }
  await p.click('#tgLv button[data-l="d"]'); await p.waitForTimeout(300);
  console.log('summary:', (await p.innerText('.tgsum')).replace(/\s+/g, ' '));
  console.log('how:', (await p.innerText('.how')).replace(/\s+/g, ' '));
  await p.screenshot({ path: OUT + '/1_targets_divisions_1440.png', fullPage: false });
  // filter to one division, sections view
  await p.selectOption('#fCircle', 'PESU(W)'); await p.waitForTimeout(200);
  await p.selectOption('#fDiv', 'NEW CAPITAL'); await p.waitForTimeout(200);
  await p.click('#tgLv button[data-l="x"]'); await p.waitForTimeout(300);
  await p.screenshot({ path: OUT + '/2_targets_sections_newcapital.png', fullPage: false });
  await p.click('#fReset'); await p.click('.tab[data-t="overview"]'); await p.waitForTimeout(1200);
  console.log('overview target line:', (await p.innerText('.prog')).replace(/\s+/g, ' '));
  await p.screenshot({ path: OUT + '/3_overview.png', fullPage: false });
  await p.click('.tab[data-t="div"]'); await p.waitForTimeout(1200);
  await p.screenshot({ path: OUT + '/4_division_tiles.png', fullPage: false });
  await p.click('.tile >> nth=0'); await p.waitForTimeout(900);
  console.log('panel:', (await p.innerText('.pgrid')).replace(/\s+/g, ' '));
  await p.screenshot({ path: OUT + '/5_panel.png' });
  await p.keyboard.press('Escape');
  await p.click('.tab[data-t="sec"]'); await p.waitForTimeout(500);
  console.log('sections table head:', (await p.innerText('.tbl thead')).replace(/\s+/g, ' | '));
  for (const w of [390, 820, 1440]) {
    await p.setViewportSize({ width: w, height: 900 });
    await p.click('.tab[data-t="tgt"]'); await p.waitForTimeout(400);
    const sw = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    console.log('width', w, 'page scroll width', sw[0], sw[0] > sw[1] ? 'SIDEWAYS SCROLL' : 'ok');
    await p.screenshot({ path: OUT + `/6_targets_${w}.png`, fullPage: w === 390 });
  }
  const txt = (await p.evaluate(() => document.body.innerText)).toLowerCase();
  console.log('forbidden words:', ['google', 'sheet', ' tab ', 'cell', 'column'].filter(x => txt.includes(x)));
  console.log('page errors:', errs.length ? errs : 'none');
  await b.close();
})().catch(e => { console.error('E2E FAILED', e); process.exit(1); });
