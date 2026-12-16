/**
 * Revenue Collection Dashboard - receiver and dashboard server
 * -------------------------------------------------------------
 * - doPost : receives one validated report from the desktop app.
 *            Checks password, integrity and every figure BEFORE writing.
 *            Writes to temporary tabs first, then swaps them in, so the
 *            live data is never left half-updated.
 * - doGet  : serves the dashboard page.
 *            ?api=config gives the browser upload page its settings, master
 *            list, targets and name aliases (from the Config_ tabs).
 *
 * Version 1.6: works with the desktop app (v1.5) and the browser upload page.
 * Version 1.7: monthly collection targets from the Monthly_Targets tab, given per Section or per
 *              Division. Uploads never change this tab. The dashboard works out each Section's share.
 * Passwords are never in this file. They are stored only as salted
 * SHA-256 hashes in Script Properties (menu: Revenue Dashboard > Set upload password).
 */

var SPREADSHEET_ID = '1nbkHaVm0eNDoz7xL5vRpQ60QqfZid3_1ZkMTjqcLLWo';
var DISCOMS = ['SBPDCL', 'NBPDCL'];
var DISCOM_NAMES = { SBPDCL: 'South Bihar', NBPDCL: 'North Bihar' };
var KEEP_PERIODS_DEFAULT = 45;          // section-level days kept per DISCOM (change in Script Properties: KEEP_PERIODS)
var MAX_FAILS = 5, LOCK_MINUTES = 15;   // wrong-password lockout
var TZ = 'Asia/Kolkata';

var SECTION_COLS = ['Circle', 'Division', 'Sub Division', 'Section', 'Active Consumers', 'Smart Consumers', 'Non-Smart Consumers',
  'Smart Billed', 'Non-Smart Billed', 'Total Billed', 'Billed Units', 'Current Assessment', 'Paying Consumers',
  'Receipts', 'Collection', 'Channel Collection', 'Counter Collection', 'Channel Receipts'];
var SECTION_FIELDS = ['active_consumers', 'smart_consumers', 'non_smart_consumers', 'smart_billed', 'non_smart_billed', 'total_billed',
  'billed_units', 'current_assessment', 'paying_consumers', 'receipts', 'collection', 'src_amount', 'counter_amount', 'src_receipts'];
var AMOUNT_FIELDS = { current_assessment: 1, collection: 1, src_amount: 1, counter_amount: 1, billed_units: 1 };
var CHANNEL_COLS = ['Circle', 'Division', 'Payment Source', 'Receipts', 'Unique Payers', 'Amount'];
var TAB = {
  sections: function (d) { return d + '_Sections'; },
  channels: function (d) { return d + '_Channels'; },
  targets: function (d) { return d + '_Targets'; },
  summary: function (d) { return d + '_Summary'; }
};
var HEAD = {
  sections: ['Period'].concat(SECTION_COLS),
  channels: ['Period'].concat(CHANNEL_COLS),
  targets: ['Month', 'Circle', 'Division', 'Target'],
  summary: ['Period', 'Updated At', 'Sections', 'Active Consumers', 'Smart Consumers', 'Total Billed', 'Current Assessment',
    'Collection', 'Paying Consumers', 'Receipts', 'Channel Collection', 'Counter Collection', 'Files', 'App Version', 'Not In Files']
};
var TEXT_COLS = { sections: 5, channels: 4, targets: 3, summary: 2 };   // leading text columns
var LOG_TAB = 'Upload_Log';
var LOG_HEAD = ['Time', 'Result', 'DISCOM', 'Period', 'Sections', 'Demand (Rs Lakh)', 'Collection (Rs Lakh)', 'Message', 'App Version', 'Files'];
var STAGE = '~stage~', OLD = '~old~';
var CONFIG_VERSION = '1.9';
// Monthly collection targets (Rs Lakh). Level = Section (target given per section) or Division (shared on the page
// among the division's sections by active consumers). Edited by hand; uploads never write here.
var MT_TAB = 'Monthly_Targets';
var MT_HEAD = ['DISCOM', 'Month (YYYY-MM)', 'Level', 'Circle', 'Division', 'Sub Division', 'Section', 'Target (Rs Lakh)', 'From file', 'Per consumer (Rs)'];
// Settings tabs read by the browser upload page (created by menu: Revenue Dashboard > Create settings tabs)
var CFG = {
  settings: { name: 'Config_Settings', head: ['Setting', 'Value', 'Meaning'] },
  master: { name: 'Config_Master', head: ['DISCOM', 'Circle', 'Division', 'Sub Division', 'Section', 'Added'] },
  targets: { name: 'Config_Targets', head: ['DISCOM', 'Circle', 'Division', 'Month (YYYY-MM)', 'Collection Target (Rs Lakh)'] },
  aliases: { name: 'Config_Aliases', head: ['DISCOM', 'Level', 'Name in file', 'Use this name'] }
};
var CFG_DEFAULTS = [
  ['discoms', 'SBPDCL, NBPDCL', 'Short names of the DISCOMs, in this order'],
  ['discom_full_names', 'South Bihar Power Distribution Company Ltd, North Bihar Power Distribution Company Ltd', 'Full names, same order'],
  ['date_formats', '%d-%m-%Y, %d/%m/%Y, %d.%m.%Y, %Y-%m-%d, %d-%b-%Y, %d %b %Y, %d-%B-%Y', 'Date formats accepted inside the files'],
  ['excellent', '100', 'Collection Efficiency % at or above this = Excellent'],
  ['good', '75', 'At or above this = Good'],
  ['average', '50', 'At or above this = Average; below = Poor'],
  ['min_active_consumers_for_rank', '1000', 'Units with fewer active consumers are not ranked'],
  ['top_bottom_count', '10', 'Units in each Top / Bottom list'],
  ['counter_sources', 'COUNTER', 'Payment sources that mean cash counter collection'],
  ['grand_total_tolerance_lakh', '0.05', "Allowed difference: file's Grand Total vs recount (Rs Lakh)"],
  ['grand_total_tolerance_count', '0', 'Same, for counts'],
  ['grand_total_tolerance_units', '1', 'Same, for kWh'],
  ['cross_report_tolerance_percent', '2', 'Allowed % difference in collection between the two reports'],
  ['cross_report_receipts_tolerance_percent', '2', 'Same, for receipts'],
  ['cross_report_check', 'WARN', 'WARN = update with a warning; FAIL = stop the update'],
  ['missing_section_is_fail', 'no', 'yes = a Source-wise section missing in the Monitoring report stops the update'],
  ['billed_identity_severity', 'FAIL', 'Smart + Non-smart billed must equal Total billed (FAIL or WARN)'],
  ['consumer_identity_severity', 'WARN', 'Smart + Non-smart consumers must equal Active consumers (FAIL or WARN)'],
  ['max_file_mb', '500', 'Largest file accepted (MB)'],
  ['max_trace_rows', '300000', 'Raw data sheets in the Excel report are left out above this many rows']
];

