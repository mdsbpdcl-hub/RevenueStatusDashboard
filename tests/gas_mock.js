// Minimal Apps Script stand-in: runs the real Code.gs against an in-memory spreadsheet (for tests only).
const fs = require('fs'), vm = require('vm'), crypto = require('crypto');
function makeEnv(extra) {
  const props = {}, sheets = [], triggers = [];
  extra = extra || {};   // other spreadsheets by id: {id: {tabName: [[row], ...]}}
  function Sheet(name) {
    this.name = name; this.data = []; this.maxR = 1000; this.maxC = 26; this.protected = false;
  }
  Sheet.prototype = {
    getName() { return this.name; }, setName(n) { if (sheets.some(s => s !== this && s.name === n)) throw new Error('name taken ' + n); this.name = n; return this; },
    getLastRow() { let n = this.data.length; while (n && this.data[n - 1].every(v => v === '' || v === null || v === undefined)) n--; return n; },
    getLastColumn() { return this.data.reduce((m, r) => { let n = r.length; while (n && (r[n - 1] === '' || r[n - 1] == null)) n--; return Math.max(m, n); }, 0); },
    getMaxRows() { return this.maxR; }, getMaxColumns() { return this.maxC; },
    insertColumnsAfter(a, n) { this.maxC += n; }, deleteColumns(a, n) { this.maxC -= n; }, insertRowsAfter(a, n) { this.maxR += n; }, deleteRows(a, n) { this.maxR -= n; },
    setFrozenRows() { }, protect() { const me = this; return { setDescription() { me.protected = true; return this; }, addEditor() { }, removeEditors() { }, getEditors() { return []; }, canDomainEdit() { return false; }, setDomainEdit() { } }; },
    appendRow(r) { this.data[this.getLastRow()] = r.slice(); },
    getRange(r, c, nr, nc) { const sh = this; nr = nr || 1; nc = nc || 1;
      if (r + nr - 1 > sh.maxR) sh.maxR = r + nr - 1;
      return {
        setValues(v) { if (v.length !== nr || v.some(x => x.length !== nc)) throw new Error('size mismatch'); for (let i = 0; i < nr; i++) { sh.data[r - 1 + i] = sh.data[r - 1 + i] || []; for (let j = 0; j < nc; j++) sh.data[r - 1 + i][c - 1 + j] = v[i][j]; } return this; },
        getValues() { const o = []; for (let i = 0; i < nr; i++) { const row = sh.data[r - 1 + i] || []; const x = []; for (let j = 0; j < nc; j++) x.push(row[c - 1 + j] === undefined ? '' : row[c - 1 + j]); o.push(x); } return o; },
        getValue() { const row = sh.data[r - 1] || []; return row[c - 1] === undefined ? '' : row[c - 1]; },
        setValue(v) { sh.data[r - 1] = sh.data[r - 1] || []; sh.data[r - 1][c - 1] = v; return this; },
        setNumberFormat() { return this; }, setFontWeight() { return this; }
      };
    }
  };
  function extraSS(tabs) {
    return { getSheetByName(n) { if (!tabs[n]) return null; const sh = new Sheet(n); sh.data = tabs[n].map(r => r.slice()); sh.maxR = Math.max(1000, sh.data.length); return sh; } };
  }
  const ss = {
    getSheetByName(n) { return sheets.find(s => s.name === n) || null; },
    insertSheet(n) { if (this.getSheetByName(n)) throw new Error('exists ' + n); const s = new Sheet(n); sheets.push(s); return s; },
    getSheets() { return sheets.slice(); }, deleteSheet(s) { const i = sheets.indexOf(s); if (i >= 0) sheets.splice(i, 1); }
  };
  const cacheStore = {};
  const env = {
    SpreadsheetApp: { openById(id) { if (extra[id]) return extraSS(extra[id]); return ss; }, flush() { }, getUi() { throw new Error('no ui'); } },
    PropertiesService: { getScriptProperties() { return { getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; } }; } },
    LockService: { getScriptLock() { return { tryLock() { return true; }, releaseLock() { } }; } },
    CacheService: { getScriptCache() { return { putAll(m) { Object.assign(cacheStore, m); }, get(k) { return cacheStore[k] || null; }, getAll(ks) { const o = {}; ks.forEach(k => { if (k in cacheStore) o[k] = cacheStore[k]; }); return o; } }; } },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' }, getUuid: () => crypto.randomUUID(),
      computeDigest(a, s) { return Array.from(crypto.createHash('sha256').update(s, 'utf8').digest()).map(b => b > 127 ? b - 256 : b); },
      formatDate(d, tz, f) { const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(d).reduce((o, x) => (o[x.type] = x.value, o), {});
        return f.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second); }
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput(t) { return { text: t, setMimeType() { return this; } }; } },
    HtmlService: { XFrameOptionsMode: { DEFAULT: 1 }, createTemplateFromFile() { return { evaluate() { return { setTitle() { return this; }, addMetaTag() { return this; }, setXFrameOptionsMode() { return this; }, html: '<html>dashboard</html>' }; } }; } },
    ScriptApp: { getService() { return { getUrl() { return 'http://localhost:8081/exec'; } }; },
      WeekDay: { MONDAY: 'MONDAY' }, getProjectTriggers() { return triggers.map(t => ({ getHandlerFunction: () => t.fn })); },
      newTrigger(fn) { const t = { fn }; const b = { timeBased() { return b; }, onWeekDay(d) { t.day = d; return b; }, atHour(h) { t.hour = h; return b; }, inTimezone() { return b; }, create() { triggers.push(t); return t; } }; return b; } },
    Session: { getEffectiveUser() { return { getEmail() { return 'owner@example.com'; } }; } },
    Logger: { log() { } }, console
  };
  vm.createContext(env);
  vm.runInContext(fs.readFileSync(__dirname + '/../apps_script/Code.gs', 'utf8'), env);
  env._ss = ss; env._props = props; env._sheets = sheets; env._triggers = triggers;
  return env;
}
module.exports = makeEnv;
