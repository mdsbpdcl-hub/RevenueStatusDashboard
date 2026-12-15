// Top & Bottom view and PDF export test. The two PDF libraries are served from local copies (same versions as the page asks for).
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const OUT = process.argv[2], NM = process.argv[3]; fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
  await ctx.route('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js', r => r.fulfill({ path: path.join(NM, 'jspdf/dist/jspdf.umd.min.js'), contentType: 'text/javascript' }));
  await ctx.route('https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js', r => r.fulfill({ path: path.join(NM, 'jspdf-autotable/dist/jspdf.plugin.autotable.min.js'), contentType: 'text/javascript' }));
  const p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts/.test(m.text())) errs.push(m.text()); });
  await p.goto('http://localhost:8090/'); await p.waitForSelector('.tab[data-t="tb"]');
  await p.click('.tab[data-t="tb"]'); await p.waitForSelector('.tbcard');
  const grab = async () => p.$$eval('.tbcard', cs => cs.map(c => ({ h: c.querySelector('h3').innerText.split('\n')[0],
    top: [...c.querySelectorAll('.tbcols > div:first-child .tbr')].map(r => r.querySelector('.nm b').innerText + '|' + r.querySelector('.nm small').innerText + '|' + r.querySelector('.v').innerText),
    bot: [...c.querySelectorAll('.tbcols > div:last-child .tbr')].map(r => r.querySelector('.nm b').innerText + '|' + r.querySelector('.nm small').innerText + '|' + r.querySelector('.v').innerText) })));
  const res = { e: await grab() };
  await p.screenshot({ path: OUT + '/tb_1440.png' });
  await p.click('#tbM button[data-v="t"]'); await p.waitForTimeout(300); res.t = await grab();
  // groups: first circle card (by circle, top/bottom 3)
  res.groupsShown = await p.$$eval('.grp', g => g.length);
  res.firstGroup = await p.$eval('.grp', g => g.innerText.replace(/\s+/g, ' ').slice(0, 400));
  await p.click('#tbM button[data-v="e"]'); await p.waitForTimeout(300);
  await p.evaluate(() => document.querySelector('.sec').scrollIntoView()); await p.screenshot({ path: OUT + '/tb_groups_1440.png' });
  fs.writeFileSync(OUT + '/tb_page.json', JSON.stringify(res, null, 1));
  for (const k of ['c', 'd', 's', 'x', 'tb']) {
    await p.click('#tbPdf'); await p.waitForSelector('#tbPdfM.on');
    const dl = p.waitForEvent('download', { timeout: 60000 }); await p.click(`#tbPdfM button[data-k="${k}"]`);
    const d = await dl; await d.saveAs(OUT + '/' + d.suggestedFilename()); console.log('pdf', k, d.suggestedFilename());
  }
  // PDF from Targets view (division level) and with a filter (one circle)
  await p.click('.tab[data-t="tgt"]'); await p.click('#tgLv button[data-l="s"]');
  let dl = p.waitForEvent('download'); await p.click('#tgPdf'); let d = await dl; await d.saveAs(OUT + '/targets_view_' + d.suggestedFilename()); console.log('pdf targets view', d.suggestedFilename());
  await p.selectOption('#fCircle', 'PURNEA'); await p.waitForTimeout(200); await p.click('.tab[data-t="tb"]'); await p.waitForTimeout(300);
  await p.click('#tbPdf'); dl = p.waitForEvent('download'); await p.click('#tbPdfM button[data-k="x"]'); d = await dl; await d.saveAs(OUT + '/filtered_' + d.suggestedFilename()); console.log('pdf filtered', d.suggestedFilename());
  for (const w of [390, 820]) { await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(300);
    const sw = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); console.log('width', w, sw[0] > sw[1] ? 'SIDEWAYS SCROLL' : 'ok');
    await p.screenshot({ path: OUT + `/tb_${w}.png`, fullPage: false }); }
  const txt = (await p.evaluate(() => document.body.innerText)).toLowerCase();
  console.log('forbidden words:', ['google', 'sheet', ' tab ', 'cell', 'column'].filter(x => txt.includes(x)));
  console.log('page errors:', errs.length ? errs : 'none');
  await b.close();
})().catch(e => { console.error('E2E FAILED', e); process.exit(1); });