/* ------------------------------------------------------------------ */
/* Web entry points                                                    */
/* ------------------------------------------------------------------ */
function doGet(e) {
  var prm = (e && e.parameter) || {};
  if (prm.api === 'config') return json_(getConfig_(prm.code));
  var t = HtmlService.createTemplateFromFile('Dashboard');
  return t.evaluate()
    .setTitle('Revenue Collection Dashboard')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=5')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function doPost(e) {
  var out;
  try {
    var body = (e && e.postData && e.postData.contents) || '';
    var req = JSON.parse(body);
    if (req.action === 'upload') out = handleUpload_(req);
    else out = { ok: false, code: 'BAD_ACTION', message: 'Unknown request.' };
  } catch (err) {
    out = { ok: false, code: 'BAD_REQUEST', message: 'The request could not be read. Nothing was changed.' };
  }
  return json_(out);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------------------------------------------------ */
/* Upload                                                              */
/* ------------------------------------------------------------------ */
function handleUpload_(req) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ok: false, code: 'BUSY', message: 'Another update is running. Try again in a minute. Nothing was changed.' };
  var payload = null, names = [];
  try {
    var props = PropertiesService.getScriptProperties();
    var lockUntil = Number(props.getProperty('LOCK_UNTIL') || 0);
    if (lockUntil > Date.now()) {
      return { ok: false, code: 'LOCKED', message: 'Uploading is locked for ' + Math.ceil((lockUntil - Date.now()) / 60000) +
        ' more minute(s) after repeated wrong passwords. Nothing was changed.' };
    }
    // 1. integrity of the data string
    if (typeof req.data !== 'string' || typeof req.sha256 !== 'string') return fail_('BAD_REQUEST', 'The report is incomplete. Nothing was changed.');
    if (sha256Hex_(req.data) !== String(req.sha256).toLowerCase()) return fail_('DAMAGED', 'The report was damaged on the way (check value does not match). Nothing was changed.');
    payload = JSON.parse(req.data);
    names = Object.keys(payload.discoms || {});
    // 2. password for every DISCOM in the report
    var pwErr = checkPassword_(String(req.password || ''), names);
    if (pwErr) return pwErr;
    // 3. full validation BEFORE any write
    var v = validatePayload_(payload);
    if (v.length) {
      logUpload_('REJECTED', names.join(', '), payload.period, '', '', '', 'Checks failed: ' + v.slice(0, 5).join(' | '), payload.appVersion, '');
      return fail_('INVALID', 'The report was refused because: ' + v.slice(0, 5).join('; ') + '. Nothing was changed.');
    }
    // 4. stage + swap
    var msg = writeAll_(payload);
    props.setProperty('RULES', JSON.stringify(payload.rules));
    bumpVersion_();
    names.forEach(function (d) {
      var t = payload.discoms[d].totals;
      logUpload_('UPDATED', d, payload.period, t.sections, round_(t.current_assessment, 2), round_(t.collection, 2), msg,
        payload.appVersion, payload.discoms[d].files.map(function (f) { return f.name; }).join(' | '));
    });
    try { learnMaster_(payload); } catch (e4) { /* the update is done; learning offices is best effort */ }
    return { ok: true, message: msg, dashboardUrl: ScriptApp.getService().getUrl() };
  } catch (err) {
    try { cleanupStaging_(); } catch (e2) { }
    try {
      logUpload_('FAILED', names.join(', '), payload && payload.period, '', '', '', String(err && err.message || err).slice(0, 300),
        payload && payload.appVersion, '');
    } catch (e3) { }
    return { ok: false, code: 'WRITE_FAILED', message: 'The update could not be completed (' + String(err && err.message || err).slice(0, 150) +
      '). The dashboard keeps its earlier figures.' };
  } finally {
    lock.releaseLock();
  }
}

function fail_(code, message) { return { ok: false, code: code, message: message }; }

function checkPassword_(pw, names) {
  var props = PropertiesService.getScriptProperties();
  if (!names.length) return fail_('BAD_REQUEST', 'The report has no DISCOM. Nothing was changed.');
  for (var i = 0; i < names.length; i++) {
    var d = names[i];
    if (DISCOMS.indexOf(d) < 0) return fail_('BAD_DISCOM', 'Unknown DISCOM "' + d + '". Nothing was changed.');
    var h = props.getProperty('PWD_HASH_' + d), s = props.getProperty('PWD_SALT_' + d);
    if (!h) { h = props.getProperty('PWD_HASH_ALL'); s = props.getProperty('PWD_SALT_ALL'); }
    if (!h || !s) return fail_('NO_PASSWORD', 'The upload password has not been set up on the dashboard side yet. Nothing was changed.');
    if (sha256Hex_(s + ':' + pw) !== h) {
      var f = JSON.parse(props.getProperty('FAILS') || '{"n":0,"t":0}');
      if (Date.now() - f.t > LOCK_MINUTES * 60000) f = { n: 0, t: Date.now() };
      f.n++;
      props.setProperty('FAILS', JSON.stringify(f));
      if (f.n >= MAX_FAILS) {
        props.setProperty('LOCK_UNTIL', String(Date.now() + LOCK_MINUTES * 60000));
        props.deleteProperty('FAILS');
      }
      logUpload_('WRONG PASSWORD', d, '', '', '', '', 'Wrong upload password', '', '');
      return fail_('WRONG_PASSWORD', 'Wrong upload password for ' + d + '. Nothing was changed.');
    }
  }
  props.deleteProperty('FAILS');
  return null;
}

/* ------------------------------------------------------------------ */
/* Validation of the whole report                                      */
/* ------------------------------------------------------------------ */
function validatePayload_(p) {
  var errs = [];
  if (!p || p.version !== 1) return ['report format not recognised'];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.period || ''))) return ['report date missing'];
  var pd = new Date(p.period + 'T00:00:00+05:30');
  if (isNaN(pd.getTime())) return ['report date not valid'];
  var today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  if (p.period > today) errs.push('report date ' + p.period + ' is in the future');
  if (JSON.stringify(p.sectionCols) !== JSON.stringify(SECTION_COLS)) errs.push('section layout does not match this dashboard version');
  if (JSON.stringify(p.channelCols) !== JSON.stringify(CHANNEL_COLS)) errs.push('channel layout does not match this dashboard version');
  var ru = p.rules || {};
  if (!(typeof ru.excellent === 'number' && typeof ru.good === 'number' && typeof ru.average === 'number' &&
        ru.excellent > ru.good && ru.good > ru.average && ru.average >= 0 && typeof ru.minRankConsumers === 'number' &&
        Array.isArray(ru.counterSources))) errs.push('performance band settings missing or not valid');
  var names = Object.keys(p.discoms || {});
  if (!names.length) errs.push('no DISCOM in the report');
  names.forEach(function (d) {
    var b = p.discoms[d], pre = d + ': ';
    if (DISCOMS.indexOf(d) < 0) { errs.push(pre + 'unknown DISCOM'); return; }
    if (!b || !Array.isArray(b.sections) || !b.sections.length) { errs.push(pre + 'no section rows'); return; }
    if (!b.checks || Number(b.checks.fail) !== 0) errs.push(pre + 'the report app reported failed checks');
    var seen = {}, sums = {}, nf = SECTION_FIELDS.length;
    SECTION_FIELDS.forEach(function (f) { sums[f] = 0; });
    for (var i = 0; i < b.sections.length; i++) {
      var r = b.sections[i];
      if (!Array.isArray(r) || r.length !== 4 + nf) { errs.push(pre + 'section row ' + (i + 1) + ' has wrong length'); break; }
      for (var j = 0; j < 4; j++) if (typeof r[j] !== 'string' || !r[j].trim()) { errs.push(pre + 'section row ' + (i + 1) + ' has a blank name'); break; }
      var key = [r[1], r[2], r[3]].join('|');
      if (seen[key]) { errs.push(pre + 'section ' + key.replace(/\|/g, ' / ') + ' appears twice'); }
      seen[key] = 1;
      for (var k = 0; k < nf; k++) {
        var x = r[4 + k];
        if (typeof x !== 'number' || !isFinite(x)) { errs.push(pre + 'section row ' + (i + 1) + ' has a figure that is not a number'); break; }
        if (x < 0 && SECTION_FIELDS[k].indexOf('consumers') >= 0) { errs.push(pre + 'negative consumer count in row ' + (i + 1)); break; }
        sums[SECTION_FIELDS[k]] += x;
      }
      if (errs.length > 20) break;
    }
    var t = b.totals || {};
    SECTION_FIELDS.forEach(function (f) {
      var tol = AMOUNT_FIELDS[f] ? 0.001 * Math.max(1, b.sections.length / 100) : 0.5;
      if (typeof t[f] !== 'number' || Math.abs(sums[f] - t[f]) > tol) errs.push(pre + f.replace(/_/g, ' ') + ' does not add up to the declared total');
    });
    if (t.sections !== b.sections.length) errs.push(pre + 'number of sections does not match');
    var chSum = 0;
    (b.channels || []).forEach(function (c, i) {
      if (!Array.isArray(c) || c.length !== 6 || typeof c[2] !== 'string' || !c[2] || [3, 4, 5].some(function (j) { return typeof c[j] !== 'number' || !isFinite(c[j]); })) {
        if (errs.length < 25) errs.push(pre + 'channel row ' + (i + 1) + ' is not valid');
      } else chSum += c[5];
    });
    if (typeof t.channelAmount !== 'number' || Math.abs(chSum - t.channelAmount) > 0.01) errs.push(pre + 'channel amounts do not add up');
    var okAbsent = SECTION_FIELDS.concat([]);
    if (b.absent !== undefined && (!Array.isArray(b.absent) || b.absent.some(function (f) { return okAbsent.indexOf(f) < 0 || f === 'current_assessment' || f === 'collection'; })))
      errs.push(pre + 'list of missing columns is not valid');
    (b.targets || []).forEach(function (r, i) {
      if (!Array.isArray(r) || r.length !== 4 || !/^\d{4}-\d{2}$/.test(String(r[0])) || typeof r[3] !== 'number' || r[3] < 0) {
        if (errs.length < 25) errs.push(pre + 'target row ' + (i + 1) + ' is not valid');
      }
    });
    // demand and collection are the core figures - a report with none is refused
    if (Math.abs(sums.current_assessment) < 1e-9 && Math.abs(sums.collection) < 1e-9) errs.push(pre + 'demand and collection are both zero');
  });
  return errs;
}

