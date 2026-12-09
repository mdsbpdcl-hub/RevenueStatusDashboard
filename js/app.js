/* Revenue Collection Upload - page logic. Uses RevenueEngine (engine.js). */
(function () {
  'use strict';
  var E = window.RevenueEngine;
  var $ = function (id) { return document.getElementById(id); };
  var THEMES = { Sky: ['#2f7df6', '#22c1dc'], Mint: ['#0a9b85', '#4eb068'], Sunrise: ['#f0752f', '#f7a531'], Lavender: ['#7a65c2', '#e27aab'] };
  var KEY = 'revenue-upload-theme';
  var DCOL = { SBPDCL: '#2a78d6', NBPDCL: '#eb6834' };
  var MAX_FILES = 8;

  var app = { cfg: null, S: null, settingsOk: false, files: [], sorted: null, busy: false, code: null, lastRes: null, lastBytes: null };

  /* ---------- theme ---------- */
  function rgba(hex, a) { var n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'; }
  function setTheme(name) {
    var t = THEMES[name] || THEMES.Sunrise, st = document.documentElement.style;
    st.setProperty('--t1', t[0]); st.setProperty('--t2', t[1]);
    st.setProperty('--t1a', rgba(t[0], 0.16)); st.setProperty('--t2a', rgba(t[1], 0.14)); st.setProperty('--t1s', rgba(t[0], 0.09));
    Array.prototype.forEach.call($('dots').children, function (b) { b.setAttribute('aria-pressed', b.dataset.t === name ? 'true' : 'false'); });
    try { localStorage.setItem(KEY, name); } catch (e) { /* page still works */ }
  }
  Object.keys(THEMES).forEach(function (n) {
    var b = document.createElement('button');
    b.className = 'dot'; b.type = 'button'; b.dataset.t = n; b.title = n; b.setAttribute('aria-label', n + ' theme');
    b.style.background = 'linear-gradient(135deg,' + THEMES[n][0] + ',' + THEMES[n][1] + ')';
    b.onclick = function () { setTheme(n); };
    $('dots').appendChild(b);
  });
  var saved = 'Sunrise';
  try { saved = localStorage.getItem(KEY) || 'Sunrise'; } catch (e) { saved = 'Sunrise'; }
  setTheme(THEMES[saved] ? saved : 'Sunrise');

  /* ---------- small helpers ---------- */
  var IN = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
  var IN0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function pct(x) { return x === null || x === undefined ? '-' : (x * 100).toFixed(1) + '%'; }
  function dchip(d) { return d ? '<span class="chip ' + (d === 'NBPDCL' ? 'nb' : 'sb') + '">' + esc(d) + '</span>' : ''; }
  function todayIso() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function niceDate(iso) { var p = iso.split('-'); var m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; return (+p[2]) + ' ' + m[+p[1] - 1] + ' ' + p[0]; }
  function log(msg, kind) {
    var ul = $('log');
    if (ul.firstChild && ul.firstChild.classList && ul.firstChild.classList.contains('empty')) ul.innerHTML = '';
    var li = document.createElement('li'); li.className = kind || ''; li.textContent = msg; ul.appendChild(li); ul.scrollTop = ul.scrollHeight;
  }
  function clearLog() { $('log').innerHTML = ''; }
  function wait() { return new Promise(function (r) { setTimeout(r, 0); }); }
  function setBusy(b) { app.busy = b; refreshButtons(); }
  function refreshButtons() {
    var ready = !!(app.sorted && Object.keys(app.sorted.selection).some(function (d) { return app.sorted.selection[d].monitoring; }));
    $('goRep').disabled = app.busy || !ready || !app.S;
    $('goUp').disabled = app.busy || !ready || !app.settingsOk;
    $('goUp').title = app.settingsOk ? '' : 'The settings could not be read, so the dashboard cannot be updated now';
  }

  /* ---------- settings ---------- */
  async function getText(url) { var r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(url + ' ' + r.status); return r.text(); }
  async function loadSettings() {
    $('cfg').innerHTML = '<span class="chip n"><i></i>Reading the settings</span>';
    try {
      var appCfg = JSON.parse(await getText('config/app-config.json'));
      var ini = await getText('config/column_mapping.ini');
      app.cfg = appCfg;
      $('openDash').href = appCfg.webAppUrl;
      var url = appCfg.webAppUrl + '?api=config' + (app.code ? '&code=' + encodeURIComponent(app.code) : '');
      var remote = null, why = '';
      try {
        var r = await fetch(url, { method: 'GET', redirect: 'follow' });
        remote = JSON.parse(await r.text());
      } catch (e) { why = 'no answer from the dashboard'; }
      if (remote && remote.code === 'NEED_CODE') { askCode(); return; }
      if (remote && remote.ok) {
        app.S = E.makeSettings({ mappingIni: ini, settings: remote.settings, master: remote.master, targets: remote.targets, aliases: remote.aliases,
          source: 'dashboard settings, read ' + remote.readAt });
        app.settingsOk = true;
        var nT = remote.targets.length;
        $('cfg').innerHTML = '<span class="chip g"><i></i>Settings ready</span><span>' + IN0.format(remote.master.length) + ' offices in the master list &middot; ' +
          (nT ? IN0.format(nT) + ' targets' : 'no targets set') + ' &middot; read ' + esc(remote.readAt) + '</span> <button class="linkbtn" type="button" id="reCfg">Read again</button>';
      } else {
        if (remote && !why) why = 'the dashboard could not give its settings';
        app.S = E.makeSettings({ mappingIni: ini, source: 'built-in settings (dashboard settings not available)' });
        app.settingsOk = false;
        $('cfg').innerHTML = '<span class="chip a"><i></i>Settings not available</span><span>The report can be made with the built-in settings, but the dashboard cannot be updated until the settings are read (' + esc(why) + ').</span> <button class="linkbtn" type="button" id="reCfg">Try again</button>';
      }
      if ($('reCfg')) $('reCfg').onclick = function () { loadSettings().then(resort); };
    } catch (err) {
      app.S = null; app.settingsOk = false;
      $('cfg').innerHTML = '<span class="chip r"><i></i>Could not load the page settings</span> <button class="linkbtn" type="button" id="reCfg">Try again</button>';
      $('reCfg').onclick = function () { loadSettings().then(resort); };
    }
    refreshButtons();
  }
  function askCode() {
    $('codeBox').classList.add('on'); $('code').value = ''; $('codeErr').textContent = app.code ? 'That code was not accepted.' : '';
    setTimeout(function () { $('code').focus(); }, 30);
  }
  $('codeForm').onsubmit = function (ev) {
    ev.preventDefault();
    app.code = $('code').value.trim();
    $('codeBox').classList.remove('on');
    loadSettings().then(resort);
  };

  /* ---------- files ---------- */
  function readFile(f) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res({ name: f.name, bytes: new Uint8Array(fr.result), size: f.size }); };
      fr.onerror = function () { rej(fr.error); };
      fr.readAsArrayBuffer(f);
    });
  }
  async function addFiles(list) {
    if (!list || !list.length || app.busy) return;
    var arr = Array.prototype.slice.call(list);
    if (app.files.length + arr.length > MAX_FILES) { arr = arr.slice(0, Math.max(0, MAX_FILES - app.files.length)); log('Only ' + MAX_FILES + ' files can be added at a time.', 'warn'); }
    setBusy(true);
    try {
      for (var i = 0; i < arr.length; i++) app.files.push(await readFile(arr[i]));
    } catch (e) { log('A file could not be opened: ' + (e && e.message || e), 'error'); }
    setBusy(false);
    await resort();
  }
  async function resort() {
    if (!app.S) { renderFiles(null); return; }
    if (!app.files.length) { app.sorted = null; renderFiles(null); refreshButtons(); return; }
    renderFiles('checking');
    setBusy(true);
    await wait();
    try { app.sorted = await E.sortFiles(app.files, app.S); }
    catch (e) { app.sorted = null; log('The files could not be checked: ' + (e && e.message || e), 'error'); }
    setBusy(false);
    renderFiles();
  }
  function renderFiles(state) {
    var ul = $('files');
    $('listbar').classList.toggle('hidden', !app.files.length);
    if (!app.files.length) { ul.innerHTML = ''; $('problems').classList.add('hidden'); return; }
    var rows = (state === 'checking' || !app.sorted) ? app.files.map(function (f) { return { name: f.name, note: state === 'checking' ? 'Checking...' : 'Waiting for the settings', wait: true }; }) : app.sorted.rows;
    ul.innerHTML = rows.map(function (r) {
      var f = app.files.filter(function (x) { return x.name === r.name; })[0] || {};
      var cls = r.wait ? 'wait' : (r.ok ? 'ok' : 'bad');
      var ext = (r.name.split('.').pop() || '').toUpperCase().slice(0, 4);
      var good = r.ok && /^Ready$/.test(r.note);
      var meta = r.wait ? '<span>' + esc(r.note) + '</span>' :
        dchip(r.discom) + (r.kindTitle ? '<span>' + esc(r.kindTitle) + '</span>' : '') + (r.rows ? '<span>' + IN0.format(r.rows) + ' rows</span>' : '') +
        '<span class="chip ' + (r.ok ? (good ? 'g' : 'a') : 'r') + '"><i></i>' + esc(r.note || (r.ok ? 'Ready' : 'Not accepted')) + '</span>';
      return '<li class="file ' + cls + '"><div class="ficon">' + esc(ext) + '</div><div style="min-width:0"><div class="nm" title="' + esc(r.name) + '">' + esc(r.name) +
        '</div><div class="meta">' + meta + '</div></div><button class="x" type="button" data-n="' + esc(r.name) + '" aria-label="Remove ' + esc(r.name) + '">&times;</button></li>';
    }).join('');
    Array.prototype.forEach.call(ul.querySelectorAll('.x'), function (b) {
      b.onclick = function () { if (app.busy) return; var n = b.dataset.n, i = app.files.map(function (x) { return x.name; }).indexOf(n); if (i >= 0) app.files.splice(i, 1); resort(); };
    });
    var size = app.files.reduce(function (s, f) { return s + f.size; }, 0);
    $('listinfo').textContent = app.files.length + ' file' + (app.files.length > 1 ? 's' : '') + ' · ' + (size / 1048576).toFixed(1) + ' MB';
    var errs = (app.sorted && state !== 'checking') ? app.sorted.errors : [];
    $('problems').classList.toggle('hidden', !errs.length);
    $('problems').innerHTML = errs.length ? '<b>Please check:</b><ul>' + errs.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>' : '';
    refreshButtons();
  }
  var drop = $('drop');
  drop.onclick = function () { $('pick').click(); };
  drop.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('pick').click(); } };
  $('pick').onchange = function () { addFiles(this.files); this.value = ''; };
  ['dragenter', 'dragover'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
  drop.addEventListener('drop', function (e) { addFiles(e.dataTransfer.files); });
  $('clear').onclick = function () { if (app.busy) return; app.files = []; app.sorted = null; renderFiles(); };

  /* ---------- making the report ---------- */
  function download(bytes, name) {
    var blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  async function makeReport(withUpload) {
    if (app.busy) return;
    var date = $('date').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { log('Enter the report date.', 'error'); $('date').focus(); return; }
    if (app.sorted.errors.length) {
      var okMon = Object.keys(app.sorted.selection).filter(function (d) { return app.sorted.selection[d].monitoring; });
      log('Some files were not accepted (see the list); the report is made for ' + okMon.join(' and ') + ' only.', 'warn');
    }
    setBusy(true); clearLog(); $('result').innerHTML = '<div class="state"><div class="spin"></div>Making the report</div>';
    await wait();
    var res;
    try {
      res = await E.runJob(app.sorted.selection, date, app.S, { log: function (m, k) { log(m, k); } });
    } catch (e) {
      setBusy(false); log('The report could not be made: ' + (e && e.message || e), 'error');
      $('result').innerHTML = '<div class="state">The report could not be made. Check the files and try again.</div>'; return;
    }
    app.lastRes = res;
    if (!res.workbook) { setBusy(false); log(res.error, 'error'); showResult(res, null); return; }
    var bytes = await res.workbook.toBytes();
    app.lastBytes = bytes;
    download(bytes, res.reportName);
    log('Excel report made: ' + res.reportName + ' (' + (bytes.length / 1048576).toFixed(1) + ' MB), downloaded.', 'ok');
    res.summaryLines.forEach(function (l) { log(l, 'ok'); });
    if (res.failCount) log(res.failCount + ' check(s) failed. The dashboard is not updated. See Data_Issues in the Excel report.', 'error');
    else if (res.warnCount) log(res.warnCount + ' warning(s). See Data_Issues in the Excel report.', 'warn');
    setBusy(false);
    showResult(res, withUpload);
    if (window.innerWidth < 980) $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (withUpload && !res.failCount && res.payload) openPassword(res);
  }
  $('goRep').onclick = function () { makeReport(false); };
  $('goUp').onclick = function () { makeReport(true); };

  function showResult(res, withUpload, upload) {
    var h = '';
    if (!res.workbook) {
      h = '<div class="verdict r">' + ICON.x + '<div><b>No report could be made</b><p>' + esc(res.error) + '</p></div></div>';
      $('result').innerHTML = h; return;
    }
    if (upload && upload.ok) h += '<div class="verdict g">' + ICON.ok + '<div><b>Dashboard updated</b><p>' + esc(upload.message) + '</p></div></div>';
    else if (upload && !upload.ok) h += '<div class="verdict r">' + ICON.x + '<div><b>Dashboard not updated</b><p>' + esc(upload.message) + '</p></div></div>';
    else if (res.failCount) h += '<div class="verdict r">' + ICON.x + '<div><b>' + res.failCount + ' check' + (res.failCount > 1 ? 's' : '') + ' failed</b><p>The Excel report is made' +
      ' (file name ends with CHECKS_FAILED). ' + (withUpload ? 'The dashboard is not updated. ' : '') + 'Correct the files and make the report again.</p></div></div>';
    else if (res.warnCount) h += '<div class="verdict a">' + ICON.warn + '<div><b>Report made with ' + res.warnCount + ' warning' + (res.warnCount > 1 ? 's' : '') + '</b><p>' +
      (withUpload ? 'The dashboard can still be updated.' : 'All checks passed; see the warnings below.') + '</p></div></div>';
    else h += '<div class="verdict g">' + ICON.ok + '<div><b>All checks passed</b><p>' + (withUpload ? 'Ready to update the dashboard.' : 'The Excel report is made.') + '</p></div></div>';
    h += '<div class="tiles">' + res.dds.map(function (dd) {
      var t = dd.total, f = res.issues.n('FAIL', dd.discom), w = res.issues.n('WARN', dd.discom), eff = t.efficiency;
      return '<div class="tile" style="--c:' + (DCOL[dd.discom] || 'var(--t1)') + '"><div class="hd"><b>' + esc(dd.discom) + '</b>' +
        (f ? '<span class="chip r"><i></i>' + f + ' failed</span>' : w ? '<span class="chip a"><i></i>' + w + ' warning' + (w > 1 ? 's' : '') + '</span>' : '<span class="chip g"><i></i>Checks passed</span>') +
        '</div><div class="kv"><span>Demand (Rs Lakh)</span><strong>' + IN.format(t.current_assessment) + '</strong><span>Collection (Rs Lakh)</span><strong>' + IN.format(t.collection) +
        '</strong><span>Collection efficiency</span><strong>' + pct(eff) + '</strong><span>Sections</span><strong>' + IN0.format(dd.sections.size) + '</strong>' +
        (dd.channels.size ? '<span>Counter share</span><strong>' + pct(t.counter_share) + '</strong>' : '<span>Payment channels</span><strong>Not given</strong>') +
        '</div><div class="bar"><i data-w="' + Math.max(0, Math.min(100, (eff || 0) * 100)).toFixed(1) + '"></i></div></div>';
    }).join('') + '</div>';
    var key = res.issues.items.filter(function (i) { return i.severity === 'FAIL'; }).slice(0, 8);
    var kw = E.keyWarnings(res);
    if (key.length || kw.length) {
      h += '<ul class="warns">' + key.map(function (i) { return '<li class="r"><b>' + esc((i.discom ? i.discom + ' · ' : '') + i.check) + ':</b> ' + esc(i.detail) + '</li>'; }).join('') +
        kw.map(function (i) { return '<li><b>' + esc(i.discom + ' · ' + i.check) + ':</b> ' + esc(i.detail) + '</li>'; }).join('') + '</ul>';
    }
    h += '<div class="resbtns"><button class="btn soft" type="button" id="dlAgain">' + ICON.dl + 'Download the Excel report again</button>' +
      ((withUpload && !res.failCount && res.payload && !(upload && upload.ok)) ? '<button class="btn main" type="button" id="upAgain">' + ICON.up + 'Update dashboard</button>' : '') +
      ((upload && upload.ok) ? '<a class="btn main" href="' + esc(upload.dashboardUrl || app.cfg.webAppUrl) + '" target="_blank" rel="noopener">' + ICON.dash + 'Open dashboard</a>' : '') + '</div>';
    $('result').innerHTML = h;
    requestAnimationFrame(function () { Array.prototype.forEach.call($('result').querySelectorAll('.bar i'), function (b) { b.style.width = b.dataset.w + '%'; }); });
    $('dlAgain').onclick = function () { download(app.lastBytes, res.reportName); };
    if ($('upAgain')) $('upAgain').onclick = function () { openPassword(res); };
  }
  var ICON = {
    ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3 2 20h20z"/><path d="M12 10v4m0 3v.5"/></svg>',
    dl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 4v12m0 0-4-4m4 4 4-4M4 20h16"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 16V4m0 0-4 4m4-4 4 4M4 20h16"/></svg>',
    dash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/></svg>'
  };

  /* ---------- password and upload ---------- */
  var pending = null;
  function openPassword(res) {
    pending = res;
    var names = res.dds.map(function (d) { return d.discom; }).join(' and ');
    $('pwP').textContent = 'Needed to update the dashboard for ' + names + ', as on ' + niceDate(res.reportDate) + '.';
    $('pw').value = ''; $('pwErr').textContent = ''; $('pwGo').disabled = false;
    $('pwBox').classList.add('on');
    setTimeout(function () { $('pw').focus(); }, 30);
  }
  function closePassword() { $('pwBox').classList.remove('on'); $('pw').value = ''; pending = null; }
  $('pwCancel').onclick = function () { var r = pending; closePassword(); if (r) { log('Dashboard not updated (cancelled).', 'warn'); } };
  $('pwBox').addEventListener('keydown', function (e) { if (e.key === 'Escape') $('pwCancel').click(); });
  $('pwForm').onsubmit = async function (ev) {
    ev.preventDefault();
    var res = pending, pw = $('pw').value;
    if (!res || !pw) return;
    // open the dashboard window now (a click is needed for the browser to allow it); it is closed again if the update fails
    var win = null;
    try { win = window.open('', '_blank'); if (win) win.document.write('<p style="font-family:sans-serif;padding:24px">Updating the dashboard&hellip;</p>'); } catch (e) { win = null; }
    $('pwGo').disabled = true; $('pwErr').textContent = 'Sending...';
    var ans;
    try {
      var body = await E.packUpload(res.payload, pw);
      pw = null; $('pw').value = '';
      log('Sending the checked figures to the dashboard ...');
      // A dropped connection is retried once: sending the same date again only replaces it, never adds.
      var text = null, lastErr = null;
      for (var attempt = 1; attempt <= 2 && text === null; attempt++) {
        try {
          var r = await fetch(app.cfg.webAppUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body, redirect: 'follow' });
          text = await r.text();
        } catch (e) {
          lastErr = e;
          if (attempt === 1) { log('The connection was cut. Sending once more ...', 'warn'); await new Promise(function (ok) { setTimeout(ok, 4000); }); }
        }
      }
      body = null;
      if (text === null) throw lastErr;
      try { ans = JSON.parse(text); } catch (e) { ans = { ok: false, message: /<html/i.test(text) ? 'The dashboard answered with a web page instead of a result. Check that it is deployed with access for anyone.' : 'The answer of the dashboard could not be read.' }; }
    } catch (e) {
      ans = { ok: false, message: 'The connection to the dashboard was cut twice. It may already be updated: open it and check the "As on" date, or try again (the same date is only replaced, never added).' };
    }
    if (ans.ok) {
      closePassword();
      log(ans.message, 'ok');
      var url = ans.dashboardUrl || app.cfg.webAppUrl;
      if (win) { try { win.location.href = url; } catch (e) { /* ignore */ } }
      showResult(res, true, { ok: true, message: ans.message, dashboardUrl: url });
    } else {
      if (win) { try { win.close(); } catch (e) { /* ignore */ } }
      log('Dashboard not updated: ' + ans.message, 'error');
      if (ans.code === 'WRONG_PASSWORD') { $('pwErr').textContent = 'Wrong password. Nothing was changed.'; $('pwGo').disabled = false; $('pw').focus(); return; }
      closePassword();
      showResult(res, true, { ok: false, message: ans.message });
    }
  };

  /* ---------- start ---------- */
  $('date').value = todayIso();
  $('date').max = todayIso();
  renderFiles();
  loadSettings().then(resort);
})();
