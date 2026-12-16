// Progress review PDF: made from the header PDF menu for Bihar and for one circle; saves the files for checking.
const { chromium } = require('playwright'); const fs = require('fs'); const O = process.argv[2];
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/fonts\.g|net::/.test(m.text())) errs.push(m.text()); });
  await p.route('**/cdn.jsdelivr.net/npm/jspdf**', r => { const u = r.request().url(), f = /autotable/.test(u) ? 'jspdf-autotable/dist/jspdf.plugin.autotable.min.js' : 'jspdf/dist/jspdf.umd.min.js';
    r.fulfill({ body: fs.readFileSync('/home/claude/w/npm/node_modules/' + f), contentType: 'application/javascript' }); });
  const FD = process.env.FONT_DIR;   // local copy of @expo-google-fonts/tinos (no internet in tests)
  if (FD) await p.route('**/@expo-google-fonts/tinos@0.4.1/**', r => { const f = r.request().url().split('tinos@0.4.1/')[1]; r.fulfill({ body: fs.readFileSync(FD + '/' + f), contentType: 'font/ttf' }); });
  await p.goto('http://localhost:8090/'); await p.waitForSelector('#hdrPdf');
  async function make(name) { await p.click('#hdrPdf'); await p.waitForSelector('#hdrPdfM button[data-k="pr"]');
    const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.click('#hdrPdfM button[data-k="pr"]')]);
    await d.saveAs(O + '/' + name + '.pdf'); console.log('saved', name, d.suggestedFilename()); }
  await make('pr_bihar');
  await p.evaluate(() => { const S = window.__rcd.S; S.circle = 'PURNEA'; window.__rcd.render(); }); await p.waitForTimeout(300); await make('pr_purnea');
  console.log('page errors:', errs.length ? errs : 'none'); await b.close();
})();