/* ------------------------------------------------------------------ */
/* Writing: stage everything, then swap                                */
/* ------------------------------------------------------------------ */
function keepPeriods_() {
  var n = Number(PropertiesService.getScriptProperties().getProperty('KEEP_PERIODS') || KEEP_PERIODS_DEFAULT);
  return (n >= 1 && n <= 400) ? n : KEEP_PERIODS_DEFAULT;
}

function readRows_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
}

function writeAll_(p) {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  cleanupStaging_(ss);
  var period = p.period, month = period.slice(0, 7), keep = keepPeriods_();
  var now = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
  var plan = [];   // {kind, live, rows}
  var replaced = [];
  Object.keys(p.discoms).forEach(function (d) {
    var b = p.discoms[d];
    // sections: drop same period, add new, keep latest N periods
    var existing = readRows_(ss, TAB.sections(d));
    var old = existing.filter(function (r) { return String(r[0]) !== period; });
    if (old.length !== existing.length) replaced.push(d);
    var rows = old.concat(b.sections.map(function (r) { return [period].concat(r); }));
    var periods = uniq_(rows.map(function (r) { return String(r[0]); })).sort().reverse().slice(0, keep);
    var keepSet = {}; periods.forEach(function (x) { keepSet[x] = 1; });
    rows = rows.filter(function (r) { return keepSet[String(r[0])]; });
    rows.sort(function (a, b2) { return String(a[0]) < String(b2[0]) ? -1 : String(a[0]) > String(b2[0]) ? 1 : 0; });
    plan.push({ kind: 'sections', live: TAB.sections(d), rows: rows });
    // channels
    var ch = readRows_(ss, TAB.channels(d)).filter(function (r) { return String(r[0]) !== period && keepSet[String(r[0])]; });
    ch = ch.concat((b.channels || []).map(function (r) { return [period].concat(r); }));
    ch.sort(function (a, b2) { return String(a[0]) < String(b2[0]) ? -1 : String(a[0]) > String(b2[0]) ? 1 : 0; });
    plan.push({ kind: 'channels', live: TAB.channels(d), rows: ch });
    // targets: rows of this month are replaced by what the app sent
    var tg = readRows_(ss, TAB.targets(d)).filter(function (r) { return String(r[0]) !== month; });
    tg = tg.concat((b.targets || []).map(function (r) { return [String(r[0]), r[1], r[2], r[3]]; }));
    plan.push({ kind: 'targets', live: TAB.targets(d), rows: tg });
    // summary: one row per period (kept for trend)
    var t = b.totals;
    var sm = readRows_(ss, TAB.summary(d)).filter(function (r) { return String(r[0]) !== period; });
    sm.push([period, now, t.sections, t.active_consumers, t.smart_consumers, t.total_billed, t.current_assessment, t.collection,
      t.paying_consumers, t.receipts, t.src_amount, t.counter_amount, (b.files || []).map(function (f) { return f.name; }).join(' | '), String(p.appVersion || ''),
      (b.absent || []).join(',')]);
    sm.sort(function (a, b2) { return String(a[0]) < String(b2[0]) ? -1 : 1; });
    plan.push({ kind: 'summary', live: TAB.summary(d), rows: sm });
  });
  // size guard (Sheets limit is 10 million cells)
  var cells = 0;
  ss.getSheets().forEach(function (sh) {
    var n = sh.getName();
    if (!plan.some(function (x) { return x.live === n; })) cells += sh.getMaxRows() * sh.getMaxColumns();
  });
  plan.forEach(function (x) { cells += (x.rows.length + 1) * HEAD[x.kind].length; });
  if (cells > 9000000) throw new Error('the data store is nearly full; lower KEEP_PERIODS');

  // 1. write every staging tab (live tabs untouched)
  plan.forEach(function (x) {
    var name = STAGE + x.live;
    var sh = ss.insertSheet(name);
    var head = HEAD[x.kind], nc = head.length, nr = x.rows.length + 1;
    if (sh.getMaxColumns() < nc) sh.insertColumnsAfter(sh.getMaxColumns(), nc - sh.getMaxColumns());
    if (sh.getMaxColumns() > nc) sh.deleteColumns(nc + 1, sh.getMaxColumns() - nc);
    if (sh.getMaxRows() < nr) sh.insertRowsAfter(sh.getMaxRows(), nr - sh.getMaxRows());
    if (sh.getMaxRows() > nr + 1) sh.deleteRows(nr + 2, sh.getMaxRows() - nr - 1);
    sh.getRange(1, 1, nr, TEXT_COLS[x.kind]).setNumberFormat('@');
    sh.getRange(1, 1, 1, nc).setValues([head]).setFontWeight('bold');
    if (x.rows.length) {
      var vals = x.rows.map(function (r) {
        var o = r.slice(0, nc);
        while (o.length < nc) o.push('');
        for (var j = 0; j < TEXT_COLS[x.kind]; j++) o[j] = String(o[j]);
        return o;
      });
      sh.getRange(2, 1, vals.length, nc).setValues(vals);
    }
    sh.setFrozenRows(1);
    x.stage = sh;
  });
  SpreadsheetApp.flush();
  // 2. check the staging tabs read back correctly
  plan.forEach(function (x) {
    var n = x.stage.getLastRow() - 1;
    if (n !== x.rows.length) throw new Error('check after writing failed for ' + x.live);
  });
  // 3. swap: live -> old, stage -> live (undo on any error)
  var done = [];
  try {
    plan.forEach(function (x) {
      var live = ss.getSheetByName(x.live);
      if (live) { live.setName(OLD + x.live); }
      x.stage.setName(x.live);
      done.push(x);
    });
  } catch (err) {
    done.reverse().forEach(function (x) {
      try { x.stage.setName(STAGE + x.live); } catch (e) { }
      try { var o = ss.getSheetByName(OLD + x.live); if (o) o.setName(x.live); } catch (e) { }
    });
    throw err;
  }
  // 4. remove old tabs, protect the new ones
  plan.forEach(function (x) {
    var o = ss.getSheetByName(OLD + x.live);
    if (o) ss.deleteSheet(o);
    protect_(x.stage);
  });
  SpreadsheetApp.flush();
  var per = period.split('-').reverse().join('-');
  return 'Dashboard updated for ' + Object.keys(p.discoms).join(' and ') + ', as on ' + per +
    (replaced.length ? ' (earlier figures of the same date for ' + replaced.join(', ') + ' were replaced, not added)' : '') + '.';
}

