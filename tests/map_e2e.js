// District map and officer names: checks the Overview map, the district panel, the full-screen view and the officer lines.
// Usage: node map_e2e.js <out dir>   (dash_server.js running on port 8090 with OFF_MASTER and OFF_HR set)
const { chromium } = require('playwright'); const fs = require('fs'); const O = process.argv[2];
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); const errs = [];
  p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/fonts\.g|net::/.test(m.text())) errs.push(m.text()); });
  await p.goto('http://localhost:8090/'); await p.waitForSelector('#ovDist .bmap', { timeout: 20000 });
  const info = await p.evaluate(() => {
    const paths = [...document.querySelectorAll('#ovDist path.mdist')];
    const leg = [...document.querySelectorAll('#ovDist .dlegend span b')].map(x => +x.textContent);
    const T = window.__rcd.T, I = T.I, TG = T.tg(), secKey = T.secKey, distOf = T.distOf, allRows = T.allRows;
    const gs = T.distGroups(allRows());
    const dist = gs.map(g => ({ name: g.name, n: g.rows.length, col: g.a.col, t: g.tx ? g.tx.t : null, ach: g.tx ? g.tx.ach : null }));
    const secs = allRows().map(o => { const x = TG[secKey(o.d, o.r)]; return { d: o.d, c: o.r[I.c], dv: o.r[I.d], s: o.r[I.s], x: o.r[I.x], col: Number(o.r[I.col]) || 0, t: x ? x.t : null, dist: distOf(o) }; });
    return { paths: paths.length, coloured: paths.filter(x => !x.classList.contains('none')).length, legend: leg, unknown: gs.unknown.length, dist, secs,
      offLines: document.querySelectorAll('.offn').length };
  });
  fs.writeFileSync(O + '/map_browser.json', JSON.stringify(info));
  console.log('map districts drawn', info.paths, 'with figures', info.coloured, 'legend total', info.legend.reduce((a, x) => a + x, 0), 'sections without district', info.unknown, 'officer lines on Overview', info.offLines);
  await p.screenshot({ path: O + '/ov_map_1440.png', fullPage: true, clip: await p.evaluate(() => { const r = document.getElementById('ovDist').getBoundingClientRect(); return { x: 0, y: r.top + scrollY, width: innerWidth, height: r.height + 10 }; }) });
  // open a district from the bottom list
  await p.click('#ovDist .drow >> nth=-1'); await p.waitForSelector('#ovDist .dhead');
  const det = await p.evaluate(() => ({ h: document.querySelector('#ovDist .dhead h3').textContent, facts: [...document.querySelectorAll('#ovDist .dfacts .v')].map(x => x.textContent), jee: [...document.querySelectorAll('#ovDist .tbr .offn')].map(x => x.textContent) }));
  console.log('district panel:', det.h, '|', det.facts.join(' | '), '| JEE lines', det.jee.length, det.jee.slice(0, 2).join(' ; '));
  await p.screenshot({ path: O + '/ov_district_1440.png', fullPage: true, clip: await p.evaluate(() => { const r = document.getElementById('ovDist').getBoundingClientRect(); return { x: 0, y: r.top + scrollY, width: innerWidth, height: r.height + 10 }; }) });
  await p.click('#ovDist .dback');
  // click on a map shape
  await p.click('#ovDist path[data-dist="Patna"]', { force: true }); const pt = await p.textContent('#ovDist .dhead h3'); console.log('map click opens:', pt);
  // full screen
  await p.click('#presBtn'); await p.waitForSelector('#fsDist .bmap'); await p.waitForTimeout(300);
  await p.screenshot({ path: O + '/fs_overview_1440.png', fullPage: false });
  const fsOv = await p.evaluate(() => [...document.querySelectorAll('#pMain .prow .offn')].map(x => x.textContent));
  console.log('full-screen overview ESE lines', fsOv.length, fsOv.slice(0, 3).join(' ; '));
  await p.click('#pNext'); await p.waitForTimeout(300);
  const fsC = await p.evaluate(() => ({ title: document.getElementById('pTitle').textContent, ese: (document.querySelector('#pMain .offtag') || {}).textContent, eee: [...document.querySelectorAll('#pMain .fsgrid .tbl .offn')].map(x => x.textContent), jee: [...document.querySelectorAll('#pMain .tbr .offn')].map(x => x.textContent), aee: [...document.querySelectorAll('#pMain > .card .tbl .offn')].map(x => x.textContent) }));
  const rv = await p.evaluate(() => [...document.querySelectorAll('#pMain .offn.rv')].map(x => x.textContent));
  console.log('revenue lines on circle page', rv.length, '|', rv.filter(x => /^AEE/.test(x)).slice(0, 2).join(' ; '), '|', rv.filter(x => /^JEE/.test(x)).slice(0, 2).join(' ; '));
  console.log('circle page', fsC.title, '|', fsC.ese, '| EEE', fsC.eee.length, fsC.eee[0], '| AEE', fsC.aee.length, fsC.aee[0], '| JEE', fsC.jee.length, fsC.jee[0]);
  await p.screenshot({ path: O + '/fs_circle_1440.png', fullPage: false });
  let blank = 0; for (let i = 1; i <= 20; i++) { const c = await p.evaluate(() => ({ t: document.getElementById('pTitle').textContent, e: !!document.querySelector('#pMain .offtag') })); if (!c.e) { blank++; console.log('no ESE on', c.t); } await p.click('#pNext'); await p.waitForTimeout(80); }
  console.log('circles without ESE name:', blank);
  await p.keyboard.press('Escape');
  for (const w of [390, 820]) { await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(250);
    const sx = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); console.log('width', w, 'sideways', sx);
    await p.screenshot({ path: O + '/ov_map_' + w + '.png', fullPage: true, clip: await p.evaluate(() => { const r = document.getElementById('ovDist').getBoundingClientRect(); return { x: 0, y: r.top + scrollY, width: innerWidth, height: Math.min(r.height + 10, 2400) }; }) }); }
  // NBPDCL scope
  await p.setViewportSize({ width: 1440, height: 1000 });
  await p.evaluate(() => { window.__rcd.S.discom = 'NBPDCL'; window.__rcd.render(); }); await p.waitForTimeout(300);
  console.log('NBPDCL districts with figures', await p.evaluate(() => document.querySelectorAll('#ovDist path.mdist:not(.none)').length));
  await p.screenshot({ path: O + '/ov_map_nb.png', fullPage: true, clip: await p.evaluate(() => { const r = document.getElementById('ovDist').getBoundingClientRect(); return { x: 0, y: r.top + scrollY, width: innerWidth, height: r.height + 10 }; }) });
  const txt = await p.evaluate(() => document.body.innerText); console.log('forbidden words:', (txt.match(/\b(Google|sheet|tab|cell|column)s?\b/gi) || []).join(',') || 'none');
  console.log('page errors:', errs.length ? errs : 'none');
  await b.close();
})();
