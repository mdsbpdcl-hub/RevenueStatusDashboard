// Header PDF menu and full-screen circle view test. PDF libraries are served from local copies (same versions as the page asks for).
// Usage: node pres_e2e.js <out dir> <node_modules dir>   (dash_server.js must be running on port 8090)
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const OUT = process.argv[2], NM = process.argv[3]; fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  await ctx.route('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js', r => r.fulfill({ path: path.join(NM, 'jspdf/dist/jspdf.umd.min.js'), contentType: 'text/javascript' }));
  await ctx.route('https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js', r => r.fulfill({ path: path.join(NM, 'jspdf-autotable/dist/jspdf.plugin.autotable.min.js'), contentType: 'text/javascript' }));
  const p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/ERR_TUNNEL|fonts/.test(m.text())) errs.push(m.text()); });
  await p.goto('http://localhost:8090/'); await p.waitForSelector('.tab[data-t="tb"]');
  await p.screenshot({ path: OUT + '/header_1440.png', clip: { x: 0, y: 0, width: 1440, height: 160 } });
  // every PDF from the header menu
  const save = async (label, click) => { const dl = p.waitForEvent('download', { timeout: 90000 }); await click(); const d = await dl;
    const f = OUT + '/' + label + '__' + d.suggestedFilename(); await d.saveAs(f); console.log('pdf', label, d.suggestedFilename()); };
  const kinds = await (async () => { await p.click('#hdrPdf'); await p.waitForSelector('#hdrPdfM.on');
    const k = await p.$$eval('#hdrPdfM button', bs => bs.map(x => x.getAttribute('data-k'))); await p.click('#hdrPdf'); return k; })();
  console.log('menu items (Bihar):', kinds.join(','));
  for (const k of kinds) await save('bihar_' + k, async () => { await p.click('#hdrPdf'); await p.waitForSelector('#hdrPdfM.on'); await p.click(`#hdrPdfM button[data-k="${k}"]`); });
  // with one circle chosen
  await p.selectOption('#fCircle', 'PURNEA'); await p.waitForTimeout(200);
  await p.click('#hdrPdf'); console.log('menu items (PURNEA):', (await p.$$eval('#hdrPdfM button', bs => bs.map(x => x.getAttribute('data-k')))).join(',')); await p.click('#hdrPdf');
  await save('purnea_cr', async () => { await p.click('#hdrPdf'); await p.click('#hdrPdfM button[data-k="cr"]'); });
  await p.click('#fReset'); await p.waitForTimeout(200);
  // full-screen view
  await p.click('#presBtn'); await p.waitForSelector('#pres:not([hidden]) .prow');
  const ov = await p.evaluate(() => ({ cnt: document.getElementById('pCnt').innerText, title: document.getElementById('pTitle').innerText, rows: document.querySelectorAll('.prow').length, opts: document.querySelectorAll('#pSel option').length }));
  console.log('overview', JSON.stringify(ov)); await p.screenshot({ path: OUT + '/pres_overview_1440.png', fullPage: false });
  await p.click('#pNext'); await p.waitForTimeout(250);
  const c1 = await p.evaluate(() => ({ cnt: document.getElementById('pCnt').innerText, title: document.getElementById('pTitle').innerText,
    tiles: [...document.querySelectorAll('.ptiles .stat')].map(s => s.innerText.replace(/\s+/g, ' ')), divs: document.querySelectorAll('.fsgrid .tbl tbody tr').length,
    subs: document.querySelectorAll('.pmain > .card .tbl tbody tr').length, secTop: document.querySelectorAll('.tbcard .tbr').length }));
  console.log('circle 1', JSON.stringify(c1)); await p.screenshot({ path: OUT + '/pres_circle1_1440.png', fullPage: false });
  await p.evaluate(() => document.getElementById('pres').scrollTo(0, 99999)); await p.screenshot({ path: OUT + '/pres_circle1_bottom_1440.png' });
  await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150); console.log('after → :', await p.innerText('#pCnt'), '|', await p.innerText('#pTitle'));
  await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(150); console.log('after ← ←:', await p.innerText('#pCnt'), '|', await p.innerText('#pTitle'));
  await p.keyboard.press('End'); await p.waitForTimeout(150); console.log('End:', await p.innerText('#pCnt'), '|', await p.innerText('#pTitle'));
  await p.selectOption('#pSel', { label: 'PATNA' }).catch(async () => { const v = await p.$$eval('#pSel option', o => o[5].value); await p.selectOption('#pSel', v); });
  await p.waitForTimeout(150); console.log('jump:', await p.innerText('#pCnt'), '|', await p.innerText('#pTitle'));
  await save('fullscreen_circle', async () => p.click('#pPdf'));
  // every circle draws without errors
  const n = await p.$$eval('#pSel option', o => o.length);
  for (let i = 0; i < n; i++) { await p.selectOption('#pSel', String(i)); }
  // the ranking row opens a circle
  await p.selectOption('#pSel', '0'); await p.$eval('.prow', e => e.click()); console.log('row click opens:', await p.innerText('#pTitle'));
  // scope switch while open (NBPDCL)
  await p.keyboard.press('Escape'); await p.waitForTimeout(150); console.log('closed:', await p.$eval('#pres', e => e.hidden));
  const nbBtn = await p.$('#fDiscom button:has-text("NBPDCL")'); if (nbBtn) { await nbBtn.click(); await p.click('#presBtn'); await p.waitForTimeout(200);
    console.log('NBPDCL circles in list:', (await p.$$eval('#pSel option', o => o.length)) - 1, '|', await p.innerText('#pTitle')); }
  await p.evaluate(() => document.fullscreenElement && document.exitFullscreen()); await p.waitForTimeout(300);
  for (const w of [390, 820, 1920]) { await p.setViewportSize({ width: w, height: w > 1000 ? 1080 : 900 }); await p.selectOption('#pSel', '1'); await p.waitForTimeout(250);
    const sw = await p.evaluate(() => { const e = document.getElementById('pres'); return [e.scrollWidth, e.clientWidth, document.documentElement.scrollWidth, innerWidth]; });
    console.log('width', w, sw[0] > sw[1] + 1 || sw[2] > sw[3] ? 'SIDEWAYS SCROLL ' + sw : 'ok'); await p.screenshot({ path: OUT + `/pres_circle_${w}.png` }); }
  await p.click('#pClose'); await p.setViewportSize({ width: 390, height: 900 }); await p.waitForTimeout(200);
  await p.screenshot({ path: OUT + '/header_390.png', clip: { x: 0, y: 0, width: 390, height: 200 } });
  const sw = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); console.log('page at 390', sw[0] > sw[1] ? 'SIDEWAYS SCROLL' : 'ok');
  const txt = (await p.evaluate(() => document.body.innerText)).toLowerCase();
  console.log('forbidden words:', ['google', 'sheet', ' tab ', 'cell', 'column'].filter(x => txt.includes(x)));
  console.log('page errors:', errs.length ? errs : 'none');
  await b.close();
})().catch(e => { console.error('E2E FAILED', e); process.exit(1); });