function protect_(sh) {
  try {
    var pr = sh.protect().setDescription('Written only by the revenue upload');
    var me = Session.getEffectiveUser();
    pr.addEditor(me);
    pr.removeEditors(pr.getEditors().filter(function (u) { return u.getEmail() !== me.getEmail(); }));
    if (pr.canDomainEdit()) pr.setDomainEdit(false);
  } catch (e) { /* protection is best effort; data is already written */ }
}

function cleanupStaging_(ss) {
  ss = ss || SpreadsheetApp.openById(SPREADSHEET_ID);
  ss.getSheets().forEach(function (sh) {
    var n = sh.getName();
    if (n.indexOf(STAGE) === 0) ss.deleteSheet(sh);
    else if (n.indexOf(OLD) === 0) {
      var live = n.slice(OLD.length);
      if (!ss.getSheetByName(live)) sh.setName(live); else ss.deleteSheet(sh);
    }
  });
}

function logUpload_(result, discom, period, sections, demand, coll, message, ver, files) {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sh = ss.getSheetByName(LOG_TAB);
  if (!sh) {
    sh = ss.insertSheet(LOG_TAB);
    sh.getRange(1, 1, 1, LOG_HEAD.length).setValues([LOG_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
    protect_(sh);
  }
  sh.getRange(sh.getLastRow() + 1, 1, 1, 4).setNumberFormat('@');
  sh.appendRow([Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'), result, discom || '', period || '', sections === '' ? '' : sections,
    demand, coll, message || '', ver || '', files || '']);
}

/* ------------------------------------------------------------------ */
/* Dashboard data                                                      */
/* ------------------------------------------------------------------ */
function bumpVersion_() {
  PropertiesService.getScriptProperties().setProperty('DATA_VERSION', String(Date.now()));
}

function allowedDiscoms_(code) {
  var props = PropertiesService.getScriptProperties();
  var need = props.getProperty('VIEW_CODE_REQUIRED') === 'yes';
  if (!need) return DISCOMS.slice();
  var map = JSON.parse(props.getProperty('VIEW_CODES') || '{}');
  var scope = code ? map[sha256Hex_('view:' + String(code).trim())] : null;
  if (!scope) return null;
  return scope === 'ALL' ? DISCOMS.slice() : [scope];
}

/** Called by the dashboard page. Returns everything for one date. */
function getDashboard(period, code) {
  var allowed = allowedDiscoms_(code);
  if (!allowed) return { needCode: true };
  var props = PropertiesService.getScriptProperties();
  var ver = props.getProperty('DATA_VERSION') || '0';
  var cache = CacheService.getScriptCache();
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var meta = cacheGet_(cache, 'meta_' + ver + '_' + allowed.join('_'));
  if (!meta) {
    meta = { discoms: [], names: DISCOM_NAMES, periods: {}, updated: {}, trend: {}, absent: {} };
    allowed.forEach(function (d) {
      var sm = readRows_(ss, TAB.summary(d));
      if (!sm.length) return;
      var secPeriods = uniq_(readColumn_(ss, TAB.sections(d)));
      meta.discoms.push(d);
      meta.periods[d] = secPeriods.sort();
      meta.updated[d] = sm.map(function (r) { return String(r[1]); }).sort().pop();
      meta.absent[d] = {};
      sm.forEach(function (r) { meta.absent[d][String(r[0])] = String(r[14] || '').split(',').filter(String); });
      meta.trend[d] = sm.map(function (r) {
        return { p: String(r[0]), sec: r[2], act: r[3], bill: r[5], dem: r[6], col: r[7], pay: r[8], rec: r[9], ch: r[10], cnt: r[11] };
      });
    });
    cachePut_(cache, 'meta_' + ver + '_' + allowed.join('_'), meta);
  }
  if (!meta.discoms.length) return { empty: true };
  // which date?
  var all = {};
  meta.discoms.forEach(function (d) { meta.periods[d].forEach(function (x) { all[x] = (all[x] || 0) + 1; }); });
  var dates = Object.keys(all).sort();
  if (!period || !all[period]) {
    var common = dates.filter(function (x) { return all[x] === meta.discoms.length; });
    period = common.length ? common[common.length - 1] : dates[dates.length - 1];
  }
  var data = {}, mt = readMonthlyTargets_(ss, period.slice(0, 7));
  meta.discoms.forEach(function (d) {
    if (meta.periods[d].indexOf(period) < 0) return;
    var key = 'data_' + ver + '_' + d + '_' + period;
    var block = cacheGet_(cache, key);
    if (!block) {
      block = {
        sections: readRows_(ss, TAB.sections(d)).filter(function (r) { return String(r[0]) === period; }).map(function (r) { return r.slice(1); }),
        channels: readRows_(ss, TAB.channels(d)).filter(function (r) { return String(r[0]) === period; }).map(function (r) { return r.slice(1); }),
        targets: readRows_(ss, TAB.targets(d)).filter(function (r) { return String(r[0]) === period.slice(0, 7); }).map(function (r) { return [String(r[1]), String(r[2]), Number(r[3])]; })
      };
      cachePut_(cache, key, block);
    }
    // monthly targets are read fresh (small tab, edited by hand); old division targets are the fallback
    var own = mt[d] || [];
    block.mt = own.length ? own : (block.targets || []).map(function (x) { return ['Division', x[0], x[1], '', '', x[2]]; });
    block.mtMonth = period.slice(0, 7);
    data[d] = block;
  });
  var rules = JSON.parse(props.getProperty('RULES') || '{"excellent":1,"good":0.75,"average":0.5,"minRankConsumers":1000,"counterSources":["COUNTER"]}');
  var offKey = 'off_' + (props.getProperty('OFF_VERSION') || '0') + '_' + allowed.join('_');
  var officers = cacheGet_(cache, offKey);
  if (!officers) { officers = readOfficers_(ss, allowed) || []; if (officers.length) cachePut_(cache, offKey, officers); }
  return { period: period, dates: dates, meta: meta, data: data, cols: SECTION_COLS, rules: rules, officers: officers };
}

/** Monthly_Targets rows of one month: {DISCOM: [[level, circle, division, sub, section, target]]} */
function readMonthlyTargets_(ss, month) {
  var out = {}, sh = ss.getSheetByName(MT_TAB);
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 10).getValues().forEach(function (r) {
    var m = r[1] instanceof Date ? Utilities.formatDate(r[1], TZ, 'yyyy-MM') : String(r[1]).trim();
    var t = Number(r[7]);
    if (m !== month || r[7] === '' || !isFinite(t)) return;
    var d = String(r[0]).trim().toUpperCase(), lv = /^sec/i.test(String(r[2])) ? 'Section' : 'Division';
    function up(x) { return String(x == null ? '' : x).trim().toUpperCase(); }
    var rate = Number(r[9]);   // a target changed on the dashboard is kept per active consumer
    (out[d] = out[d] || []).push([lv, up(r[3]), up(r[4]), up(r[5]), up(r[6]), t, /^edited on the dashboard/i.test(String(r[8] || '')) ? 'edited' : '',
      r[9] !== '' && isFinite(rate) && rate >= 0 ? rate : null]);
  });
  return out;
}

/**
 * Called by the dashboard page: sets one section's monthly target after the upload password is checked
 * (same password, lockout and log as an upload). The row goes into Monthly_Targets as a Section row; a section
 * row always wins over its division's share. Sub division, division and circle targets are sums of their
 * sections, so they change by themselves; the other sections of the division keep their share by active consumers.
 * The new target is kept as an amount per active consumer (target / active consumers of the report day shown),
 * so on later days the section's target follows its active consumers.
 * req: {password, discom, month (YYYY-MM), period (YYYY-MM-DD shown), division, sub, section, target (Rs lakh)}
 */
function saveSectionTarget(req) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail_('BUSY', 'Another update is running. Try again in a minute. Nothing was changed.');
  try {
    req = req || {};
    var props = PropertiesService.getScriptProperties();
    var lockUntil = Number(props.getProperty('LOCK_UNTIL') || 0);
    if (lockUntil > Date.now()) return fail_('LOCKED', 'Changes are locked for ' + Math.ceil((lockUntil - Date.now()) / 60000) +
      ' more minute(s) after repeated wrong passwords. Nothing was changed.');
    var d = String(req.discom || '').trim().toUpperCase(), month = String(req.month || '').trim(), raw = req.target;
    if (DISCOMS.indexOf(d) < 0) return fail_('BAD_DISCOM', 'Unknown DISCOM. Nothing was changed.');
    if (!/^\d{4}-\d{2}$/.test(month)) return fail_('BAD_MONTH', 'The month is not valid. Nothing was changed.');
    var t = Number(raw);
    if (raw === '' || raw == null || !isFinite(t) || t < 0 || t > 100000) return fail_('BAD_TARGET', 'The target must be an amount in Rs lakh from 0 to 1,00,000. Nothing was changed.');
    t = round_(t, 2);
    var pwErr = checkPassword_(String(req.password || ''), [d]);
    if (pwErr) return pwErr;
    function up(x) { return String(x == null ? '' : x).trim().toUpperCase(); }
    var key = [up(req.division), up(req.sub), up(req.section)];
    if (!key[0] || !key[2]) return fail_('BAD_SECTION', 'The section is not named. Nothing was changed.');
    var ss = SpreadsheetApp.openById(SPREADSHEET_ID), found = null, per = String(req.period || '');
    readRows_(ss, TAB.sections(d)).forEach(function (r) {
      var rp = String(r[0]);
      if (rp.slice(0, 7) !== month || up(r[2]) !== key[0] || up(r[3]) !== key[1] || up(r[4]) !== key[2]) return;
      if (per ? rp === per : (!found || rp > String(found[0]))) found = r;
    });
    if (!found) return fail_('NO_SECTION', 'This section is not in the ' + d + ' figures for ' + month + '. Nothing was changed.');
    var act = Number(found[5]);
    // with no active consumers the target is kept as a fixed amount (a per-consumer amount cannot be worked out)
    var rate = act > 0 ? round_(t * 1e5 / act, 4) : '';
    ensureTargetsTab_(ss);
    var sh = ss.getSheetByName(MT_TAB), n = sh.getLastRow(), vals = n > 1 ? sh.getRange(2, 1, n - 1, 9).getValues() : [], row = -1, old = null, oldSrc = '';
    vals.forEach(function (r, i) {
      var m = r[1] instanceof Date ? Utilities.formatDate(r[1], TZ, 'yyyy-MM') : String(r[1]).trim();
      if (up(r[0]) === d && m === month && /^sec/i.test(String(r[2])) && up(r[4]) === key[0] && up(r[5]) === key[1] && up(r[6]) === key[2]) {
        row = i + 2; old = r[7]; oldSrc = String(r[8] || '');
      }
    });
    var hasDiv = vals.some(function (r) { var m = r[1] instanceof Date ? Utilities.formatDate(r[1], TZ, 'yyyy-MM') : String(r[1]).trim();
      return up(r[0]) === d && m === month && /^div/i.test(String(r[2])) && up(r[4]) === key[0]; });
    var hasFile = vals.some(function (r) { var m = r[1] instanceof Date ? Utilities.formatDate(r[1], TZ, 'yyyy-MM') : String(r[1]).trim();
      return up(r[0]) === d && m === month && /^sec/i.test(String(r[2])) && up(r[4]) === key[0] && !/^edited on the dashboard/i.test(String(r[8] || '')); });
    var none = hasDiv && !hasFile ? 'division share' : 'no section target';
    var first = /^edited on the dashboard/i.test(oldSrc) ? ((oldSrc.match(/\(first: (.*)\)$/) || [])[1] || '') :
      (old === null || old === '' ? none : round_(old, 2) + (oldSrc ? ' from ' + oldSrc : ''));
    var stamp = Utilities.formatDate(new Date(), TZ, 'dd-MM-yyyy HH:mm');
    var vals2 = [d, month, 'Section', String(found[1]), String(found[2]), String(found[3]), String(found[4]), t,
      'Edited on the dashboard ' + stamp + ': ' + (act > 0 ? 'Rs ' + round_(rate, 2) + ' per consumer x ' + act + ' active consumers on ' + found[0] : 'fixed Rs ' + t + ' lakh (no active consumers on ' + found[0] + ')') + (first ? ' (first: ' + first + ')' : ''), rate];
    var at = row > 0 ? row : sh.getLastRow() + 1;
    sh.getRange(at, 1, 1, 7).setNumberFormat('@');
    if (String(sh.getRange(1, 10).getValue()) === '') sh.getRange(1, 10).setValue(MT_HEAD[9]).setFontWeight('bold');
    sh.getRange(at, 1, 1, 10).setValues([vals2]);
    sh.getRange(at, 8).setNumberFormat('#,##0.00');
    sh.getRange(at, 10).setNumberFormat('#,##0.00');
    logUpload_('TARGET EDITED', d, month, '', '', '', String(found[4]) + ' (' + found[3] + ', ' + found[2] + '): ' +
      (old === null || old === '' ? none : round_(old, 2)) + ' -> ' + t + ' Rs lakh (' + (act > 0 ? 'Rs ' + round_(rate, 2) + ' per consumer' : 'fixed') + ')', 'dashboard', '');
    return { ok: true, message: act > 0 ? 'Target of ' + found[4] + ' saved: Rs ' + round_(rate, 2) + ' per active consumer (Rs ' + t + ' lakh with ' + act + ' consumers).' :
      'Target of ' + found[4] + ' saved as a fixed Rs ' + t + ' lakh (no active consumers today).' };
  } catch (err) {
    return fail_('WRITE_FAILED', 'The target could not be saved (' + String(err && err.message || err).slice(0, 120) + '). Nothing was changed.');
  } finally {
    lock.releaseLock();
  }
}

function ensureTargetsTab_(ss) {
  ss = ss || SpreadsheetApp.openById(SPREADSHEET_ID);
  if (ss.getSheetByName(MT_TAB)) return false;
  var sh = ss.insertSheet(MT_TAB);
  sh.getRange(1, 1, 1, MT_HEAD.length).setValues([MT_HEAD]).setFontWeight('bold');
  sh.getRange(2, 2, 2000, 1).setNumberFormat('@');
  sh.setFrozenRows(1);
  return true;
}

function readColumn_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); });
}

function cachePut_(cache, key, obj) {
  try {
    var s = JSON.stringify(obj), size = 90000, n = Math.ceil(s.length / size), m = {};
    if (n > 20) return;
    for (var i = 0; i < n; i++) m[key + '_' + i] = s.substr(i * size, size);
    m[key + '_n'] = String(n);
    cache.putAll(m, 21600);
  } catch (e) { }
}

function cacheGet_(cache, key) {
  try {
    var n = Number(cache.get(key + '_n') || 0);
    if (!n) return null;
    var keys = []; for (var i = 0; i < n; i++) keys.push(key + '_' + i);
    var got = cache.getAll(keys), s = '';
    for (var j = 0; j < n; j++) { if (got[keys[j]] == null) return null; s += got[keys[j]]; }
    return JSON.parse(s);
  } catch (e) { return null; }
}

/* ------------------------------------------------------------------ */
/* Settings for the browser upload page                                */
/* ------------------------------------------------------------------ */
/** Settings, master list, targets and aliases. Same access rule as the dashboard. */
function getConfig_(code) {
  try {
    var allowed = allowedDiscoms_(code);
    if (!allowed) return { ok: false, code: 'NEED_CODE', message: 'An access code is needed.' };
    var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    ensureConfigTabs_(ss);
    var settings = {};
    readRows_(ss, CFG.settings.name).forEach(function (r) {
      var k = String(r[0] || '').trim().toLowerCase();
      if (k) settings[k] = String(r[1] === null || r[1] === undefined ? '' : r[1]).trim();
    });
    function mine(r) { var d = String(r[0] || '').trim().toUpperCase(); return !d || allowed.indexOf(d) >= 0; }
    function txt(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v === null || v === undefined ? '' : v).trim(); }
    var master = readRows_(ss, CFG.master.name).filter(mine).map(function (r) { return [txt(r[0]), txt(r[1]), txt(r[2]), txt(r[3]), txt(r[4])]; })
      .filter(function (r) { return r[0] && r[2]; });
    var targets = readRows_(ss, CFG.targets.name).filter(mine).map(function (r) {
      var m = r[3] instanceof Date ? Utilities.formatDate(r[3], TZ, 'yyyy-MM') : txt(r[3]);
      return [txt(r[0]), txt(r[1]), txt(r[2]), m, r[4] === '' ? '' : r[4]];
    }).filter(function (r) { return r[0] && r[2] && r[4] !== ''; });
    var aliases = readRows_(ss, CFG.aliases.name).filter(mine).map(function (r) { return [txt(r[0]), txt(r[1]), txt(r[2]), txt(r[3])]; })
      .filter(function (r) { return r[2] && r[3]; });
    return { ok: true, version: CONFIG_VERSION, settings: settings, master: master, targets: targets, aliases: aliases, discoms: allowed,
      readAt: Utilities.formatDate(new Date(), TZ, 'dd-MM-yyyy HH:mm') };
  } catch (err) {
    return { ok: false, code: 'CONFIG_FAILED', message: 'The settings could not be read.' };
  }
}

/** Creates any missing settings tab (with headings; Config_Settings also gets the default values). */
function ensureConfigTabs_(ss) {
  ss = ss || SpreadsheetApp.openById(SPREADSHEET_ID);
  var made = [];
  Object.keys(CFG).forEach(function (k) {
    var c = CFG[k];
    if (ss.getSheetByName(c.name)) return;
    var sh = ss.insertSheet(c.name);
    sh.getRange(1, 1, 1, c.head.length).setValues([c.head]).setFontWeight('bold');
    sh.setFrozenRows(1);
    if (k === 'settings') sh.getRange(2, 1, CFG_DEFAULTS.length, 3).setNumberFormat('@').setValues(CFG_DEFAULTS);
    if (k === 'targets') sh.getRange(2, 4, 1000, 1).setNumberFormat('@');
    made.push(c.name);
  });
  return made;
}

/** After a good upload: offices not yet in Config_Master are added (marked with the upload date). */
function learnMaster_(p) {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  ensureConfigTabs_(ss);
  var sh = ss.getSheetByName(CFG.master.name), have = {};
  readRows_(ss, CFG.master.name).forEach(function (r) {
    have[[r[0], r[2], r[3], r[4]].map(function (x) { return String(x).trim().toUpperCase(); }).join('|')] = 1;
  });
  var add = [], stamp = 'upload ' + p.period.split('-').reverse().join('-');
  Object.keys(p.discoms).forEach(function (d) {
    p.discoms[d].sections.forEach(function (r) {
      if (r[0] === 'NOT MAPPED') return;
      var k = [d, r[1], r[2], r[3]].join('|');
      if (have[k]) return;
      have[k] = 1;
      add.push([d, r[0], r[1], r[2], r[3], stamp]);
    });
  });
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, 6).setNumberFormat('@').setValues(add);
  return add.length;
}

function createSettingsTabs() {
  var made = ensureConfigTabs_();
  if (ensureTargetsTab_()) made.push(MT_TAB);
  var t = made.length ? 'Created: ' + made.join(', ') + '.' : 'All settings tabs are already there.';
  try { SpreadsheetApp.getUi().alert(t); } catch (e) { Logger.log(t); }
}

/* ------------------------------------------------------------------ */
/* Officer names (copied once a week from the HR and Master sheets)    */
/* ------------------------------------------------------------------ */
var OFF_TAB = 'Officers';
var OFF_HEAD = ['Level', 'DISCOM', 'Master ID', 'Division ID', 'Circle ID', 'Name keys', 'Name', 'District', 'Officer', 'Charge', 'Since', 'From', 'Updated', 'Revenue officer', 'Revenue charge', 'Revenue since'];
var OFF_SOURCES = { hr: '1exxTr0e4LErCmuRSrRD0_1J25zVHPoK1shOcoPPJCSk', master: '1SEZbKHGZhO8Yc5A-6wvomph_fbmuagYvLcQhSwDhjXU' };   // Script Properties OFF_HR_ID / OFF_MASTER_ID override

function offKey_(s) { return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function offCanon_(s) {
  var x = String(s == null ? '' : s).toUpperCase().replace(/URBAN/g, 'U').replace(/RURAL/g, 'R').replace(/[^A-Z0-9]/g, '');
  return x.replace(/(U|R|E|W)(III|II|I)$/, function (m, a, b) { return a + { I: '1', II: '2', III: '3' }[b]; });
}
function offKeys_(r, cols) {
  var o = {};
  cols.forEach(function (c) { String(r[c] == null ? '' : r[c]).split('|').forEach(function (p) { var a = offKey_(p), b = offCanon_(p); if (a) o[a] = 1; if (b) o[b] = 1; }); });
  return Object.keys(o);
}
function offTable_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  var v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues(), h = v[0].map(function (x) { return String(x).trim(); });
  return v.slice(1).map(function (r) { var o = {}; h.forEach(function (k, i) { if (k) o[k] = r[i] instanceof Date ? r[i] : String(r[i] == null ? '' : r[i]).trim(); }); return o; })
    .filter(function (o) { return o['Master ID'] || o['Cadre']; });
}
function offDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'dd-MM-yyyy');
  var m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[3] + '-' + m[2] + '-' + m[1];
  m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (m) return ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) + '-' + m[3];   // HR dates are month/day/year
  return String(v || '');
}

/** Reads the HR and Master sheets and rewrites the Officers tab. Also keeps a weekly run in place. */
function refreshOfficers() {
  var props = PropertiesService.getScriptProperties();
  var hrSS = SpreadsheetApp.openById(props.getProperty('OFF_HR_ID') || OFF_SOURCES.hr);
  var ms = SpreadsheetApp.openById(props.getProperty('OFF_MASTER_ID') || OFF_SOURCES.master);
  var C = offTable_(ms, 'Circle'), D = offTable_(ms, 'Division'), SD = offTable_(ms, 'Subdivision'), SE = offTable_(ms, 'Section');
  if (!C.length || !D.length || !SD.length || !SE.length) throw new Error('The Master sheet is missing its Circle, Division, Subdivision or Section list.');
  var allNames = ['Name in HR', 'Standard Name', 'Name in Revenue', 'All variants', 'Name in Outage', 'Name in 1912', 'Name in Contacts'];
  var cirIx = {}, divIx = {}, sdIx = {}, seIx = {}, seBy = {}, sdByDiv = {}, seByDiv = {};
  C.forEach(function (r) { offKeys_(r, allNames).forEach(function (k) { if (!cirIx[r.Discom + '|' + k]) cirIx[r.Discom + '|' + k] = r['Master ID']; }); });
  D.forEach(function (r) { offKeys_(r, allNames).forEach(function (k) { if (!divIx[r.Discom + '|' + k]) divIx[r.Discom + '|' + k] = r['Master ID']; }); });
  SD.forEach(function (r) {
    var ks = offKeys_(r, ['Name in HR', 'Standard Name', 'Name in Revenue', 'Name in Outage', 'Name in 1912']);
    var c = offKey_(String(r['Name in Contacts'] || '').replace(/^(ESD|ESSD|ESS|ESC)\s+/i, '')); if (c) ks.push(c);
    ks.forEach(function (k) { if (!sdIx[r['Division ID'] + '|' + k]) sdIx[r['Division ID'] + '|' + k] = r['Master ID']; });
    (sdByDiv[r['Division ID']] = sdByDiv[r['Division ID']] || []).push(r);
  });
  SE.forEach(function (r) {
    seBy[r['Master ID']] = r;
    offKeys_(r, ['Name in HR', 'Standard Name', 'Name in Revenue', 'Name in 1912']).forEach(function (k) { if (!seIx[r['Division ID'] + '|' + k]) seIx[r['Division ID'] + '|' + k] = r['Master ID']; });
    (seByDiv[r['Division ID']] = seByDiv[r['Division ID']] || []).push(r);
  });
  var closed = function (r) { return /^(Closed|Merged)/i.test(String(r.Status || '')); };

  // current holders from the HR posts
  var held = {}, seen = { C: 0, D: 0, S: 0, E: 0, DR: 0, SR: 0 }, lost = { C: 0, D: 0, S: 0, E: 0, DR: 0, SR: 0 };
  [['Posts SBPDCL', 'SBPDCL'], ['Posts NBPDCL', 'NBPDCL']].forEach(function (t) {
    offTable_(hrSS, t[0]).forEach(function (r) {
      var cad = r.Cadre, ut = String(r['Unit Type'] || ''), pt = String(r['Post Title'] || ''), kind = '';
      if (cad === 'ESE' && /^Electric Supply Circle/.test(ut) && /^ESE( \(Supply\)|\s+[A-Z])/.test(pt)) kind = 'C';
      else if (cad === 'EEE' && /^Electric Supply Division/.test(ut) && /^EEE\s*(,|$)/.test(pt)) kind = 'D';
      else if (cad === 'AEE' && /^Electric Supply Division/.test(ut) && /^AEE \(Supply\)/.test(pt)) kind = 'S';
      else if (cad === 'JEE' && /^Electric Supply Section/.test(ut) && /^JEE \(Supply\)/.test(pt)) kind = 'E';
      else if (cad === 'AEE' && /^Electric Supply Division/.test(ut) && /^AEE\s*\(\s*Revenue\s*\)/i.test(pt)) kind = 'DR';   // AEE (Revenue) / RO of the division
      else if (cad === 'JEE' && /\(Revenue\)/i.test(ut) && /^JEE\s*\(\s*Revenue\s*\)/i.test(pt)) kind = 'SR';         // JEE (Revenue) of the sub division
      if (!kind) return;
      seen[kind]++;
      var id = '', dv = '';
      if (kind === 'C') id = cirIx[t[1] + '|' + offKey_(r.Circle)] || cirIx[t[1] + '|' + offCanon_(r.Circle)] || '';
      else {
        dv = divIx[t[1] + '|' + offKey_(r.Division)] || divIx[t[1] + '|' + offCanon_(r.Division)] || '';
        if (dv && (kind === 'D' || kind === 'DR')) id = dv;
        else if (dv && kind === 'SR') {
          var sn = r['Sub-Division'] || String(pt).replace(/^[^,]*,\s*(ESSD\s+)?/i, '');
          id = sdIx[dv + '|' + offKey_(sn)] || '';
          if (!id && offKey_(sn).length >= 4) { var c3 = {}; (sdByDiv[dv] || []).forEach(function (x) {
            if (offKeys_(x, ['Name in HR', 'Standard Name', 'Name in Revenue']).some(function (n) { var k = offKey_(sn); return n.length >= 4 && (n.indexOf(k) >= 0 || k.indexOf(n) >= 0); })) c3[x['Master ID']] = 1; });
            if (Object.keys(c3).length === 1) id = Object.keys(c3)[0]; }
        }
        else if (dv && kind === 'S') {
          id = sdIx[dv + '|' + offKey_(r['Sub-Division'])] || '';
          if (!id && r['Employee ID']) { var a = (sdByDiv[dv] || []).filter(function (x) { return x['AEE Emp ID'] === r['Employee ID']; }); if (a.length === 1) id = a[0]['Master ID']; }
        } else if (dv) {
          id = seIx[dv + '|' + offKey_(r.Section)] || '';
          if (!id && r['Employee ID']) { var b = (seByDiv[dv] || []).filter(function (x) { return x['JEE Emp ID'] === r['Employee ID']; }); if (b.length === 1) id = b[0]['Master ID']; }
          if (!id) {
            var hn = offKey_(r.Section), c2 = {};
            if (hn.length >= 4) (seByDiv[dv] || []).forEach(function (x) {
              if (closed(x)) return;
              if (offKeys_(x, ['Name in HR', 'Standard Name', 'Name in Revenue']).some(function (n) { return n.length >= 4 && (n.indexOf(hn) >= 0 || hn.indexOf(n) >= 0); })) c2[x['Master ID']] = 1;
            });
            if (Object.keys(c2).length === 1) id = Object.keys(c2)[0];
          }
        }
      }
      if (!id) { lost[kind]++; return; }
      var hk = (kind === 'DR' || kind === 'SR' ? 'R:' : '') + id;
      (held[hk] = held[hk] || []).push(r);
    });
  });
  var rankOf = function (r) {
    if (String(r['Post Status']) !== 'Filled' || !r['Officer Name (from Employees)']) return 9;
    var c = String(r['Charge Type'] || '');
    return c === 'Regular' || !c ? 0 : /Executive/i.test(c) ? 1 : 2;
  };
  var holder = function (id, fbName) {
    var list = (held[id] || []).slice().sort(function (a, b) { return rankOf(a) - rankOf(b); });
    if (list.length && rankOf(list[0]) < 9) {
      var h = list[0], ch = String(h['Charge Type'] || '');
      return [h['Officer Name (from Employees)'], ch === 'Regular' ? '' : ch, offDate_(h['Holder Since']), 'HR'];
    }
    if (fbName && /vacant/i.test(fbName)) return ['', 'Vacant', '', 'Master'];
    if (fbName) return [fbName, '', '', 'Master'];
    if (list.length) return ['', 'Vacant', '', 'HR'];
    return ['', '', '', ''];
  };
  var holderR = function (id) { var h = holder('R:' + id, ''); return [h[0], h[1], h[2]]; };
  var follow = function (id) {
    var guard = 0;
    while (seBy[id] && guard++ < 10) { var m = String(seBy[id].Status || '').match(/Merged into (SE-[A-Z]{2}-\d+)/); if (!m || !seBy[m[1]]) break; id = m[1]; }
    return id;
  };
  var now = Utilities.formatDate(new Date(), TZ, 'dd-MM-yyyy HH:mm'), out = [];
  var revNames = ['Name in Revenue', 'Standard Name', 'All variants'];
  C.forEach(function (r) { out.push(['Circle', r.Discom, r['Master ID'], '', r['Master ID'], '|' + offKeys_(r, revNames).join('|') + '|', r['Standard Name']].concat([''], holder(r['Master ID'], ''), [now], ['', '', ''])); });
  D.forEach(function (r) { out.push(['Division', r.Discom, r['Master ID'], r['Master ID'], r['Circle ID'], '|' + offKeys_(r, revNames).join('|') + '|', r['Standard Name']].concat([''], holder(r['Master ID'], r['EEE Name']), [now], holderR(r['Master ID']))); });
  SD.forEach(function (r) { out.push(['Sub Division', r.Discom, r['Master ID'], r['Division ID'], r['Circle ID'], '|' + offKeys_(r, ['Name in Revenue', 'Standard Name']).join('|') + '|', r['Standard Name']].concat([''], holder(r['Master ID'], r['AEE Name']), [now], holderR(r['Master ID']))); });
  SE.slice().sort(function (a, b) { return closed(a) - closed(b); }).forEach(function (r) {
    var t = seBy[follow(r['Master ID'])];
    out.push(['Section', r.Discom, r['Master ID'], r['Division ID'], r['Circle ID'], '|' + offKeys_(r, ['Name in Revenue', 'Standard Name']).join('|') + '|', r['Standard Name'], t.District || r.District || '']
      .concat(holder(t['Master ID'], t['JEE Name']), [now], ['', '', '']));
  });
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID), sh = ss.getSheetByName(OFF_TAB) || ss.insertSheet(OFF_TAB);
  var old = sh.getLastRow();
  sh.getRange(1, 1, 1, OFF_HEAD.length).setValues([OFF_HEAD]).setFontWeight('bold');
  sh.setFrozenRows(1);
  sh.getRange(2, 1, out.length, OFF_HEAD.length).setNumberFormat('@').setValues(out);
  if (old > out.length + 1) sh.getRange(out.length + 2, 1, old - out.length - 1, OFF_HEAD.length).setValues(
    Array.apply(null, Array(old - out.length - 1)).map(function () { return OFF_HEAD.map(function () { return ''; }); }));
  props.setProperty('OFF_VERSION', String(Date.now()));
  ensureOfficerTrigger_();
  var msg = 'Officer names updated: ' + out.length + ' offices. Posts not placed: ' + lost.C + ' ESE, ' + lost.D + ' EEE, ' + lost.S + ' AEE, ' + lost.E + ' JEE, ' + lost.DR + ' AEE (Revenue), ' + lost.SR + ' JEE (Revenue).';
  Logger.log(msg);
  return { ok: true, rows: out.length, seen: seen, lost: lost, message: msg };
}

/** One run every Monday morning (created on the first manual run). */
function ensureOfficerTrigger_() {
  try {
    var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'refreshOfficers'; });
    if (!has) ScriptApp.newTrigger('refreshOfficers').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(6).inTimezone(TZ).create();
  } catch (e) { Logger.log('Weekly run not set: ' + e); }
}

function refreshOfficersFromMenu() {
  var r = refreshOfficers();
  try { SpreadsheetApp.getUi().alert(r.message + '\n\nThis now also runs by itself every Monday morning.'); } catch (e) { }
}

/** Officers rows for the dashboard (only the DISCOMs this viewer may see). */
function readOfficers_(ss, allowed) {
  var sh = ss.getSheetByName(OFF_TAB);
  if (!sh || sh.getLastRow() < 2) return null;
  var v = sh.getRange(2, 1, sh.getLastRow() - 1, OFF_HEAD.length).getValues();
  return v.filter(function (r) { return r[0] && allowed.indexOf(String(r[1])) >= 0; })
    .map(function (r) { return [{ Circle: 'C', Division: 'D', 'Sub Division': 'S', Section: 'E' }[String(r[0])] || '', String(r[1]), String(r[2]), String(r[3]), String(r[4]), String(r[5]), String(r[7]), String(r[8]), String(r[9]), offDate_(r[10]), String(r[13] || ''), String(r[14] || '')]; })
    .filter(function (r) { return r[0]; });
}

/* ------------------------------------------------------------------ */
/* Admin (spreadsheet menu)                                            */
/* ------------------------------------------------------------------ */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Revenue Dashboard')
    .addItem('Set upload password', 'showAdmin')
    .addItem('Set dashboard access codes', 'showAdmin')
    .addSeparator()
    .addItem('Unlock uploads now', 'unlockNow')
    .addItem('Remove leftover temporary tabs', 'removeLeftoverTabs')
    .addItem('Create settings tabs (for the browser upload page)', 'createSettingsTabs')
    .addItem('Update officer names now (also runs every Monday)', 'refreshOfficersFromMenu')
    .addToUi();
}

function showAdmin() {
  var h = HtmlService.createHtmlOutputFromFile('Admin').setWidth(460).setHeight(560);
  SpreadsheetApp.getUi().showModalDialog(h, 'Revenue Dashboard - settings');
}

function adminStatus() {
  var p = PropertiesService.getScriptProperties();
  var s = { all: !!p.getProperty('PWD_HASH_ALL'), viewRequired: p.getProperty('VIEW_CODE_REQUIRED') === 'yes', discoms: DISCOMS, own: {} };
  DISCOMS.forEach(function (d) { s.own[d] = !!p.getProperty('PWD_HASH_' + d); });
  s.codes = Object.keys(JSON.parse(p.getProperty('VIEW_CODES') || '{}')).length;
  return s;
}

function adminSetPassword(scope, pw) {
  pw = String(pw || '');
  if (scope !== 'ALL' && DISCOMS.indexOf(scope) < 0) throw new Error('Unknown choice');
  var p = PropertiesService.getScriptProperties();
  if (scope !== 'ALL' && pw === '') {   // remove a DISCOM's own password -> common password applies
    p.deleteProperty('PWD_HASH_' + scope); p.deleteProperty('PWD_SALT_' + scope);
    return scope + ' now uses the common password.';
  }
  if (pw.length < 6) throw new Error('The password must have at least 6 characters.');
  var salt = Utilities.getUuid();
  p.setProperty('PWD_SALT_' + scope, salt);
  p.setProperty('PWD_HASH_' + scope, sha256Hex_(salt + ':' + pw));
  return (scope === 'ALL' ? 'Common upload password' : scope + ' upload password') + ' saved.';
}

function adminSetViewCode(scope, code, required) {
  var p = PropertiesService.getScriptProperties();
  var map = JSON.parse(p.getProperty('VIEW_CODES') || '{}');
  if (code) {
    if (String(code).trim().length < 4) throw new Error('The access code must have at least 4 characters.');
    if (scope !== 'ALL' && DISCOMS.indexOf(scope) < 0) throw new Error('Unknown choice');
    map[sha256Hex_('view:' + String(code).trim())] = scope;
  }
  if (scope === 'CLEAR') map = {};
  p.setProperty('VIEW_CODES', JSON.stringify(map));
  p.setProperty('VIEW_CODE_REQUIRED', required ? 'yes' : 'no');
  bumpVersion_();
  return 'Saved. Access codes in use: ' + Object.keys(map).length + '. Code needed to view: ' + (required ? 'Yes' : 'No') + '.';
}

/** For a script that is NOT attached to the spreadsheet: put the password in Script Property
 *  NEW_UPLOAD_PASSWORD (or NEW_UPLOAD_PASSWORD_SBPDCL ...), run this once; the plain text is deleted. */
function setPasswordFromScriptProperty() {
  var p = PropertiesService.getScriptProperties(), done = [];
  ['ALL'].concat(DISCOMS).forEach(function (d) {
    var k = d === 'ALL' ? 'NEW_UPLOAD_PASSWORD' : 'NEW_UPLOAD_PASSWORD_' + d;
    var v = p.getProperty(k);
    if (v) { adminSetPassword(d, v); p.deleteProperty(k); done.push(d); }
  });
  Logger.log(done.length ? 'Saved for: ' + done.join(', ') : 'Nothing to save.');
}

function unlockNow() {
  var p = PropertiesService.getScriptProperties();
  p.deleteProperty('LOCK_UNTIL'); p.deleteProperty('FAILS');
  try { SpreadsheetApp.getUi().alert('Uploads are unlocked.'); } catch (e) { Logger.log('Uploads are unlocked.'); }
}

function removeLeftoverTabs() {
  cleanupStaging_();
  try { SpreadsheetApp.getUi().alert('Done.'); } catch (e) { }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
function sha256Hex_(s) {
  var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return b.map(function (x) { var v = (x < 0 ? x + 256 : x).toString(16); return v.length === 1 ? '0' + v : v; }).join('');
}
function uniq_(a) { var o = {}, r = []; a.forEach(function (x) { if (!o[x]) { o[x] = 1; r.push(x); } }); return r; }
function round_(x, n) { var m = Math.pow(10, n); return Math.round(Number(x) * m) / m; }
