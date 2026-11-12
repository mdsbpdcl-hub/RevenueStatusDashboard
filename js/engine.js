/*
 * Revenue Collection Report - engine (browser and Node)
 * =====================================================
 * Same rules as the desktop app (revenue_report_app.py v1.5):
 * reads the Billing & Collection Monitoring and Source-wise Collection
 * reports (.xlsx or .csv, with or without heading row), checks them,
 * works out the figures, writes the Excel report and builds the upload
 * for the dashboard web app.
 *
 * No libraries. Uses DecompressionStream / CompressionStream (deflate-raw)
 * and crypto.subtle, available in current Chrome, Edge, Firefox, Safari and Node 18+.
 * The files never leave the computer: they are read here, in the browser.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RevenueEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var APP_VERSION = 'web-1.0';
  var PASS = 'PASS', WARN = 'WARN', FAIL = 'FAIL', INFO = 'INFO';

  /* ================================================================== */
  /* Small helpers                                                      */
  /* ================================================================== */
  function normHeader(text) {
    if (text === null || text === undefined) return '';
    return String(text).trim().toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
  }
  function normName(text) {
    if (text === null || text === undefined) return '';
    return String(text).split(/\s+/).filter(Boolean).join(' ').toUpperCase();
  }
  function splitList(text, sep) {
    return String(text === null || text === undefined ? '' : text).split(sep || ',').map(function (x) { return x.trim(); }).filter(Boolean);
  }
  function isEmpty(v) { return v === null || v === undefined || (typeof v === 'string' && v.trim() === ''); }
  function basename(p) { return String(p || '').split(/[\\/]/).pop(); }

  function NumberError(v) { this.value = v; }
  var NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
  var BLANKS = { '': 1, '-': 1, '--': 1, 'NA': 1, 'N/A': 1, 'na': 1, 'n/a': 1, 'nil': 1, 'Nil': 1, 'NIL': 1 };
  /** returns [number, wasBlank]; throws NumberError for text that is not a number */
  function parseNumber(value) {
    if (value === null || value === undefined) return [0, true];
    if (typeof value === 'boolean') throw new NumberError(value);
    if (typeof value === 'number') { if (!isFinite(value)) return [0, true]; return [value, false]; }
    var s = String(value).trim();
    if (BLANKS[s]) return [0, true];
    var neg = false;
    if (s.charAt(0) === '(' && s.charAt(s.length - 1) === ')') { neg = true; s = s.slice(1, -1); }
    s = s.replace(/,/g, '').replace(/₹/g, '').replace(/ /g, '');
    s = s.replace(/^(rs\.?|inr)/i, '');
    if (!NUM_RE.test(s)) throw new NumberError(value);
    var n = parseFloat(s);
    if (!isFinite(n)) throw new NumberError(value);
    return [neg ? -n : n, false];
  }
  function safeDiv(a, b) {
    if (b === null || b === undefined || b === 0 || a === null || a === undefined) return null;
    var r = a / b;
    return isFinite(r) ? r : null;
  }
  function fmtNum(x, nd) {
    if (nd === undefined) nd = 2;
    if (x === null || x === undefined) return '-';
    return Number(x).toLocaleString('en-US', { minimumFractionDigits: nd, maximumFractionDigits: nd });
  }
  /** round like Python's round(): the exact binary value decides (toFixed works on it too) */
  function pyRound(x, nd) {
    nd = nd || 0;
    if (!isFinite(x) || x === 0) return x;
    var r = parseFloat(x.toFixed(nd));           // correct for every value that is not an exact half
    var exact = Math.abs(x).toFixed(Math.min(100, nd + 60));
    var tail = exact.slice(exact.length - 60);
    if (tail.charAt(0) === '5' && /^50*$/.test(tail)) {   // exact half: Python rounds to even
      var head = exact.slice(0, exact.length - 60).replace(/\.$/, ''), lastDigit = +head.charAt(head.length - 1);
      var down = parseFloat(head), up = parseFloat((Math.abs(r)).toFixed(nd));
      var pick = (lastDigit % 2 === 0) ? down : up;
      if (pick === down && Math.abs(r) !== down) r = Math.sign(x) * down;
      else if (pick === up) r = Math.sign(x) * up;
    }
    return r === 0 ? 0 : r;
  }
  function signed2(x) { return (x >= 0 ? '+' : '') + x.toFixed(2); }
  function sum(arr, fn) { var s = 0; for (var i = 0; i < arr.length; i++) s += fn ? fn(arr[i]) : arr[i]; return s; }
  function uniqSorted(arr) { return Array.from(new Set(arr)).sort(); }
  function titleCase(s) { return s.replace(/\b\w/g, function (c) { return c.toUpperCase(); }); }

  /* ----- dates: kept as 'YYYY-MM-DD' strings -------------------------- */
  var MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  var MONTHS_FULL = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isoOf(y, m, d) {
    var dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return y + '-' + pad2(m) + '-' + pad2(d);
  }
  function serialToIso(n) {
    var dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000);
    return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
  }
  /** strptime for %d %m %Y %y %b %B and literal characters */
  function strptime(s, fmt) {
    var re = '', fields = [];
    for (var i = 0; i < fmt.length; i++) {
      var ch = fmt.charAt(i);
      if (ch === '%' && i + 1 < fmt.length) {
        var t = fmt.charAt(++i);
        if (t === 'd' || t === 'm') { re += '(\\d{1,2})'; fields.push(t); }
        else if (t === 'Y') { re += '(\\d{4})'; fields.push(t); }
        else if (t === 'y') { re += '(\\d{2})'; fields.push(t); }
        else if (t === 'b') { re += '([A-Za-z]{3})'; fields.push(t); }
        else if (t === 'B') { re += '([A-Za-z]+)'; fields.push(t); }
        else re += t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      } else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    var m = new RegExp('^' + re + '$').exec(s);
    if (!m) return null;
    var y = null, mo = null, d = null;
    for (var j = 0; j < fields.length; j++) {
      var v = m[j + 1];
      if (fields[j] === 'd') d = +v;
      else if (fields[j] === 'm') mo = +v;
      else if (fields[j] === 'Y') y = +v;
      else if (fields[j] === 'y') y = 2000 + (+v) - (+v >= 69 ? 100 : 0);
      else if (fields[j] === 'b') { mo = MONTHS.indexOf(v.toLowerCase()) + 1; if (!mo) return null; }
      else if (fields[j] === 'B') { mo = MONTHS_FULL.indexOf(v.toLowerCase()) + 1; if (!mo) return null; }
    }
    if (y === null || mo === null || d === null) return null;
    return isoOf(y, mo, d);
  }
  function parseDate(value, formats) {
    if (value === null || value === undefined) return null;
    if (value instanceof Date) return isoOf(value.getFullYear(), value.getMonth() + 1, value.getDate());
    if (typeof value === 'number') return (value > 20000 && value < 80000) ? serialToIso(value) : null;
    var s = String(value).trim();
    if (!s) return null;
    var s1 = /^\d{4}-\d{2}-\d{2}[ T]/.test(s) ? s.split(/[ T]/)[0] : s;
    for (var i = 0; i < formats.length; i++) { var r = strptime(s1, formats[i]); if (r) return r; }
    if (NUM_RE.test(s)) { var n = parseFloat(s); if (n > 20000 && n < 80000) return serialToIso(n); }
    return null;
  }
  function dmy(iso) { var p = iso.split('-'); return p[2] + '-' + p[1] + '-' + p[0]; }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }

  /* ----- bytes ------------------------------------------------------- */
  async function sha256Hex(bytes) {
    var c = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto : (typeof require === 'function' ? require('crypto').webcrypto : null);
    var buf = await c.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(buf)).map(function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
  }
  async function streamBytes(bytes, stream) {
    var blob = new Blob([bytes]);
    var out = blob.stream().pipeThrough(stream);
    var ab = await new Response(out).arrayBuffer();
    return new Uint8Array(ab);
  }
  function inflateRaw(bytes) { return streamBytes(bytes, new DecompressionStream('deflate-raw')); }
  function deflateRaw(bytes) { return streamBytes(bytes, new CompressionStream('deflate-raw')); }
  var utf8 = new TextEncoder();
  function decodeUtf8(b) { return new TextDecoder('utf-8').decode(b); }

  /* ================================================================== */
  /* ZIP read / write                                                   */
  /* ================================================================== */
  function BadZip(msg) { this.message = msg; }
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
  function readZipDirectory(b) {
    var eocd = -1;
    for (var i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) { eocd = i; break; }
    }
    if (eocd < 0) throw new BadZip('The Excel file is damaged and cannot be read');
    var count = u16(b, eocd + 10), off = u32(b, eocd + 16), entries = {};
    for (var k = 0; k < count; k++) {
      if (u32(b, off) !== 0x02014b50) throw new BadZip('The Excel file is damaged and cannot be read');
      var method = u16(b, off + 10), csize = u32(b, off + 20), nlen = u16(b, off + 28), xlen = u16(b, off + 30), clen = u16(b, off + 32);
      var local = u32(b, off + 42);
      var name = decodeUtf8(b.subarray(off + 46, off + 46 + nlen));
      entries[name] = { method: method, csize: csize, local: local };
      off += 46 + nlen + xlen + clen;
    }
    return entries;
  }
  async function zipEntry(b, e) {
    if (u32(b, e.local) !== 0x04034b50) throw new BadZip('The Excel file is damaged and cannot be read');
    var nlen = u16(b, e.local + 26), xlen = u16(b, e.local + 28);
    var start = e.local + 30 + nlen + xlen, data = b.subarray(start, start + e.csize);
    if (data.length < e.csize) throw new BadZip('The Excel file is damaged and cannot be read');
    if (e.method === 0) return data;
    if (e.method === 8) {
      try { return await inflateRaw(data); } catch (err) { throw new BadZip('The Excel file is damaged and cannot be read'); }
    }
    throw new BadZip('The Excel file uses a packing method that cannot be read');
  }
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; }
    return t;
  })();
  function crc32(b) { var c = 0xFFFFFFFF; for (var i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  /** files: [{name, data(string|Uint8Array)}] -> Uint8Array zip (deflated) */
  async function makeZip(files) {
    var parts = [], central = [], offset = 0;
    var now = new Date(), dtime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
    var ddate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
    for (var i = 0; i < files.length; i++) {
      var f = files[i], raw = typeof f.data === 'string' ? utf8.encode(f.data) : f.data;
      var comp = await deflateRaw(raw), crc = crc32(raw), nameB = utf8.encode(f.name);
      var lh = new Uint8Array(30 + nameB.length), dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true); dv.setUint16(8, 8, true);
      dv.setUint16(10, dtime, true); dv.setUint16(12, ddate, true); dv.setUint32(14, crc, true);
      dv.setUint32(18, comp.length, true); dv.setUint32(22, raw.length, true); dv.setUint16(26, nameB.length, true); dv.setUint16(28, 0, true);
      lh.set(nameB, 30);
      var ch = new Uint8Array(46 + nameB.length), cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true); cv.setUint16(10, 8, true);
      cv.setUint16(12, dtime, true); cv.setUint16(14, ddate, true); cv.setUint32(16, crc, true); cv.setUint32(20, comp.length, true);
      cv.setUint32(24, raw.length, true); cv.setUint16(28, nameB.length, true); cv.setUint32(42, offset, true);
      ch.set(nameB, 46);
      parts.push(lh, comp); central.push(ch);
      offset += lh.length + comp.length;
    }
    var csize = sum(central, function (c) { return c.length; });
    var end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, csize, true); ev.setUint32(16, offset, true);
    var all = parts.concat(central, [end]), total = sum(all, function (p) { return p.length; });
    var out = new Uint8Array(total), pos = 0;
    all.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }

  /* ================================================================== */
  /* File readers                                                       */
  /* ================================================================== */
  function xmlDecode(s) {
    if (s.indexOf('&') < 0) return s;
    return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, function (m, e) {
      if (e === 'amp') return '&'; if (e === 'lt') return '<'; if (e === 'gt') return '>'; if (e === 'quot') return '"'; if (e === 'apos') return "'";
      if (e.charAt(1) === 'x') return String.fromCodePoint(parseInt(e.slice(2), 16));
      return String.fromCodePoint(parseInt(e.slice(1), 10));
    });
  }
  function attr(attrs, name) {
    var m = new RegExp('(?:^|\\s)' + name + '="([^"]*)"').exec(attrs);
    return m ? xmlDecode(m[1]) : null;
  }
  function textOfTs(xml) {
    var out = '', re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g, m;
    while ((m = re.exec(xml))) out += m[1] ? xmlDecode(m[1]) : '';
    return out;
  }
  function colIndex(ref) {
    var n = 0;
    for (var i = 0; i < ref.length; i++) {
      var c = ref.charCodeAt(i);
      if (c >= 65 && c <= 90) n = n * 26 + (c - 64); else if (c >= 97 && c <= 122) n = n * 26 + (c - 96); else break;
    }
    return n - 1;
  }
  async function readXlsxRows(bytes) {
    var dir = readZipDirectory(bytes), names = Object.keys(dir);
    var shared = [];
    if (dir['xl/sharedStrings.xml']) {
      var ss = decodeUtf8(await zipEntry(bytes, dir['xl/sharedStrings.xml']));
      var re = /<si>([\s\S]*?)<\/si>|<si\/>/g, m;
      while ((m = re.exec(ss))) shared.push(m[1] ? textOfTs(m[1]) : '');
    }
    var sheetPath = null;
    if (dir['xl/workbook.xml'] && dir['xl/_rels/workbook.xml.rels']) {
      var wb = decodeUtf8(await zipEntry(bytes, dir['xl/workbook.xml']));
      var rels = decodeUtf8(await zipEntry(bytes, dir['xl/_rels/workbook.xml.rels']));
      var sm = /<sheet\b([^>]*)\/?>/.exec(wb);
      if (sm) {
        var rid = attr(sm[1], 'r:id'), rmap = {}, rr = /<Relationship\b([^>]*)\/?>/g, rm;
        while ((rm = rr.exec(rels))) rmap[attr(rm[1], 'Id')] = attr(rm[1], 'Target');
        var tgt = rmap[rid] || '';
        sheetPath = tgt.charAt(0) === '/' ? tgt.slice(1) : (tgt.indexOf('xl/') === 0 ? tgt : 'xl/' + tgt);
      }
    }
    if (!sheetPath || !dir[sheetPath]) {
      var cands = names.filter(function (n) { return n.indexOf('xl/worksheets/sheet') === 0 && /\.xml$/.test(n); }).sort();
      if (!cands.length) throw new Error('No worksheet found inside the Excel file');
      sheetPath = cands[0];
    }
    var xml = decodeUtf8(await zipEntry(bytes, dir[sheetPath]));
    var rows = [], rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, r, curR = 0;
    var cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    while ((r = rowRe.exec(xml))) {
      var rattr = attr(r[1], 'r');
      curR = rattr ? parseInt(rattr, 10) : curR + 1;
      var vals = [], body = r[2] || '', c, maxCi = -1;
      cellRe.lastIndex = 0;
      while ((c = cellRe.exec(body))) {
        var ref = attr(c[1], 'r'), t = attr(c[1], 't'), inner = c[2] || '';
        var ci = ref ? colIndex(ref) : maxCi + 1, v = null;
        if (t === 'inlineStr') {
          var is = /<is>([\s\S]*?)<\/is>/.exec(inner);
          v = is ? textOfTs(is[1]) : '';
        } else {
          var vm = /<v>([\s\S]*?)<\/v>/.exec(inner), raw = vm ? xmlDecode(vm[1]) : null;
          if (raw === null) v = null;
          else if (t === 's') { var idx = parseInt(raw, 10); v = (idx >= 0 && idx < shared.length) ? shared[idx] : raw; }
          else if (t === 'str' || t === 'e' || t === 'b') v = raw;
          else { v = NUM_RE.test(raw.trim()) ? parseFloat(raw) : raw; }
        }
        vals[ci] = v;
        if (ci > maxCi) maxCi = ci;
      }
      var arr = [];
      for (var k = 0; k <= maxCi; k++) arr.push(vals[k] === undefined ? null : vals[k]);
      rows.push([curR, arr]);
    }
    return rows;
  }
  function decodeText(bytes) {
    var b = bytes;
    try {
      var s = new TextDecoder('utf-8', { fatal: true }).decode(b);
      return s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s;
    } catch (e) {
      return new TextDecoder('windows-1252').decode(b);
    }
  }
  function sniffDelimiter(sample) {
    var lines = sample.split(/\r\n|\n|\r/).filter(function (l) { return l.trim(); }).slice(0, 25);
    var best = ',', bestScore = -1, order = [',', '\t', ';', '|'];
    order.forEach(function (d) {
      var counts = lines.map(function (l) { var q = false, n = 0; for (var i = 0; i < l.length; i++) { var ch = l.charAt(i); if (ch === '"') q = !q; else if (ch === d && !q) n++; } return n; });
      var freq = {}; counts.forEach(function (n) { if (n > 0) freq[n] = (freq[n] || 0) + 1; });
      var mode = 0, mc = 0; Object.keys(freq).forEach(function (k) { if (freq[k] > mc) { mc = freq[k]; mode = +k; } });
      if (mode > 0 && mc > bestScore) { bestScore = mc; best = d; }
    });
    return best;
  }
  function parseCsv(text, delim) {
    var rows = [], row = [], field = '', q = false, i = 0, n = text.length, any = false;
    while (i < n) {
      var ch = text.charAt(i);
      if (q) {
        if (ch === '"') { if (text.charAt(i + 1) === '"') { field += '"'; i += 2; continue; } q = false; i++; continue; }
        field += ch; i++; continue;
      }
      if (ch === '"' && field === '') { q = true; any = true; i++; continue; }
      if (ch === delim) { row.push(field); field = ''; any = true; i++; continue; }
      if (ch === '\r' || ch === '\n') {
        row.push(field); rows.push(row); row = []; field = ''; any = false;
        if (ch === '\r' && text.charAt(i + 1) === '\n') i++;
        i++; continue;
      }
      field += ch; any = true; i++;
    }
    if (any || field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
  }
  function readCsvRows(bytes) {
    var text = decodeText(bytes), delim = sniffDelimiter(text.slice(0, 65536));
    return parseCsv(text, delim).map(function (r, i) { return [i + 1, r.length === 1 && r[0] === '' ? [] : r]; });
  }
  async function fileRows(name, bytes) {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readXlsxRows(bytes);
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0)
      throw new Error('This is an old Excel 97-2003 (.xls) file. Open it in Excel and save it as .xlsx or .csv, then choose it again.');
    if (/\.(xlsx|xlsm)$/i.test(name)) throw new Error('The file is named .xlsx but is not a real Excel file (it may be damaged or a web page).');
    return readCsvRows(bytes);
  }

  /* ================================================================== */
  /* Settings (column rules from the mapping file, values from the Sheet) */
  /* ================================================================== */
  function parseIni(text) {
    var out = {}, sec = null;
    String(text).split(/\r\n|\n|\r/).forEach(function (line) {
      var t = line.trim();
      if (!t || t.charAt(0) === '#' || t.charAt(0) === ';') return;
      var m = /^\[(.+)\]$/.exec(t);
      if (m) { sec = m[1].trim(); out[sec] = out[sec] || {}; return; }
      var i = t.search(/[=:]/);
      if (i < 0 || !sec) return;
      out[sec][t.slice(0, i).trim().toLowerCase()] = t.slice(i + 1).trim();
    });
    return out;
  }
  var UNIT_TO_LAKH = { rupees: 1e-5, rs: 1e-5, thousand: 1e-2, lakh: 1, lakhs: 1, crore: 100 };
  var LOOSE_DROP = { rs: 1, 'in': 1, lakh: 1, lakhs: 1, lac: 1, lacs: 1, rupees: 1, rupee: 1, inr: 1, total: 1, no: 1, nos: 1, of: 1, the: 1, number: 1, count: 1, amt: 1, amount: 1, s: 1 };
  function looseKey(text) {
    if (text === null || text === undefined) return '';
    return String(text).toLowerCase().replace(/&/g, ' and ').split(/[^a-z0-9]+/).map(function (w) {
      if (!w || LOOSE_DROP[w]) return '';
      if (w.length > 3 && /s$/.test(w) && !/ss$/.test(w)) w = w.slice(0, -1);
      return w;
    }).join('');
  }
  function makeProfile(key, ini) {
    var sec = ini[key];
    if (!sec) throw new Error('Column rules have no [' + key + '] part');
    var p = { key: key, title: sec.title || key, required: splitList(sec.required), optional: splitList(sec.optional),
      textFields: new Set(splitList(sec.text_fields)), dateFields: new Set(splitList(sec.date_fields)),
      countFields: splitList(sec.count_fields), unitFields: splitList(sec.unit_fields), amountFields: splitList(sec.amount_fields),
      scale: {}, totalWords: splitList(sec.total_row_words).map(normHeader), headerlessOrder: splitList(sec.headerless_order),
      aliases: {}, loose: {}, fieldOrder: [] };
    p.numericFields = p.countFields.concat(p.unitFields, p.amountFields);
    splitList(sec.units).forEach(function (part) {
      var i = part.indexOf(':');
      if (i < 0) return;
      var f = part.slice(0, i).trim(), u = part.slice(i + 1).trim().toLowerCase();
      if (!(u in UNIT_TO_LAKH)) throw new Error('Unknown unit ' + u + ' in column rules [' + key + ']');
      p.scale[f] = UNIT_TO_LAKH[u];
    });
    var names = ini[key + '.names'] || {};
    p.required.concat(p.optional).forEach(function (field) {
      var raw = names[field] !== undefined ? names[field] : field;
      var al = String(raw).split('|').filter(function (a) { return a.trim(); }).map(normHeader);
      al.push(normHeader(field));
      p.aliases[field] = Array.from(new Set(al));
      if (p.fieldOrder.indexOf(field) < 0) p.fieldOrder.push(field);
      var ks = new Set(String(raw).split('|').filter(function (a) { return a.trim(); }).map(looseKey));
      ks.add(looseKey(field.replace(/_/g, ' ')));
      ks.delete('');
      p.loose[field] = ks;
    });
    return p;
  }
  var DEFAULT_SETTINGS = {
    discoms: 'SBPDCL, NBPDCL',
    discom_full_names: 'South Bihar Power Distribution Company Ltd, North Bihar Power Distribution Company Ltd',
    date_formats: '%d-%m-%Y, %d/%m/%Y, %d.%m.%Y, %Y-%m-%d, %d-%b-%Y, %d %b %Y, %d-%B-%Y',
    excellent: '100', good: '75', average: '50', min_active_consumers_for_rank: '1000', top_bottom_count: '10',
    counter_sources: 'COUNTER',
    grand_total_tolerance_lakh: '0.05', grand_total_tolerance_count: '0', grand_total_tolerance_units: '1',
    cross_report_tolerance_percent: '2', cross_report_receipts_tolerance_percent: '2', cross_report_check: 'WARN',
    missing_section_is_fail: 'no', billed_identity_severity: 'FAIL', consumer_identity_severity: 'WARN',
    max_file_mb: '500', max_trace_rows: '300000'
  };
  /**
   * config = { mappingIni: text, settings: {key: value}, master: [[discom, circle, division, sub, section]],
   *            targets: [[discom, circle, division, 'YYYY-MM', target]], aliases: [[discom, level, nameInFile, useName]], source: text }
   */
  function makeSettings(config) {
    config = config || {};
    var S = { errors: [], targetErrors: [], source: config.source || 'built-in' };
    var v = {}, k;
    for (k in DEFAULT_SETTINGS) v[k] = DEFAULT_SETTINGS[k];
    var given = config.settings || {};
    for (k in given) if (given[k] !== null && given[k] !== undefined && String(given[k]).trim() !== '') v[String(k).trim().toLowerCase()] = String(given[k]).trim();
    function num(key, def) { var n = parseFloat(v[key]); return isFinite(n) ? n : def; }
    S.discoms = splitList(v.discoms).map(function (d) { return d.toUpperCase(); });
    if (!S.discoms.length) throw new Error('No DISCOM names in the settings');
    var fulls = splitList(v.discom_full_names);
    S.discomFull = {}; S.discoms.forEach(function (d, i) { S.discomFull[d] = fulls[i] || d; });
    S.dateFormats = splitList(v.date_formats);
    S.thExcellent = num('excellent', 100) / 100; S.thGood = num('good', 75) / 100; S.thAverage = num('average', 50) / 100;
    if (!(S.thExcellent > S.thGood && S.thGood > S.thAverage && S.thAverage >= 0)) throw new Error('Status bands must be excellent > good > average');
    S.minRankConsumers = num('min_active_consumers_for_rank', 1000);
    S.topN = Math.round(num('top_bottom_count', 10));
    S.counterSources = new Set(splitList(v.counter_sources).map(normName));
    S.tolLakh = num('grand_total_tolerance_lakh', 0.05); S.tolCount = num('grand_total_tolerance_count', 0); S.tolUnits = num('grand_total_tolerance_units', 1);
    S.tolCrossPct = num('cross_report_tolerance_percent', 0.5); S.tolCrossRcptPct = num('cross_report_receipts_tolerance_percent', 0.5);
    S.crossSev = String(v.cross_report_check).toUpperCase() === 'WARN' ? WARN : FAIL;
    S.missingSectionFail = /^(yes|y|true|1)$/i.test(v.missing_section_is_fail);
    S.billedIdentitySev = String(v.billed_identity_severity).toUpperCase() === 'FAIL' ? FAIL : WARN;
    S.consumerIdentitySev = String(v.consumer_identity_severity).toUpperCase() === 'FAIL' ? FAIL : WARN;
    S.maxFileMb = num('max_file_mb', 500); S.maxTraceRows = Math.round(num('max_trace_rows', 300000));
    var ini = parseIni(config.mappingIni || '');
    S.profiles = { monitoring: makeProfile('monitoring', ini), sourcewise: makeProfile('sourcewise', ini) };
    S.profileOrder = ['monitoring', 'sourcewise'];
    // master list
    S.master = { divCircle: {} };
    (config.master || []).forEach(function (r, i) {
      var d = normName(r[0]), circ = normName(r[1]), div = normName(r[2]);
      if (!d || !div) return;
      var m = S.master.divCircle[d] = S.master.divCircle[d] || {};
      if (m[div] && circ && m[div] !== circ) S.errors.push('Master list line ' + (i + 2) + ': Division ' + div + ' is under two Circles (' + m[div] + ', ' + circ + ')');
      if (circ) m[div] = circ;
    });
    // aliases
    S.aliases = {};
    (config.aliases || []).forEach(function (r) {
      var d = normName(r[0]), lvl = normHeader(r[1]), a = normName(r[2]), b = normName(r[3]);
      if (a && b) S.aliases[d + '|' + lvl + '|' + a] = b;
    });
    // targets
    S.targets = {};
    (config.targets || []).forEach(function (r, i) {
      var d = normName(r[0]), div = normName(r[2]), month = String(r[3] === null || r[3] === undefined ? '' : r[3]).trim(), raw = r[4];
      if (r[3] instanceof Date) month = r[3].getFullYear() + '-' + pad2(r[3].getMonth() + 1);
      if (!d || !div || isEmpty(raw)) return;
      var val;
      try { val = parseNumber(raw)[0]; } catch (e) { S.targetErrors.push('Targets line ' + (i + 2) + ": target '" + raw + "' is not a number"); return; }
      if (!/^\d{4}-\d{2}$/.test(month)) { S.targetErrors.push('Targets line ' + (i + 2) + ": month '" + month + "' must be like 2026-10"); return; }
      var t = S.targets[d + '|' + month] = S.targets[d + '|' + month] || {};
      if (div in t) { S.targetErrors.push('Targets line ' + (i + 2) + ': ' + d + ' ' + div + ' given twice for ' + month); return; }
      t[div] = val;
    });
    S.alias = function (discom, level, name) {
      return S.aliases[discom + '|' + level + '|' + name] || S.aliases['|' + level + '|' + name] || name;
    };
    return S;
  }

  /* ================================================================== */
  /* Issues                                                             */
  /* ================================================================== */
  function Issues() { this.items = []; this.counts = {}; }
  Issues.MAX_PER_CHECK = 200;
  Issues.prototype.add = function (severity, discom, file, row, check, detail) {
    var key = [severity, discom || '', file || '', check].join('\u0001');
    this.counts[key] = (this.counts[key] || 0) + 1;
    var n = this.counts[key];
    if (n <= Issues.MAX_PER_CHECK) this.items.push({ severity: severity, discom: discom || '', file: file || '', row: row, check: check, detail: detail });
    else if (n === Issues.MAX_PER_CHECK + 1) this.items.push({ severity: severity, discom: discom || '', file: file || '', row: null, check: check, detail: 'More rows with the same problem are not listed' });
  };
  Issues.prototype.n = function (severity, discom) {
    var t = 0, self = this;
    Object.keys(this.counts).forEach(function (k) {
      var p = k.split('\u0001');
      if (p[0] === severity && (discom === undefined || discom === null || p[1] === discom)) t += self.counts[k];
    });
    return t;
  };

  /* ================================================================== */
  /* Reading one report file                                            */
  /* ================================================================== */
  function matchHeader(cells, p) {
    var keys = cells.map(normHeader), colmap = {}, used = new Set();
    p.fieldOrder.forEach(function (field) {
      var al = p.aliases[field];
      for (var i = 0; i < keys.length; i++) {
        if (keys[i] && al.indexOf(keys[i]) >= 0 && !used.has(i)) { colmap[field] = i; used.add(i); break; }
      }
    });
    var lc = cells.map(looseKey);
    p.fieldOrder.forEach(function (field) {
      if (field in colmap) return;
      var targets = p.loose[field];
      if (!targets || !targets.size) return;
      var hits = [];
      for (var i = 0; i < lc.length; i++) if (lc[i] && targets.has(lc[i]) && !used.has(i)) hits.push(i);
      if (hits.length !== 1) return;
      var clash = p.fieldOrder.some(function (f2) { return f2 !== field && !(f2 in colmap) && p.loose[f2] && p.loose[f2].has(lc[hits[0]]); });
      if (clash) return;
      colmap[field] = hits[0]; used.add(hits[0]);
    });
    return colmap;
  }
  function isTotalRow(cells, p) {
    var texts = 0;
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i];
      if (c === null || c === undefined || typeof c === 'number') continue;
      var k = normHeader(c);
      if (!k) continue;
      texts++;
      for (var j = 0; j < p.totalWords.length; j++) {
        var w = p.totalWords[j];
        if (w === 'grandtotal' && k.indexOf('grandtotal') === 0) return true;
        if (k === w && texts <= 4) return true;
      }
    }
    return false;
  }
  function nonEmptyRow(cells) { return cells.some(function (c) { return !isEmpty(c); }); }

  /** file = {name, bytes}. Returns pf (parsed file). Problems go to issues. */
  async function readReportFile(file, slotDiscom, expectedKind, S, issues) {
    var pf = { name: file.name, path: file.name, slotDiscom: slotDiscom, expectedKind: expectedKind, kind: null, headerRow: null, headerless: false,
      colmap: {}, records: [], declaredTotal: null, totalRowNo: null, rowsRead: 0, rowsKept: 0, blankRows: 0, repeatHeaderRows: 0,
      blankNumbers: 0, sha256: null, size: file.bytes ? file.bytes.length : 0, fatal: null, fileDates: new Set() };
    if (!pf.size) { pf.fatal = 'The file is empty'; issues.add(FAIL, slotDiscom, pf.path, null, 'File', pf.fatal); return pf; }
    if (pf.size > S.maxFileMb * 1024 * 1024) { pf.fatal = 'The file is larger than ' + S.maxFileMb + ' MB (limit in the settings)'; issues.add(FAIL, slotDiscom, pf.path, null, 'File', pf.fatal); return pf; }
    pf.sha256 = await sha256Hex(file.bytes);
    try {
      var rows = await fileRows(file.name, file.bytes);
      parseRows(pf, rows, S, issues);
    } catch (e) {
      if (e instanceof BadZip) pf.fatal = e.message;
      else if (e && e.message) pf.fatal = e.message;
      else pf.fatal = 'Could not read the file: ' + e;
    }
    if (pf.fatal) issues.add(FAIL, slotDiscom, pf.path, null, 'File', pf.fatal);
    return pf;
  }

  function parseRows(pf, rows, S, issues) {
    var profiles = S.profileOrder.map(function (k) { return S.profiles[k]; });
    if (pf.expectedKind) profiles.sort(function (a, b) { return (a.key === pf.expectedKind ? 0 : 1) - (b.key === pf.expectedKind ? 0 : 1); });
    var idx = 0, buffer = [], profile = null, nonEmptyCount = 0;
    for (; idx < rows.length; idx++) {
      var rn = rows[idx][0], cells = rows[idx][1];
      pf.rowsRead++;
      buffer.push(rows[idx]);
      if (!nonEmptyRow(cells)) continue;
      nonEmptyCount++;
      var best = null;
      profiles.forEach(function (p) {
        var cm = matchHeader(cells, p);
        if (p.required.every(function (f) { return f in cm; })) {
          var score = Object.keys(cm).length / p.fieldOrder.length;
          if (!best || score > best[0]) best = [score, p, cm];
        }
      });
      if (best) { profile = best[1]; pf.colmap = best[2]; pf.headerRow = rn; }
      if (profile || nonEmptyCount >= 40) { idx++; break; }
    }
    var restFromBuffer;
    if (!profile) {
      var nonempty = buffer.filter(function (b) { return nonEmptyRow(b[1]); });
      if (!nonempty.length) throw new Error('The file has no data rows');
      for (var pi = 0; pi < profiles.length && !profile; pi++) {
        var p = profiles[pi], order = p.headerlessOrder;
        if (!order.length) continue;
        var ok = 0, tested = 0, need = order.filter(function (o) { return o !== 'skip'; }).length - 1;
        nonempty.slice(0, 5).forEach(function (b) {
          var c = b[1];
          if (isTotalRow(c, p)) return;
          tested++;
          if (c.filter(function (x) { return !(x === null || x === undefined || x === ''); }).length < need) return;
          if (c.length < order.length) return;
          var good = true;
          for (var i = 0; i < order.length && good; i++) {
            var f = order[i];
            if (f === 'skip') continue;
            var v = c[i];
            if (p.numericFields.indexOf(f) >= 0) {
              try { parseNumber(v); } catch (e) { good = false; }
            } else if (p.textFields.has(f)) {
              if (v === null || v === undefined || String(v).trim() === '') { good = false; break; }
              try { parseNumber(v); if (f !== 'section' && f !== 'sub_division') good = false; } catch (e) { /* text: fine */ }
            }
          }
          if (c.length > order.length && c.slice(order.length).some(function (x) { return !(x === null || x === undefined || x === ''); })) good = false;
          if (good) ok++;
        });
        if (tested && ok === tested) {
          profile = p; pf.headerless = true; pf.colmap = {};
          order.forEach(function (f, i) { if (f !== 'skip') pf.colmap[f] = i; });
        }
      }
      if (!profile) throw new Error('The columns of this file were not recognised. Check the headings against the column rules.');
      restFromBuffer = buffer;
    } else {
      restFromBuffer = buffer.filter(function (b) { return b[0] > pf.headerRow; });
    }
    pf.kind = profile.key;
    if (pf.expectedKind && pf.kind !== pf.expectedKind)
      throw new Error('This is a ' + profile.title + ', not a ' + S.profiles[pf.expectedKind].title + '.');
    var headerKeys = null;
    if (!pf.headerless) buffer.forEach(function (b) { if (b[0] === pf.headerRow) headerKeys = b[1].map(normHeader); });
    var fields = Object.keys(pf.colmap);

    function handle(rn, cells, counted) {
      if (!counted) pf.rowsRead++;
      if (!nonEmptyRow(cells)) { pf.blankRows++; return; }
      if (headerKeys && cells.length && normHeader(cells[0]) === headerKeys[0]) {
        var ks = cells.map(normHeader).slice(0, headerKeys.length);
        if (ks.length === headerKeys.length && ks.every(function (k, i) { return k === headerKeys[i]; })) { pf.repeatHeaderRows++; return; }
      }
      var isTotal = isTotalRow(cells, profile);
      if (!isTotal) {
        var names = ['division', 'sub_division', 'section'].map(function (f) { var ci = pf.colmap[f]; return (ci !== undefined && ci < cells.length) ? cells[ci] : null; });
        if (names.every(function (v) { return v === null || v === undefined || String(v).trim() === ''; })) {
          var nums = 0;
          profile.numericFields.forEach(function (f) {
            var ci = pf.colmap[f], v = (ci !== undefined && ci < cells.length) ? cells[ci] : null;
            try { if (!parseNumber(v)[1]) nums++; } catch (e) { /* ignore */ }
          });
          if (nums) isTotal = true;
        }
      }
      var rec = { _row: rn }, bad = false;
      for (var i = 0; i < fields.length; i++) {
        var f = fields[i], ci = pf.colmap[f], v = ci < cells.length ? cells[ci] : null;
        if (profile.textFields.has(f)) rec[f] = normName(v);
        else if (profile.dateFields.has(f)) rec[f] = v;
        else if (profile.numericFields.indexOf(f) >= 0) {
          var n, blank;
          try { var pr = parseNumber(v); n = pr[0]; blank = pr[1]; }
          catch (e) {
            if (isTotal) { n = null; blank = false; }
            else { issues.add(FAIL, pf.slotDiscom, pf.path, rn, 'Number', "Field '" + f + "' has '" + v + "', which is not a number"); bad = true; continue; }
          }
          if (blank && !isTotal) pf.blankNumbers++;
          if (n !== null && f in profile.scale) { rec[f + '_orig'] = n; n = n * profile.scale[f]; }
          rec[f] = n;
        }
      }
      if (isTotal) {
        if (pf.declaredTotal !== null) issues.add(WARN, pf.slotDiscom, pf.path, rn, 'Total row', 'More than one Grand Total row; the last one is used');
        pf.declaredTotal = rec; pf.totalRowNo = rn; return;
      }
      if (bad) return;
      var nameFields = ['division', 'sub_division', 'section'];
      for (var j = 0; j < nameFields.length; j++) {
        if ((nameFields[j] in pf.colmap) && !rec[nameFields[j]]) {
          issues.add(FAIL, pf.slotDiscom, pf.path, rn, 'Office name', 'Row has no ' + titleCase(nameFields[j].replace(/_/g, ' ')) + ' name'); return;
        }
      }
      if (profile.key === 'sourcewise' && !rec.payment_source) { issues.add(FAIL, pf.slotDiscom, pf.path, rn, 'Payment source', 'Row has no payment source'); return; }
      var dfs = Array.from(profile.dateFields);
      for (var k = 0; k < dfs.length; k++) {
        var df = dfs[k];
        if (df in rec) {
          var d = parseDate(rec[df], S.dateFormats);
          if (!isEmpty(rec[df]) && d === null) { issues.add(FAIL, pf.slotDiscom, pf.path, rn, 'Date', "Date '" + rec[df] + "' is not in a known format"); return; }
          rec[df] = d;
          if (d) pf.fileDates.add(d);
        }
      }
      pf.records.push(rec); pf.rowsKept++;
    }
    restFromBuffer.forEach(function (b) { handle(b[0], b[1], true); });
    for (; idx < rows.length; idx++) handle(rows[idx][0], rows[idx][1], false);
    if (pf.rowsKept === 0) throw new Error('The file has a heading but no data rows');
    if (pf.blankNumbers) issues.add(INFO, pf.slotDiscom, pf.path, null, 'Blank figures', pf.blankNumbers + ' blank figure(s) were read as zero');
    if (pf.repeatHeaderRows) issues.add(INFO, pf.slotDiscom, pf.path, null, 'Heading rows', pf.repeatHeaderRows + ' repeated heading row(s) were skipped');
    if (pf.declaredTotal === null) issues.add(WARN, pf.slotDiscom, pf.path, null, 'Total row', 'The file has no Grand Total row, so its total could not be cross-checked');
  }

  /* ================================================================== */
  /* One DISCOM: checks, matching and roll-up                           */
  /* ================================================================== */
  var MON_NUM = ['active_consumers', 'smart_consumers', 'non_smart_consumers', 'smart_billed', 'non_smart_billed',
    'total_billed', 'billed_units', 'current_assessment', 'paying_consumers', 'receipts', 'collection'];
  var SRC_NUM = ['receipts', 'unique_paid', 'amount'];
  var SUM_FIELDS = MON_NUM.concat(['src_receipts', 'src_amount', 'counter_amount']);
  var LEVELS = [['circle', 'Circle'], ['division', 'Division'], ['sub_division', 'Sub Division'], ['section', 'Section']];
  var LEVEL_KEYLEN = { circle: 1, division: 2, sub_division: 3, section: 4 };
  var KS = '\u0001';
  function zeroSums() { var u = {}; SUM_FIELDS.forEach(function (f) { u[f] = 0; }); return u; }
  function g0(r, f) { var v = r[f]; return (v === null || v === undefined) ? 0 : v; }

  function DiscomData(discom) {
    this.discom = discom; this.mon = null; this.src = null;
    this.sections = new Map(); this.secIndex = new Map(); this.channels = new Map();
    this.sourceOnly = []; this.recon = []; this.units = {}; this.total = null; this.sources = [];
    this.targets = {}; this.targetMonth = null; this.unmappedDivisions = new Set(); this.absent = [];
  }
  DiscomData.prototype.addRecon = function (check, fileValue, computed, tol, sevIfBad, note, unit) {
    var diff = (fileValue === null || fileValue === undefined || computed === null || computed === undefined) ? null : computed - fileValue;
    var result;
    if (fileValue === null || fileValue === undefined) result = INFO;
    else if (diff !== null && Math.abs(diff) <= tol + 1e-9) result = PASS;
    else result = sevIfBad;
    this.recon.push([this.discom, check, unit || '', fileValue === undefined ? null : fileValue, computed, diff, tol, result, note || '']);
    return result;
  };
  function groupBy(list, keyFn) {
    var m = new Map();
    list.forEach(function (x) { var k = keyFn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); });
    return m;
  }
  function hasDuplicateNonzero(rs, fields) {
    var vals = rs.map(function (x) { return fields.map(function (f) { return pyRound(g0(x, f), 6); }).join('|'); });
    var nz = vals.filter(function (v) { return v.split('|').some(function (a) { return Math.abs(+a) > 0; }); });
    return new Set(nz).size < nz.length;
  }

  function buildDiscom(dd, S, issues, reportDate) {
    var d = dd.discom, mon = dd.mon, src = dd.src, masterDc = S.master.divCircle, own0 = masterDc[d] || {};
    var divs = new Set(mon.records.map(function (r) { return S.alias(d, 'division', r.division); }));
    var own = Array.from(divs).filter(function (x) { return x in own0; }).length;
    var bestOther = null, bestN = 0;
    S.discoms.forEach(function (o) {
      if (o === d) return;
      var n = Array.from(divs).filter(function (x) { return x in (masterDc[o] || {}); }).length;
      if (n > bestN) { bestOther = o; bestN = n; }
    });
    var fileDiscoms = uniqSorted(mon.records.filter(function (r) { return r.discom; }).map(function (r) { return r.discom; }));
    if (fileDiscoms.length && !(fileDiscoms.length === 1 && fileDiscoms[0] === d))
      issues.add(FAIL, d, mon.path, null, 'DISCOM', 'The file says DISCOM ' + fileDiscoms.join(', ') + ', but it was chosen under ' + d);
    if (bestN > own) issues.add(FAIL, d, mon.path, null, 'DISCOM', 'Most Divisions in this file belong to ' + bestOther + ', not ' + d + '.');
    if (src) {
      var sdis = uniqSorted(src.records.filter(function (r) { return r.discom; }).map(function (r) { return r.discom; }));
      if (sdis.length && !(sdis.length === 1 && sdis[0] === d))
        issues.add(FAIL, d, src.path, null, 'DISCOM', 'The file says DISCOM ' + sdis.join(', ') + ', but it was chosen under ' + d);
      var sdivs = new Set(src.records.map(function (r) { return S.alias(d, 'division', r.division); }));
      var common = Array.from(sdivs).filter(function (x) { return divs.has(x); }).length;
      if (divs.size && sdivs.size && common === 0)
        issues.add(FAIL, d, src.path, null, 'DISCOM', 'No Division in the Source-wise report matches the Monitoring report of ' + d);
    }
    [mon, src].forEach(function (pf) {
      if (!pf || !pf.fileDates.size) return;
      var ds = Array.from(pf.fileDates).sort();
      if (!(ds.length === 1 && ds[0] === reportDate))
        issues.add(FAIL, d, pf.path, null, 'Report date', 'The file is dated ' + ds.map(dmy).join(', ') + ' but the report is as on ' + dmy(reportDate));
    });
    // Circle for each Division
    var srcCircle = {};
    if (src) src.records.forEach(function (r) {
      var div = S.alias(d, 'division', r.division), c = r.circle ? S.alias(d, 'circle', r.circle) : '';
      if (!c) return;
      if ((div in srcCircle) && srcCircle[div] !== c) issues.add(WARN, d, src.path, r._row, 'Circle', 'Division ' + div + ' appears under Circles ' + srcCircle[div] + ' and ' + c);
      if (!(div in srcCircle)) srcCircle[div] = c;
    });
    var monCircle = {};
    mon.records.forEach(function (r) { if (r.circle) { var dv = S.alias(d, 'division', r.division); if (!(dv in monCircle)) monCircle[dv] = S.alias(d, 'circle', r.circle); } });
    var circCache = {};
    function circleOf(div) {
      if (div in circCache) return circCache[div];
      var m = own0[div], s = monCircle[div] || srcCircle[div];
      if (m && s && m !== s) issues.add(WARN, d, null, null, 'Circle', 'Division ' + div + ': master list says Circle ' + m + ', report says ' + s + '. Master list used.');
      var c = m || s;
      if (!c) { dd.unmappedDivisions.add(div); c = 'NOT MAPPED'; }
      circCache[div] = c;
      return c;
    }
    // columns not in the files
    var have = new Set(Object.keys(mon.colmap)), derived = [];
    if (!have.has('total_billed') && have.has('smart_billed') && have.has('non_smart_billed')) {
      mon.records.forEach(function (r) { r.total_billed = g0(r, 'smart_billed') + g0(r, 'non_smart_billed'); }); derived.push('total_billed');
    }
    if (!have.has('non_smart_consumers') && have.has('active_consumers') && have.has('smart_consumers')) {
      mon.records.forEach(function (r) { r.non_smart_consumers = g0(r, 'active_consumers') - g0(r, 'smart_consumers'); }); derived.push('non_smart_consumers');
    }
    if (!have.has('smart_consumers') && have.has('active_consumers') && have.has('non_smart_consumers')) {
      mon.records.forEach(function (r) { r.smart_consumers = g0(r, 'active_consumers') - g0(r, 'non_smart_consumers'); }); derived.push('smart_consumers');
    }
    dd.absent = MON_NUM.filter(function (f) { return !have.has(f) && derived.indexOf(f) < 0; });
    if (!src || !('receipts' in src.colmap)) dd.absent.push('src_receipts');
    derived.forEach(function (f) { issues.add(INFO, d, mon.path, null, 'Column worked out', "Column '" + f.replace(/_/g, ' ') + "' is not in the file; it was worked out from the other columns"); });
    dd.absent.forEach(function (f) { if (f !== 'src_receipts') issues.add(WARN, d, mon.path, null, 'Column not in file', "Column '" + f.replace(/_/g, ' ') + "' is not in the file; figures that need it are left blank"); });
    var fullBilled = have.has('smart_billed') && have.has('non_smart_billed') && have.has('total_billed');
    var fullCons = have.has('smart_consumers') && have.has('non_smart_consumers') && have.has('active_consumers');

    // Monitoring rows -> sections (same office twice = added)
    var groups = groupBy(mon.records, function (r) { return [S.alias(d, 'division', r.division), S.alias(d, 'subdivision', r.sub_division), S.alias(d, 'section', r.section)].join(KS); });
    groups.forEach(function (rs, gk) {
      var p = gk.split(KS), div = p[0], sub = p[1], sec = p[2], circ = circleOf(div);
      var rowsTxt = rs.map(function (x) { return x._row; }).join('; ');
      if (rs.length > 1) {
        if (hasDuplicateNonzero(rs, MON_NUM)) issues.add(FAIL, d, mon.path, rowsTxt, 'Repeated row', div + ' / ' + sub + ' / ' + sec + ' is repeated with exactly the same figures - possible double entry');
        else issues.add(WARN, d, mon.path, rowsTxt, 'Same name twice', div + ' / ' + sub + ' / ' + sec + ' appears ' + rs.length + " times with different figures; the rows are added together (the file's Grand Total includes all of them)");
      }
      var u = zeroSums();
      rs.forEach(function (x) {
        MON_NUM.forEach(function (f) { u[f] += g0(x, f); });
        if (fullBilled && Math.abs((x.smart_billed + x.non_smart_billed) - x.total_billed) > 0.5)
          issues.add(S.billedIdentitySev, d, mon.path, x._row, 'Billed consumers', 'Smart billed + Non-smart billed (' + fmtNum(x.smart_billed + x.non_smart_billed, 0) + ') is not equal to Total billed (' + fmtNum(x.total_billed, 0) + ')');
        if (fullCons && Math.abs((x.smart_consumers + x.non_smart_consumers) - x.active_consumers) > 0.5)
          issues.add(S.consumerIdentitySev, d, mon.path, x._row, 'Consumers', 'Smart + Non-smart consumers is not equal to Active consumers');
        var negs = MON_NUM.filter(function (f) { return g0(x, f) < 0; });
        if (negs.length) issues.add(WARN, d, mon.path, x._row, 'Negative figure', div + ' / ' + sub + ' / ' + sec + ' has a negative ' + negs.map(function (n) { return n.replace(/_/g, ' '); }).join(', '));
      });
      u.mon_rows = rs.map(function (x) { return x._row; }); u.src_rows = 0; u.by_source = new Map();
      var key = [circ, div, sub, sec];
      u.key = key;
      dd.sections.set(key.join(KS), u);
      dd.secIndex.set([div, sub, sec].join(KS), key.join(KS));
    });

    // Source-wise rows
    if (src) {
      var sgroups = groupBy(src.records, function (r) { return [S.alias(d, 'division', r.division), S.alias(d, 'subdivision', r.sub_division), S.alias(d, 'section', r.section), S.alias(d, 'paymentsource', r.payment_source)].join(KS); });
      var only = new Map();
      sgroups.forEach(function (rs, gk) {
        var p = gk.split(KS), div = p[0], sub = p[1], sec = p[2], s = p[3];
        if (rs.length > 1) {
          var rowsTxt = rs.map(function (x) { return x._row; }).join('; ');
          if (hasDuplicateNonzero(rs, SRC_NUM)) issues.add(FAIL, d, src.path, rowsTxt, 'Repeated row', div + ' / ' + sub + ' / ' + sec + ' / ' + s + ' is repeated with exactly the same figures - possible double entry');
          else issues.add(WARN, d, src.path, rowsTxt, 'Same name twice', div + ' / ' + sub + ' / ' + sec + ' / ' + s + ' appears ' + rs.length + ' times; rows are added together');
        }
        var rec = sum(rs, function (x) { return g0(x, 'receipts'); }), uniq = sum(rs, function (x) { return g0(x, 'unique_paid'); }), amt = sum(rs, function (x) { return g0(x, 'amount'); });
        rs.forEach(function (x) { var negs = SRC_NUM.filter(function (f) { return g0(x, f) < 0; }); if (negs.length) issues.add(WARN, d, src.path, x._row, 'Negative figure', 'Negative ' + negs.join(', ')); });
        var circ = circleOf(div), ck = [circ, div, s].join(KS);
        if (!dd.channels.has(ck)) dd.channels.set(ck, { key: [circ, div, s], receipts: 0, unique_paid: 0, amount: 0, rows: 0 });
        var ch = dd.channels.get(ck);
        ch.receipts += rec; ch.unique_paid += uniq; ch.amount += amt; ch.rows += rs.length;
        var full = dd.secIndex.get([div, sub, sec].join(KS));
        if (full === undefined) {
          var ok = [circ, div, sub, sec].join(KS);
          if (!only.has(ok)) only.set(ok, { key: [circ, div, sub, sec], amount: 0, receipts: 0, rows: [] });
          var o = only.get(ok); o.amount += amt; o.receipts += rec; rs.forEach(function (x) { o.rows.push(x._row); });
          return;
        }
        var u = dd.sections.get(full);
        u.src_receipts += rec; u.src_amount += amt; u.src_rows += rs.length;
        u.by_source.set(s, (u.by_source.get(s) || 0) + amt);
        if (S.counterSources.has(normName(s))) u.counter_amount += amt;
      });
      only.forEach(function (o) {
        dd.sourceOnly.push([o.key[0], o.key[1], o.key[2], o.key[3], o.receipts, o.amount, o.rows.slice(0, 20).join(', ')]);
        issues.add(S.missingSectionFail ? FAIL : WARN, d, src.path, o.rows[0], 'Section not in Monitoring report',
          o.key[1] + ' / ' + o.key[2] + ' / ' + o.key[3] + ' has collection Rs ' + fmtNum(o.amount) + ' lakh but is not in the Monitoring report');
      });
      dd.sources = uniqSorted(Array.from(dd.channels.values()).map(function (c) { return c.key[2]; }));
    }
    if (dd.unmappedDivisions.size)
      issues.add(WARN, d, null, null, 'Circle', 'No Circle found for Division(s): ' + Array.from(dd.unmappedDivisions).sort().join(', ') + '. Add them to the master list (Config_Master).');

    // totals and reconciliation
    var tot = zeroSums();
    dd.sections.forEach(function (u) { SUM_FIELDS.forEach(function (f) { tot[f] += u[f]; }); });
    dd.total = tot;
    var labels = { active_consumers: ['Active Consumers', 'count'], smart_consumers: ['Smart Consumers', 'count'], non_smart_consumers: ['Non-Smart Consumers', 'count'],
      smart_billed: ['Smart Billed', 'count'], non_smart_billed: ['Non-Smart Billed', 'count'], total_billed: ['Total Billed Consumers', 'count'],
      billed_units: ['Billed Units (kWh)', 'units'], current_assessment: ['Current Assessment', 'lakh'], paying_consumers: ['Paying Consumers', 'count'],
      receipts: ['Receipts', 'count'], collection: ['Collection', 'lakh'] };
    var tolmap = { count: S.tolCount, units: S.tolUnits, lakh: S.tolLakh }, unitname = { count: 'Number', units: 'kWh', lakh: 'Rs Lakh' };
    var monRaw = {}; MON_NUM.forEach(function (f) { monRaw[f] = sum(mon.records, function (r) { return g0(r, f); }); });
    MON_NUM.forEach(function (f) {
      if (dd.absent.indexOf(f) >= 0) return;
      var lab = labels[f][0], kind = labels[f][1];
      var declared = mon.declaredTotal ? (mon.declaredTotal[f] === undefined ? null : mon.declaredTotal[f]) : null;
      var res = dd.addRecon('Monitoring report: ' + lab + ' - file Grand Total vs recount of rows', declared, monRaw[f], tolmap[kind], FAIL, '', unitname[kind]);
      if (res === FAIL) issues.add(FAIL, d, mon.path, mon.totalRowNo, 'Grand Total', lab + ': rows add up to ' + fmtNum(monRaw[f]) + " but the file's Grand Total says " + fmtNum(declared));
      dd.addRecon('Monitoring report: ' + lab + ' - recount vs report total (after joining same-name rows)', monRaw[f], tot[f], tolmap[kind], FAIL, '', unitname[kind]);
    });
    if (src) {
      var srcRaw = {}; SRC_NUM.forEach(function (f) { srcRaw[f] = sum(src.records, function (r) { return g0(r, f); }); });
      [['receipts', 'Receipts', 'count'], ['unique_paid', 'Unique Paid Count', 'count'], ['amount', 'Amount Collected', 'lakh']].forEach(function (x) {
        var f = x[0], lab = x[1], kind = x[2];
        if (!(f in src.colmap)) return;
        var declared = src.declaredTotal ? (src.declaredTotal[f] === undefined ? null : src.declaredTotal[f]) : null;
        var res = dd.addRecon('Source-wise report: ' + lab + ' - file Grand Total vs recount of rows', declared, srcRaw[f], tolmap[kind], FAIL, kind === 'lakh' ? 'Amounts converted from Rupees to Rs Lakh' : '', unitname[kind]);
        if (res === FAIL) issues.add(FAIL, d, src.path, src.totalRowNo, 'Grand Total', lab + ': rows add up to ' + fmtNum(srcRaw[f]) + " but the file's Grand Total says " + fmtNum(declared));
      });
      var chAmt = sum(Array.from(dd.channels.values()), function (c) { return c.amount; });
      dd.addRecon('Source-wise report: Amount - recount vs channel tables', srcRaw.amount, chAmt, 0.0001, FAIL, '', 'Rs Lakh');
      var onlyAmt = sum(dd.sourceOnly, function (o) { return o[5]; });
      dd.addRecon('Source-wise report: Amount - matched to sections + not matched', srcRaw.amount, tot.src_amount + onlyAmt, 0.0001, FAIL,
        'Not matched to any Monitoring section: Rs ' + fmtNum(onlyAmt) + ' lakh', 'Rs Lakh');
      var tolC = Math.abs(tot.collection) * S.tolCrossPct / 100;
      var gapPct = tot.collection ? (srcRaw.amount - tot.collection) / Math.abs(tot.collection) * 100 : 0;
      var res2 = dd.addRecon('Collection: Monitoring report vs Source-wise report', tot.collection, srcRaw.amount, tolC, S.crossSev,
        'Difference ' + signed2(gapPct) + '%; allowed ' + S.tolCrossPct.toFixed(2) + '%' + (S.crossSev === FAIL ? '' : ' (set to warn only in the settings)'), 'Rs Lakh');
      if (res2 === FAIL || res2 === WARN) {
        issues.add(S.crossSev, d, src.path, null, 'Reports do not agree',
          'Collection is Rs ' + fmtNum(tot.collection) + ' lakh in the Monitoring report but Rs ' + fmtNum(srcRaw.amount) + ' lakh in the Source-wise report (' + signed2(gapPct) + '%, more than ' + S.tolCrossPct.toFixed(2) + '% apart). Are both reports of the same date and period?' +
          (S.crossSev === FAIL ? '' : ' Dashboard figures come from the Monitoring report; payment-channel figures from the Source-wise report.'));
      } else if (Math.abs(tot.collection - srcRaw.amount) > 0.005) {
        issues.add(INFO, d, src.path, null, 'Reports differ slightly', 'Collection differs by Rs ' + fmtNum(srcRaw.amount - tot.collection) + ' lakh between the two reports (within the allowed ' + S.tolCrossPct.toFixed(2) + '%)');
      }
      var tolR = Math.abs(tot.receipts) * S.tolCrossRcptPct / 100;
      var res3 = (dd.absent.indexOf('receipts') >= 0 || dd.absent.indexOf('src_receipts') >= 0) ? null :
        dd.addRecon('Receipts: Monitoring report vs Source-wise report', tot.receipts, srcRaw.receipts, tolR, S.crossSev, 'Allowed difference ' + S.tolCrossRcptPct.toFixed(2) + '%', 'Number');
      if (res3 === FAIL || res3 === WARN)
        issues.add(S.crossSev, d, src.path, null, 'Reports do not agree', 'Receipts are ' + fmtNum(tot.receipts, 0) + ' in the Monitoring report but ' + fmtNum(srcRaw.receipts, 0) + ' in the Source-wise report');
      var secs = Array.from(dd.sections.values());
      var nNo = secs.filter(function (u) { return u.src_rows === 0; }).length;
      var nNoColl = secs.filter(function (u) { return u.src_rows === 0 && Math.abs(u.collection) > 0.005; }).length;
      dd.recon.push([d, 'Sections with no Source-wise rows (all / with collection in Monitoring report)', 'Number', null, nNo, null, null, INFO, nNoColl + ' of them show collection in the Monitoring report']);
      dd.recon.push([d, 'Source-wise sections not found in Monitoring report', 'Number', null, dd.sourceOnly.length, null, null, !dd.sourceOnly.length ? PASS : (S.missingSectionFail ? FAIL : WARN), '']);
      var nd = secs.filter(function (u) { return u.src_rows && (Math.abs(u.src_receipts - u.receipts) > 0.5 || Math.abs(u.src_amount - u.collection) > 0.0101); }).length;
      dd.recon.push([d, 'Sections where the two reports differ (receipts or more than Rs 0.01 lakh)', 'Number', null, nd, null, null, INFO, "Listed on the Section sheet (columns 'Channel-wise Collection' and 'Difference')"]);
    }
    dd.targetMonth = reportDate.slice(0, 7);
    dd.targets = Object.assign({}, S.targets[d + '|' + dd.targetMonth] || {});
    var known = new Set(Array.from(dd.sections.values()).map(function (u) { return u.key[1]; }));
    Object.keys(dd.targets).forEach(function (div) {
      if (!known.has(div)) issues.add(WARN, d, 'Targets', null, 'Target', 'The targets list has a target for Division ' + div + ', which is not in this report');
    });
  }

  function statusOf(eff, assessment, S) {
    if (assessment === null || assessment === undefined || Math.abs(assessment) < 1e-9) return 'No Billing';
    if (assessment < 0) return 'Negative Demand';
    if (eff >= S.thExcellent) return 'Excellent';
    if (eff >= S.thGood) return 'Good';
    if (eff >= S.thAverage) return 'Average';
    return 'Poor';
  }
  var STATUS_ORDER = ['Excellent', 'Good', 'Average', 'Poor', 'No Billing', 'Negative Demand'];
  var DEP = { active_consumers: ['active_consumers'], smart_consumers: ['smart_consumers'], non_smart_consumers: ['non_smart_consumers'],
    smart_pct: ['smart_consumers', 'active_consumers'], smart_billed: ['smart_billed'], non_smart_billed: ['non_smart_billed'], total_billed: ['total_billed'],
    coverage: ['total_billed', 'active_consumers'], billed_units: ['billed_units'], units_per_billed: ['billed_units', 'total_billed'],
    paying_consumers: ['paying_consumers'], paying_pct: ['paying_consumers', 'total_billed'], receipts: ['receipts'], per_payer: ['paying_consumers'],
    per_billed: ['total_billed'], src_receipts: ['src_receipts'] };
  function blank(absent, key) { return (DEP[key] || []).some(function (f) { return absent.indexOf(f) >= 0; }); }

  function unitMetrics(a, base, S) {
    a.smart_pct = safeDiv(a.smart_consumers, a.active_consumers);
    a.coverage = safeDiv(a.total_billed, a.active_consumers);
    a.paying_pct = safeDiv(a.paying_consumers, a.total_billed);
    a.efficiency = a.current_assessment > 0 ? safeDiv(a.collection, a.current_assessment) : null;
    a.gap = a.current_assessment - a.collection;
    a.per_payer = safeDiv(a.collection * 1e5, a.paying_consumers);
    a.per_billed = safeDiv(a.current_assessment * 1e5, a.total_billed);
    a.units_per_billed = safeDiv(a.billed_units, a.total_billed);
    a.status = statusOf(a.efficiency, a.current_assessment, S);
    a.share_coll = base ? safeDiv(a.collection, base.collection) : null;
    a.share_demand = base ? safeDiv(a.current_assessment, base.current_assessment) : null;
    var beff = (base && base.current_assessment > 0) ? safeDiv(base.collection, base.current_assessment) : null;
    a.eff_vs_base = (a.efficiency !== null && beff !== null) ? a.efficiency - beff : null;
    a.counter_share = a.src_amount > 0 ? safeDiv(a.counter_amount, a.src_amount) : null;
    a.noncounter_share = a.counter_share !== null ? 1 - a.counter_share : null;
    a.eligible = a.active_consumers >= S.minRankConsumers && a.current_assessment > 0;
    return a;
  }

  function computeUnits(dd, S) {
    var base = dd.total;
    unitMetrics(base, base, S);
    base.eligible = false;
    LEVELS.forEach(function (lv) {
      var lvl = lv[0], n = LEVEL_KEYLEN[lvl], agg = new Map();
      dd.sections.forEach(function (s) {
        var kk = s.key.slice(0, n), k = kk.join(KS);
        if (!agg.has(k)) { var a0 = zeroSums(); a0.key = kk; a0.children = { 2: new Set(), 3: new Set(), 4: new Set() }; a0.mon_rows = []; a0.src_rows = 0; a0.by_source = new Map(); agg.set(k, a0); }
        var a = agg.get(k);
        SUM_FIELDS.forEach(function (f) { a[f] += s[f]; });
        Array.prototype.push.apply(a.mon_rows, s.mon_rows);
        a.src_rows += s.src_rows;
        s.by_source.forEach(function (v, nm) { a.by_source.set(nm, (a.by_source.get(nm) || 0) + v); });
        for (var j = n + 1; j < 5; j++) a.children[j].add(s.key.slice(0, j).join(KS));
      });
      agg.forEach(function (a) {
        unitMetrics(a, base, S);
        a.n_div = n < 2 ? a.children[2].size : null;
        a.n_sub = n < 3 ? a.children[3].size : null;
        a.n_sec = n < 4 ? a.children[4].size : null;
      });
      if (dd.absent.indexOf('active_consumers') >= 0) agg.forEach(function (a) { a.eligible = a.current_assessment > 0; });
      var elig = Array.from(agg.values()).filter(function (a) { return a.eligible; });
      elig.sort(function (x, y) { return y.efficiency - x.efficiency; });
      agg.forEach(function (a) { a.rank = null; });
      elig.forEach(function (a, i) { a.rank = i + 1; });
      dd.units[lvl] = agg;
    });
    dd.units.division.forEach(function (a) {
      var t = dd.targets[a.key[1]];
      a.target = (t === undefined) ? null : t;
      a.achievement = a.target ? safeDiv(a.collection, a.target) : null;
    });
    dd.units.circle.forEach(function (a) {
      var ts = Array.from(dd.units.division.values()).filter(function (x) { return x.key[0] === a.key[0]; }).map(function (x) { return x.target; });
      var given = ts.filter(function (t) { return t !== null; });
      a.target = (given.length && given.length === ts.length) ? sum(given) : null;
      a.achievement = a.target ? safeDiv(a.collection, a.target) : null;
    });
    var tlist = Array.from(dd.units.division.values()).map(function (a) { return a.target; });
    base.target = (tlist.length && tlist.every(function (t) { return t !== null; })) ? sum(tlist) : null;
    base.target_partial = tlist.some(function (t) { return t !== null; }) ? sum(tlist.filter(function (t) { return t !== null; })) : null;
    base.achievement = base.target ? safeDiv(base.collection, base.target) : null;
    LEVELS.forEach(function (lv) {
      [['current_assessment', 'Current Assessment', 0.0001], ['collection', 'Collection', 0.0001], ['receipts', 'Receipts', 0], ['active_consumers', 'Active Consumers', 0]].forEach(function (x) {
        var f = x[0], s = sum(Array.from(dd.units[lv[0]].values()), function (a) { return a[f]; });
        dd.recon.push([dd.discom, 'Roll-up: sum of ' + lv[1] + '-wise ' + x[1] + ' = DISCOM total', x[2] ? 'Rs Lakh' : 'Number', base[f], s, s - base[f], x[2], Math.abs(s - base[f]) <= x[2] + 1e-9 ? PASS : FAIL, '']);
      });
    });
    if (dd.channels.size) {
      var s = 0;
      dd.units.section.forEach(function (a) { a.by_source.forEach(function (v) { s += v; }); });
      dd.recon.push([dd.discom, 'Roll-up: channel collection of matched sections = section totals', 'Rs Lakh', base.src_amount, s, s - base.src_amount, 0.0001, Math.abs(s - base.src_amount) < 0.0001 ? PASS : FAIL, '']);
    }
    return dd;
  }
  function combineTotals(dds, S) {
    var tot = zeroSums();
    dds.forEach(function (dd) { SUM_FIELDS.forEach(function (f) { tot[f] += dd.total[f]; }); });
    unitMetrics(tot, tot, S);
    var ts = dds.map(function (dd) { return dd.total.target; });
    tot.target = (ts.length && ts.every(function (t) { return t !== null && t !== undefined; })) ? sum(ts) : null;
    tot.achievement = tot.target ? safeDiv(tot.collection, tot.target) : null;
    return tot;
  }

  /* ================================================================== */
  /* Minimal .xlsx writer (no merged cells)                             */
  /* ================================================================== */
  function Cell(v, t) { this.v = v; this.t = t; }
  var STYLE = { t: 2, i: 3, d: 4, p: 5, pp: 19, u: 21 };
  var TOTAL_STYLE = { t: 6, i: 7, d: 8, p: 9, pp: 20, u: 22, s: 6, r: 6 };
  var RESULT_STYLE = { PASS: 10, WARN: 11, FAIL: 12, INFO: 13 };
  var STATUS_STYLE = { 'Excellent': 14, 'Good': 15, 'Average': 16, 'Poor': 17, 'No Billing': 18, 'Negative Demand': 18 };
  var FILL = function (rgb) { return '<fill><patternFill patternType="solid"><fgColor rgb="' + rgb + '"/><bgColor indexed="64"/></patternFill></fill>'; };
  var STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="3"><numFmt numFmtId="165" formatCode="0.0%"/><numFmt numFmtId="166" formatCode="+0.0&quot; pts&quot;;-0.0&quot; pts&quot;;0.0&quot; pts&quot;"/><numFmt numFmtId="167" formatCode="#,##0.0"/></numFmts>' +
    '<fonts count="3"><font><sz val="10"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="10"/><name val="Calibri"/><family val="2"/></font></fonts>' +
    '<fills count="12"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    ['FF1F5C99', 'FFE8EEF7', 'FFC6EFCE', 'FFFFEB9C', 'FFFFC7CE', 'FFDDEBF7', 'FF9BD3AE', 'FFE2F0D9', 'FFF4B6B6', 'FFE7E6E6'].map(FILL).join('') + '</fills>' +
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFC9D3E0"/></left><right style="thin"><color rgb="FFC9D3E0"/></right><top style="thin"><color rgb="FFC9D3E0"/></top><bottom style="thin"><color rgb="FFC9D3E0"/></bottom><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="23">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>' +
    '<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>' +
    '<xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>' +
    '<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>' +
    '<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="3" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="4" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="165" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>' +
    '<xf numFmtId="0" fontId="2" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>' +
    '<xf numFmtId="0" fontId="2" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="7" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="8" borderId="1" xfId="0" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="0" fontId="0" fillId="9" borderId="1" xfId="0" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="0" fontId="0" fillId="10" borderId="1" xfId="0" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="0" fontId="0" fillId="11" borderId="1" xfId="0" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>' +
    '<xf numFmtId="166" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="167" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>' +
    '<xf numFmtId="167" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  var ILLEGAL_XML = /[\x00-\x08\x0b\x0c\x0e-\x1f]/g;
  function xmlEscape(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function xmlEscapeAttr(s) { return xmlEscape(s).replace(/"/g, '&quot;'); }
  function colLetter(i) { var s = ''; i += 1; while (i) { var r = (i - 1) % 26; i = Math.floor((i - 1) / 26); s = String.fromCharCode(65 + r) + s; } return s; }
  function numText(v) {
    var r = pyRound(v, 6);
    if (Number.isInteger(r)) return String(r);
    return String(r);
  }
  function XlsxWriter() { this.sheets = []; }
  XlsxWriter.prototype.addTable = function (name, columns, rows, totalRows) {
    name = name.replace(/[\[\]\*\?\/\\:]/g, '_').slice(0, 31);
    this.sheets.push([name, columns, rows, totalRows || []]);
  };
  XlsxWriter.prototype.cell = function (ref, value, ctype, total) {
    if (value instanceof Cell) { ctype = value.t; value = value.v; }
    if (value === null || value === undefined || value === '') return '<c r="' + ref + '" s="' + (total ? 6 : 2) + '"/>';
    var st;
    if (ctype === 'r') st = RESULT_STYLE[String(value)] || 2;
    else if (ctype === 's') st = total ? TOTAL_STYLE.s : (STATUS_STYLE[String(value)] || 2);
    else st = (total ? TOTAL_STYLE : STYLE)[ctype] || (total ? 6 : 2);
    if ((ctype === 'i' || ctype === 'd' || ctype === 'p' || ctype === 'pp' || ctype === 'u') && typeof value === 'number') {
      if (ctype === 'pp') value = value * 100;
      if (!isFinite(value)) return '<c r="' + ref + '" s="' + st + '"/>';
      return '<c r="' + ref + '" s="' + st + '"><v>' + numText(value) + '</v></c>';
    }
    var text = String(value).replace(ILLEGAL_XML, '');
    return '<c r="' + ref + '" s="' + st + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEscape(text) + '</t></is></c>';
  };
  XlsxWriter.prototype.sheetXml = function (cols, rows, tots) {
    var self = this, ncol = cols.length, widths = [];
    cols.forEach(function (c, j) {
      var head = c[0];
      var wmax = Math.max.apply(null, head.split(' ').map(function (x) { return x.length; })) + 2;
      wmax = Math.max(wmax, Math.min(head.length, 18));
      rows.slice(0, 300).forEach(function (r) {
        var v = j < r.length ? r[j] : null;
        if (v instanceof Cell) v = v.v;
        if (v === null || v === undefined) return;
        var L = (typeof v === 'number' && !Number.isInteger(v)) ? fmtNum(v, 2).length : String(v).length;
        wmax = Math.max(wmax, L + 2);
      });
      widths.push(Math.min(Math.max(wmax, 8), 60));
    });
    var out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'];
    out.push('<dimension ref="A1:' + colLetter(ncol - 1) + (rows.length + tots.length + 1) + '"/>');
    out.push('<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>');
    out.push('<sheetFormatPr defaultRowHeight="15"/><cols>');
    widths.forEach(function (wd, j) { out.push('<col min="' + (j + 1) + '" max="' + (j + 1) + '" width="' + wd.toFixed(1) + '" customWidth="1"/>'); });
    out.push('</cols><sheetData><row r="1" ht="36" customHeight="1">');
    cols.forEach(function (c, j) { out.push('<c r="' + colLetter(j) + '1" s="1" t="inlineStr"><is><t xml:space="preserve">' + xmlEscape(c[0]) + '</t></is></c>'); });
    out.push('</row>');
    var letters = cols.map(function (c, j) { return colLetter(j); }), types = cols.map(function (c) { return c[1]; }), rn = 1;
    rows.forEach(function (r) {
      rn++;
      var parts = ['<row r="' + rn + '">'];
      for (var j = 0; j < ncol; j++) parts.push(self.cell(letters[j] + rn, j < r.length ? r[j] : null, types[j], false));
      parts.push('</row>');
      out.push(parts.join(''));
    });
    tots.forEach(function (r) {
      rn++;
      var parts = ['<row r="' + rn + '">'];
      for (var j = 0; j < ncol; j++) parts.push(self.cell(letters[j] + rn, j < r.length ? r[j] : null, types[j], true));
      parts.push('</row>');
      out.push(parts.join(''));
    });
    out.push('</sheetData>');
    if (rows.length) out.push('<autoFilter ref="A1:' + colLetter(ncol - 1) + (rows.length + 1) + '"/>');
    out.push('<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/></worksheet>');
    return out.join('');
  };
  XlsxWriter.prototype.toBytes = async function () {
    var n = this.sheets.length, files = [], self = this;
    var ct = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>', '<Default Extension="xml" ContentType="application/xml"/>',
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'];
    for (var i = 0; i < n; i++) ct.push('<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
    ct.push('</Types>');
    files.push({ name: '[Content_Types].xml', data: ct.join('') });
    files.push({ name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>' });
    var now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    files.push({ name: 'docProps/core.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Revenue Collection Report</dc:title><dc:creator>Revenue Collection Report ' + APP_VERSION + '</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">' + now + '</dcterms:created></cp:coreProperties>' });
    files.push({ name: 'docProps/app.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Excel</Application></Properties>' });
    var wb = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>'];
    this.sheets.forEach(function (s, i) { wb.push('<sheet name="' + xmlEscapeAttr(s[0]) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'); });
    wb.push('</sheets><definedNames>');
    this.sheets.forEach(function (s, i) {
      if (s[2].length) wb.push('<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + xmlEscape(s[0]).replace(/'/g, "''") + '\'!$A$1:$' + colLetter(s[1].length - 1) + '$' + (s[2].length + 1) + '</definedName>');
    });
    wb.push('</definedNames></workbook>');
    files.push({ name: 'xl/workbook.xml', data: wb.join('') });
    var rels = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'];
    for (i = 0; i < n; i++) rels.push('<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>');
    rels.push('<Relationship Id="rId' + (n + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
    files.push({ name: 'xl/_rels/workbook.xml.rels', data: rels.join('') });
    files.push({ name: 'xl/styles.xml', data: STYLES_XML });
    this.sheets.forEach(function (s, i) { files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: self.sheetXml(s[1], s[2], s[3]) }); });
    return makeZip(files);
  };

  /* ================================================================== */
  /* Excel report tables                                                */
  /* ================================================================== */
  function metricCols(level, withTarget, isSection) {
    var cols = [['Active Consumers', 'i', 'active_consumers'], ['Smart Consumers', 'i', 'smart_consumers'],
      ['Non-Smart Consumers', 'i', 'non_smart_consumers'], ['Smart % of Active', 'p', 'smart_pct'],
      ['Smart Billed', 'i', 'smart_billed'], ['Non-Smart Billed', 'i', 'non_smart_billed'],
      ['Total Billed Consumers', 'i', 'total_billed'], ['Billing Coverage %', 'p', 'coverage'],
      ['Billed Units (kWh)', 'i', 'billed_units'], ['Units per Billed Consumer', 'u', 'units_per_billed'],
      ['Current Assessment - Demand (Rs Lakh)', 'd', 'current_assessment'],
      ['Paying Consumers', 'i', 'paying_consumers'], ['Paying % of Billed', 'p', 'paying_pct'],
      ['Receipts', 'i', 'receipts'], ['Collection (Rs Lakh)', 'd', 'collection'],
      ['Collection Efficiency %', 'p', 'efficiency'], ['Collection Gap: Demand - Collection (Rs Lakh)', 'd', 'gap'],
      ['Collection per Paying Consumer (Rs)', 'i', 'per_payer'], ['Assessment per Billed Consumer (Rs)', 'i', 'per_billed'],
      ['Share of DISCOM Demand %', 'p', 'share_demand'], ['Share of DISCOM Collection %', 'p', 'share_coll'],
      ['Efficiency vs DISCOM (points)', 'pp', 'eff_vs_base'], ['Status', 's', 'status'], ['Rank in DISCOM', 'i', 'rank']];
    if (withTarget) cols.push(['Collection Target (Rs Lakh)', 'd', 'target'], ['Target Achievement %', 'p', 'achievement']);
    cols.push(['Channel-wise Collection (Rs Lakh)', 'd', 'src_amount'], ['Counter Share %', 'p', 'counter_share'], ['Non-Counter Share %', 'p', 'noncounter_share']);
    if (isSection) cols.push(['Receipts in Source-wise report', 'i', 'src_receipts'],
      ['Difference: Source-wise - Monitoring Collection (Rs Lakh)', 'd', '_diff'],
      ['Monitoring Report Row No(s)', 't', '_monrows'], ['Source-wise Row Count', 'i', 'src_rows']);
    return cols;
  }
  function isNum(v) { return typeof v === 'number'; }
  function getv(a, k) { var v = a[k]; return v === undefined ? null : v; }
  var LEVEL_LABEL = { circle: 'Circle', division: 'Division', sub_division: 'Sub Division', section: 'Section' };

  function levelTable(dd, level) {
    var n = LEVEL_KEYLEN[level], names = ['Circle', 'Division', 'Sub Division', 'Section'].slice(0, n), counts = [];
    if (n < 2) counts.push(['No. of Divisions', 'i', 'n_div']);
    if (n < 3) counts.push(['No. of Sub Divisions', 'i', 'n_sub']);
    if (n < 4) counts.push(['No. of Sections', 'i', 'n_sec']);
    var mcols = metricCols(level, level === 'circle' || level === 'division', level === 'section');
    var cols = [['Sl.No.', 'i'], ['DISCOM', 't']].concat(names.map(function (x) { return [x, 't']; }), counts.map(function (c) { return [c[0], c[1]]; }), mcols.map(function (c) { return [c[0], c[1]]; }));
    var keys = counts.map(function (c) { return c[2]; }).concat(mcols.map(function (c) { return c[2]; }));
    var rows = [], i = 0;
    dd.units[level].forEach(function (a) {
      i++;
      a._diff = a.src_rows ? a.src_amount - a.collection : null;
      a._monrows = level === 'section' ? a.mon_rows.join(', ') : null;
      rows.push([i, dd.discom].concat(a.key, keys.map(function (k) { return blank(dd.absent, k) ? null : getv(a, k); })));
    });
    var base = dd.total, tot = ['', dd.discom, 'TOTAL'];
    for (var q = 0; q < n - 1; q++) tot.push('');
    var secKeys = Array.from(dd.sections.values()).map(function (s) { return s.key; });
    keys.forEach(function (k) {
      if (k === 'n_div' || k === 'n_sub' || k === 'n_sec') {
        var j = { n_div: 2, n_sub: 3, n_sec: 4 }[k];
        tot.push(new Set(secKeys.map(function (x) { return x.slice(0, j).join(KS); })).size);
      } else if (['rank', '_monrows', 'share_demand', 'share_coll', 'eff_vs_base', '_diff'].indexOf(k) >= 0) {
        tot.push((k === 'share_demand' || k === 'share_coll') ? 1.0 : null);
      } else if (k === 'status') tot.push(base.status);
      else if (k === 'src_rows') tot.push(sum(Array.from(dd.units[level].values()), function (a) { return a.src_rows; }));
      else if (k === 'src_receipts') tot.push(base.src_receipts);
      else tot.push(getv(base, k));
    });
    tot = tot.map(function (v, j) { return (j >= 2 + n && blank(dd.absent, keys[j - 2 - n])) ? null : v; });
    var avg = ['', dd.discom, 'AVERAGE per ' + LEVEL_LABEL[level]];
    for (q = 0; q < n - 1; q++) avg.push('');
    var units = Array.from(dd.units[level].values());
    keys.forEach(function (k) {
      var vals = units.map(function (u) { return u[k]; }).filter(isNum);
      if (blank(dd.absent, k) || ['rank', 'status', '_monrows', '_diff', 'src_rows'].indexOf(k) >= 0) avg.push(null);
      else if (k === 'efficiency') {
        var ev = units.filter(function (u) { return u.eligible; }).map(function (u) { return u.efficiency; });
        avg.push(ev.length ? sum(ev) / ev.length : null);
      } else avg.push(vals.length ? sum(vals) / vals.length : null);
    });
    return [cols, rows, [tot, avg]];
  }

  function topBottomTable(dd, S) {
    var cols = [['Level', 't'], ['List', 't'], ['Position', 'i'], ['Name', 't'], ['Circle', 't'], ['Division', 't'],
      ['Sub Division', 't'], ['Active Consumers', 'i'], ['Current Assessment (Rs Lakh)', 'd'], ['Collection (Rs Lakh)', 'd'],
      ['Collection Efficiency %', 'p'], ['Collection Gap (Rs Lakh)', 'd'], ['Status', 's'], ['Rank in DISCOM', 'i']];
    var rows = [], N = S.topN;
    LEVELS.forEach(function (lv) {
      var items = Array.from(dd.units[lv[0]].values()).filter(function (a) { return a.eligible; });
      var top = items.slice().sort(function (x, y) { return x.rank - y.rank; }).slice(0, N);
      var bottom = items.slice().sort(function (x, y) { return y.rank - x.rank; }).slice(0, N);
      var gap = items.filter(function (x) { return x.gap > 0; }).sort(function (x, y) { return y.gap - x.gap; }).slice(0, N);
      [['Top - highest efficiency', top], ['Bottom - lowest efficiency', bottom], ['Largest collection gap', gap]].forEach(function (L) {
        L[1].forEach(function (a, i) {
          var kk = a.key;
          rows.push([lv[1], L[0], i + 1, kk[kk.length - 1], kk[0], kk.length > 1 ? kk[1] : '', kk.length > 2 ? kk[2] : '',
            dd.absent.indexOf('active_consumers') >= 0 ? null : a.active_consumers, a.current_assessment, a.collection, a.efficiency, a.gap, a.status, a.rank]);
        });
      });
    });
    return [cols, rows];
  }

  function channelWideTable(dd, S) {
    var srcs = dd.sources, CS = S.counterSources;
    var cols = [['Sl.No.', 'i'], ['DISCOM', 't'], ['Circle', 't'], ['Division', 't']].concat(srcs.map(function (s) { return [s + ' (Rs Lakh)', 'd']; }),
      [['Total Channel Collection (Rs Lakh)', 'd'], ['Counter Share %', 'p'], ['Non-Counter Share %', 'p'], ['Monitoring Report Collection (Rs Lakh)', 'd']]);
    var by = new Map();
    dd.channels.forEach(function (c) {
      var k = c.key[0] + KS + c.key[1];
      if (!by.has(k)) by.set(k, new Map());
      var b = by.get(k); b.set(c.key[2], (b.get(c.key[2]) || 0) + c.amount);
    });
    var rows = [], divs = Array.from(dd.units.division.keys()), extra = Array.from(by.keys()).filter(function (k) { return !dd.units.division.has(k); });
    divs.concat(extra).forEach(function (kk, i) {
      var b = by.get(kk) || new Map(), tot = 0, cnt = 0;
      b.forEach(function (v, s) { tot += v; if (CS.has(normName(s))) cnt += v; });
      var mon = dd.units.division.has(kk) ? dd.units.division.get(kk).collection : null, p = kk.split(KS);
      rows.push([i + 1, dd.discom, p[0], p[1]].concat(srcs.map(function (s) { return b.get(s) || 0; }),
        [tot, tot ? safeDiv(cnt, tot) : null, tot ? 1 - safeDiv(cnt, tot) : null, mon]));
    });
    var tt = new Map();
    by.forEach(function (b) { b.forEach(function (v, s) { tt.set(s, (tt.get(s) || 0) + v); }); });
    var T = 0, C = 0;
    tt.forEach(function (v, s) { T += v; if (CS.has(normName(s))) C += v; });
    var total = ['', dd.discom, 'TOTAL', ''].concat(srcs.map(function (s) { return tt.get(s) || 0; }), [T, safeDiv(C, T), T ? 1 - safeDiv(C, T) : null, dd.total.collection]);
    return [cols, rows, [total]];
  }

  function channelMixTable(dds, S) {
    var CS = S.counterSources;
    var cols = [['DISCOM', 't'], ['Payment Source', 't'], ['Receipts', 'i'], ['Unique Payers (in this channel)', 'i'],
      ['Amount (Rs Lakh)', 'd'], ['Share of Collection %', 'p'], ['Average Receipt (Rs)', 'i'], ['Counter / Non-Counter', 't']];
    var rows = [], tots = [];
    function aggOf(list) {
      var agg = new Map();
      list.forEach(function (dd) { dd.channels.forEach(function (c) { var s = c.key[2]; if (!agg.has(s)) agg.set(s, [0, 0, 0]); var a = agg.get(s); a[0] += c.receipts; a[1] += c.unique_paid; a[2] += c.amount; }); });
      return agg;
    }
    function emit(name, agg, showUnique, totShare) {
      var T = 0, R = 0;
      agg.forEach(function (a) { T += a[2]; R += a[0]; });
      Array.from(agg.keys()).sort(function (x, y) { return agg.get(y)[2] - agg.get(x)[2]; }).forEach(function (s) {
        var a = agg.get(s);
        rows.push([name, s, a[0], showUnique ? a[1] : null, a[2], safeDiv(a[2], T), safeDiv(a[2] * 1e5, a[0]), CS.has(normName(s)) ? 'Counter' : 'Non-Counter']);
      });
      tots.push([name, 'TOTAL', R, null, T, totShare(T), safeDiv(T * 1e5, R), '']);
    }
    dds.forEach(function (dd) {
      if (!dd.channels.size) return;
      emit(dd.discom, aggOf([dd]), !!(dd.src && ('unique_paid' in dd.src.colmap)), function (T) { return T ? 1.0 : null; });
    });
    if (dds.filter(function (d) { return d.channels.size; }).length > 1) emit('ALL DISCOMS', aggOf(dds), true, function () { return 1.0; });
    return [cols, rows, tots];
  }

  function bandsTable(dds) {
    var cols = [['DISCOM', 't'], ['Level', 't'], ['Status Band', 's'], ['Units', 'i'], ['% of Units', 'p'], ['Active Consumers', 'i'],
      ['Current Assessment (Rs Lakh)', 'd'], ['Collection (Rs Lakh)', 'd'], ['Collection Efficiency %', 'p']];
    var rows = [], groups = dds.map(function (dd) { return [dd.discom, [dd]]; });
    if (dds.length > 1) groups.push(['ALL DISCOMS', dds]);
    groups.forEach(function (g) {
      LEVELS.forEach(function (lv) {
        var units = [];
        g[1].forEach(function (dd) { dd.units[lv[0]].forEach(function (a) { units.push(a); }); });
        var N = units.length;
        STATUS_ORDER.forEach(function (st) {
          var us = units.filter(function (a) { return a.status === st; });
          if (!us.length && st === 'Negative Demand') return;
          var A = sum(us, function (a) { return a.current_assessment; }), C = sum(us, function (a) { return a.collection; });
          rows.push([g[0], lv[1], st, us.length, safeDiv(us.length, N), sum(us, function (a) { return a.active_consumers; }), A, C, A > 0 ? safeDiv(C, A) : null]);
        });
      });
    });
    return [cols, rows];
  }

  function segmentTable(dds, combined) {
    var cols = [['DISCOM', 't'], ['Consumer Segment', 't'], ['Active Consumers', 'i'], ['Share of Active %', 'p'],
      ['Billed Consumers', 'i'], ['Billing Coverage %', 'p'], ['Share of Billed %', 'p']];
    var rows = [], groups = dds.map(function (dd) { return [dd.discom, dd.total]; });
    if (combined) groups.push(['ALL DISCOMS', combined]);
    var absentOf = {};
    dds.forEach(function (dd) { absentOf[dd.discom] = dd.absent; });
    absentOf['ALL DISCOMS'] = uniqSorted([].concat.apply([], dds.map(function (dd) { return dd.absent; })));
    var need = ['active_consumers', 'smart_consumers', 'non_smart_consumers', 'smart_billed', 'non_smart_billed', 'total_billed'];
    groups.forEach(function (g) {
      var name = g[0], t = g[1];
      if (need.some(function (f) { return (absentOf[name] || []).indexOf(f) >= 0; })) { rows.push([name, 'Meter-type figures are not in the file', null, null, null, null, null]); return; }
      [['Smart meter', t.smart_consumers, t.smart_billed], ['Non-smart meter', t.non_smart_consumers, t.non_smart_billed], ['All consumers', t.active_consumers, t.total_billed]].forEach(function (x) {
        rows.push([name, x[0], x[1], safeDiv(x[1], t.active_consumers), x[2], safeDiv(x[2], x[1]), safeDiv(x[2], t.total_billed)]);
      });
    });
    return [cols, rows];
  }

  function targetsTable(dds) {
    var cols = [['DISCOM', 't'], ['Circle', 't'], ['Division', 't'], ['Month', 't'], ['Collection Target (Rs Lakh)', 'd'],
      ['Collection (Rs Lakh)', 'd'], ['Target Achievement %', 'p'], ['Balance to Target (Rs Lakh)', 'd']];
    var rows = [], tots = [];
    dds.forEach(function (dd) {
      var anyT = false;
      dd.units.division.forEach(function (a) {
        if (a.target) { anyT = true; rows.push([dd.discom, a.key[0], a.key[1], dd.targetMonth, a.target, a.collection, a.achievement, a.target - a.collection]); }
      });
      if (anyT) {
        var tp = dd.total.target_partial || 0, cp = sum(Array.from(dd.units.division.values()).filter(function (a) { return a.target; }), function (a) { return a.collection; });
        tots.push([dd.discom, '', 'TOTAL (Divisions with target)', dd.targetMonth, tp, cp, safeDiv(cp, tp), tp - cp]);
      } else rows.push([dd.discom, '', 'No targets set in the targets list for ' + dd.targetMonth, dd.targetMonth, null, null, null, null]);
    });
    return [cols, rows, tots];
  }

  var SUMMARY_ROWS = [
    ['Circles', 'i', function (dd) { return dd ? dd.units.circle.size : null; }],
    ['Divisions', 'i', function (dd) { return dd ? dd.units.division.size : null; }],
    ['Sub Divisions', 'i', function (dd) { return dd ? dd.units.sub_division.size : null; }],
    ['Sections', 'i', function (dd) { return dd ? dd.units.section.size : null; }],
    ['Active Consumers', 'i', function (dd, t) { return t.active_consumers; }],
    ['Smart Consumers', 'i', function (dd, t) { return t.smart_consumers; }],
    ['Smart % of Active', 'p', function (dd, t) { return t.smart_pct; }],
    ['Total Billed Consumers', 'i', function (dd, t) { return t.total_billed; }],
    ['Billing Coverage % (Billed / Active)', 'p', function (dd, t) { return t.coverage; }],
    ['Billed Units (kWh)', 'i', function (dd, t) { return t.billed_units; }],
    ['Current Assessment - Demand (Rs Lakh)', 'd', function (dd, t) { return t.current_assessment; }],
    ['Collection (Rs Lakh)', 'd', function (dd, t) { return t.collection; }],
    ['Collection Efficiency % (Collection / Demand)', 'p', function (dd, t) { return t.efficiency; }],
    ['Collection Gap: Demand - Collection (Rs Lakh)', 'd', function (dd, t) { return t.gap; }],
    ['Paying Consumers', 'i', function (dd, t) { return t.paying_consumers; }],
    ['Paying % of Billed Consumers', 'p', function (dd, t) { return t.paying_pct; }],
    ['Receipts', 'i', function (dd, t) { return t.receipts; }],
    ['Collection per Paying Consumer (Rs)', 'i', function (dd, t) { return t.per_payer; }],
    ['Assessment per Billed Consumer (Rs)', 'i', function (dd, t) { return t.per_billed; }],
    ['Channel-wise Collection, Source-wise report (Rs Lakh)', 'd', function (dd, t) { return t.src_amount ? t.src_amount : null; }],
    ['Counter Share of Collection %', 'p', function (dd, t) { return t.counter_share; }],
    ['Non-Counter (Digital / Agent) Share %', 'p', function (dd, t) { return t.noncounter_share; }],
    ['Collection Target (Rs Lakh)', 'd', function (dd, t) { return t.target === undefined ? null : t.target; }],
    ['Target Achievement %', 'p', function (dd, t) { return t.achievement === undefined ? null : t.achievement; }]
  ];
  var SUMMARY_KEY = { 'Active Consumers': 'active_consumers', 'Smart Consumers': 'smart_consumers', 'Smart % of Active': 'smart_pct', 'Total Billed Consumers': 'total_billed', 'Billing Coverage % (Billed / Active)': 'coverage', 'Billed Units (kWh)': 'billed_units', 'Paying Consumers': 'paying_consumers', 'Paying % of Billed Consumers': 'paying_pct', 'Receipts': 'receipts', 'Collection per Paying Consumer (Rs)': 'per_payer', 'Assessment per Billed Consumer (Rs)': 'per_billed' };
  var COUNT_LEVEL = { 'Circles': 'circle', 'Divisions': 'division', 'Sub Divisions': 'sub_division', 'Sections': 'section' };
  function pct1(x) { return (x * 100).toFixed(1) + '%'; }

  function summaryTable(dds, combined, S, reportDate, issues) {
    var heads = dds.map(function (dd) { return dd.discom; }).concat(combined ? ['ALL DISCOMS'] : []);
    var cols = [['Indicator', 't']].concat(heads.map(function (h) { return [h, 't']; }));
    var rows = [[new Cell('Report as on', 't')].concat(heads.map(function () { return new Cell(dmy(reportDate), 't'); }))];
    var pairs = dds.map(function (dd) { return [dd, dd.total]; }).concat(combined ? [[null, combined]] : []);
    SUMMARY_ROWS.forEach(function (sr) {
      var lab = sr[0], typ = sr[1], fn = sr[2], vals = [];
      pairs.forEach(function (p) {
        var dd = p[0], t = p[1], v;
        if (dd === null && (lab in COUNT_LEVEL)) v = sum(dds, function (x) { return x.units[COUNT_LEVEL[lab]].size; });
        else v = fn(dd, t);
        var gone = (dd !== null ? [dd] : dds).filter(function (x) { return blank(x.absent, SUMMARY_KEY[lab] || ''); });
        if (gone.length) { vals.push(new Cell('Not in file', 't')); return; }
        if ((v === null || v === undefined) && lab.indexOf('Target') >= 0) { vals.push(new Cell('Not set', 't')); return; }
        vals.push(new Cell(v === undefined ? null : v, typ));
      });
      rows.push([lab].concat(vals));
    });
    [['division', 'Division'], ['sub_division', 'Sub Division'], ['section', 'Section']].forEach(function (lv) {
      var vals = [], best = [], worst = [], allu = [];
      function firstBy(el, better) { var b = null; el.forEach(function (a) { if (b === null || better(a, b)) b = a; }); return b; }
      function lab2(a) { return a ? a.key[a.key.length - 1] + ' (' + pct1(a.efficiency) + ')' : null; }
      dds.forEach(function (dd) {
        var el = Array.from(dd.units[lv[0]].values()).filter(function (a) { return a.eligible; });
        allu.push(el);
        vals.push(new Cell(el.length ? sum(el, function (a) { return a.efficiency; }) / el.length : null, 'p'));
        best.push(new Cell(lab2(firstBy(el, function (a, b) { return a.rank < b.rank; })), 't'));
        worst.push(new Cell(lab2(firstBy(el, function (a, b) { return a.rank > b.rank; })), 't'));
      });
      if (combined) {
        var el = [].concat.apply([], allu);
        vals.push(new Cell(el.length ? sum(el, function (a) { return a.efficiency; }) / el.length : null, 'p'));
        best.push(new Cell(lab2(firstBy(el, function (a, b) { return a.efficiency > b.efficiency; })), 't'));
        worst.push(new Cell(lab2(firstBy(el, function (a, b) { return a.efficiency < b.efficiency; })), 't'));
      }
      rows.push(['Average ' + lv[1] + ' Collection Efficiency % (simple mean of ranked units)'].concat(vals));
      rows.push(['Best ' + lv[1] + ' (Collection Efficiency)'].concat(best));
      rows.push(['Weakest ' + lv[1] + ' (Collection Efficiency)'].concat(worst));
    });
    ['division', 'section'].forEach(function (lvl) {
      STATUS_ORDER.slice(0, 5).forEach(function (st) {
        var vals = dds.map(function (dd) { return new Cell(Array.from(dd.units[lvl].values()).filter(function (a) { return a.status === st; }).length, 'i'); });
        if (combined) vals.push(new Cell(sum(vals, function (v) { return v.v; }), 'i'));
        rows.push([(lvl === 'division' ? 'Divisions - ' : 'Sections - ') + st].concat(vals));
      });
    });
    var vals = dds.map(function (dd) { return new Cell(issues.n(FAIL, dd.discom) ? FAIL : (issues.n(WARN, dd.discom) ? WARN : PASS), 'r'); });
    if (combined) vals.push(new Cell(issues.n(FAIL) ? FAIL : (issues.n(WARN) ? WARN : PASS), 'r'));
    rows.push(['Validation result (see Reconciliation and Data_Issues)'].concat(vals));
    return [cols, rows];
  }

  function rawMonitoringTable(dd) {
    var pf = dd.mon;
    var cols = [['File Row No.', 'i'], ['DISCOM', 't'], ['Division', 't'], ['Sub Division', 't'], ['Section', 't'],
      ['Active Consumers', 'i'], ['Smart Consumers', 'i'], ['Non-Smart Consumers', 'i'], ['Smart Billed', 'i'],
      ['Non-Smart Billed', 'i'], ['Total Billed Consumers', 'i'], ['Billed Units', 'd'], ['Current Assessment (Rs Lakh)', 'd'],
      ['Paying Consumers', 'i'], ['Receipts', 'i'], ['Collection (Rs Lakh)', 'd']];
    var rows = pf.records.map(function (r) { return [r._row, dd.discom, r.division, r.sub_division, r.section].concat(MON_NUM.map(function (f) { return getv(r, f); })); });
    var tots = [];
    if (pf.declaredTotal) tots.push([pf.totalRowNo, dd.discom, 'GRAND TOTAL ROW OF FILE', '', ''].concat(MON_NUM.map(function (f) { return getv(pf.declaredTotal, f); })));
    return [cols, rows, tots];
  }
  function rawSourceTable(dd) {
    var pf = dd.src;
    var cols = [['File Row No.', 'i'], ['DISCOM', 't'], ['Circle', 't'], ['Division', 't'], ['Sub Division', 't'], ['Section', 't'],
      ['Payment Source', 't'], ['No. of Receipts', 'i'], ['Unique Paid Count', 'i'], ['Amount Collected (as in file)', 'd'], ['Amount Collected (Rs Lakh)', 'd']];
    function orig(r) { return r.amount_orig !== undefined ? r.amount_orig : getv(r, 'amount'); }
    var rows = pf.records.map(function (r) {
      return [r._row, r.discom || dd.discom, r.circle === undefined ? '' : r.circle, r.division, r.sub_division, r.section, r.payment_source,
        getv(r, 'receipts'), getv(r, 'unique_paid'), orig(r), getv(r, 'amount')];
    });
    var tots = [];
    if (pf.declaredTotal) { var t = pf.declaredTotal; tots.push([pf.totalRowNo, dd.discom, 'GRAND TOTAL ROW OF FILE', '', '', '', '', getv(t, 'receipts'), getv(t, 'unique_paid'), orig(t), getv(t, 'amount')]); }
    return [cols, rows, tots];
  }
  function notesTable(S) {
    var cols = [['Item', 't'], ['Meaning / Value', 't']];
    var rows = [
      ['Current Assessment (Demand)', 'Total current assessment of the period as given in the Monitoring report (Rs Lakh).'],
      ['Collection', 'Total collection in the Monitoring report (Rs Lakh). It includes payments against arrears, so it can be more than the current assessment.'],
      ['Collection Efficiency %', 'Collection / Current Assessment x 100. Shown only where Current Assessment is more than zero.'],
      ['Collection Gap', 'Current Assessment - Collection. A negative gap means collection was more than the current assessment.'],
      ['Billing Coverage %', 'Total Billed Consumers / Active Consumers.'],
      ['Paying % of Billed', 'Paying Consumers / Total Billed Consumers. Can be above 100% because consumers also pay old dues.'],
      ['Channel-wise Collection', 'Amount in the Source-wise Collection report (converted from Rupees to Rs Lakh).'],
      ['Counter Share %', 'Collection through the sources listed as counter in the settings (' + Array.from(S.counterSources).sort().join(', ') + ') / channel-wise collection.'],
      ['Efficiency vs DISCOM (points)', "Unit's Collection Efficiency minus the DISCOM's Collection Efficiency, in percentage points."],
      ['Status bands', 'Excellent >= ' + (S.thExcellent * 100).toFixed(0) + '%, Good >= ' + (S.thGood * 100).toFixed(0) + '%, Average >= ' + (S.thAverage * 100).toFixed(0) + "%, Poor below that. 'No Billing' = zero current assessment. 'Negative Demand' = assessment below zero (credits)."],
      ['Rank in DISCOM', '1 = highest Collection Efficiency among units with at least ' + fmtNum(S.minRankConsumers, 0) + ' active consumers and current assessment above zero.'],
      ['TOTAL row', 'Sum of all units; percentages are worked out from the sums (not averaged).'],
      ['AVERAGE row', 'Simple average per unit. Collection Efficiency average uses only ranked units.'],
      ['Unique Payers', 'Counted channel by channel in the Source-wise report. A consumer paying through two channels is counted in both, so channel figures are not added into one consumer total.'],
      ['Same name twice', "Where the Monitoring report lists the same Division / Sub Division / Section twice with different figures, the rows are added together, because the file's own Grand Total includes both."],
      ['Circle', 'Taken from the master list (Config_Master); if missing there, from the Source-wise report.'],
      ['Not in the files', 'Report date, tariff category (Domestic, Commercial etc.), arrears / outstanding balance and targets are not in the source files. The date is entered on the page; targets come from the targets list (Config_Targets).'],
      ['Grand Total rows', "The files' own Grand Total rows are not counted; they are used only to cross-check the recount."]
    ];
    return [cols, rows];
  }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function stamp(d, withTime) {
    var s = two(d.getDate()) + '-' + two(d.getMonth() + 1) + '-' + d.getFullYear();
    return withTime ? s + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()) : s;
  }
  function infoTable(dds, reportDate, started, S, issues) {
    var cols = [['Item', 't'], ['Value', 't']];
    var rows = [['Report as on', dmy(reportDate)], ['Prepared at', stamp(started, true)], ['App version', APP_VERSION],
      ['DISCOMs in this report', dds.map(function (d) { return d.discom; }).join(', ')],
      ['Checks failed', String(issues.n(FAIL))], ['Warnings', String(issues.n(WARN))], ['Settings from', S.source]];
    dds.forEach(function (dd) {
      [dd.mon, dd.src].forEach(function (pf) {
        if (!pf) return;
        rows.push([dd.discom + ' - ' + S.profiles[pf.kind].title,
          pf.name + ' | rows read ' + pf.rowsRead + ', data rows ' + pf.rowsKept + ' | heading ' + (pf.headerRow ? 'row ' + pf.headerRow : 'none (column order from settings)') +
          ' | Grand Total row ' + (pf.totalRowNo ? 'row ' + pf.totalRowNo : 'not found') + ' | SHA-256 ' + (pf.sha256 || '').slice(0, 16)]);
      });
    });
    return [cols, rows];
  }

  /** Builds the workbook. Returns {tables: [[name, cols, rows, tots]], bytes()} */
  function buildWorkbook(dds, combined, S, issues, reportDate, started) {
    var x = new XlsxWriter(), t;
    t = summaryTable(dds, combined, S, reportDate, issues); x.addTable('Summary', t[0], t[1]);
    t = infoTable(dds, reportDate, started, S, issues); x.addTable('Report_Info', t[0], t[1]);
    var rcCols = [['DISCOM', 't'], ['Check', 't'], ['Unit', 't'], ['Figure in file / first count', 'd'], ['Recount / second figure', 'd'],
      ['Difference', 'd'], ['Allowed difference', 'd'], ['Result', 'r'], ['Note', 't']];
    var rcRows = [].concat.apply([], dds.map(function (dd) { return dd.recon; }));
    if (combined) {
      var s = sum(dds, function (dd) { return dd.total.collection; });
      rcRows.push(['ALL DISCOMS', 'Combined collection = sum of DISCOM collections', 'Rs Lakh', s, combined.collection, combined.collection - s, 0.0001, Math.abs(combined.collection - s) < 0.0001 ? PASS : FAIL, '']);
      s = sum(dds, function (dd) { return dd.total.current_assessment; });
      rcRows.push(['ALL DISCOMS', 'Combined demand = sum of DISCOM demand', 'Rs Lakh', s, combined.current_assessment, combined.current_assessment - s, 0.0001, Math.abs(combined.current_assessment - s) < 0.0001 ? PASS : FAIL, '']);
    }
    x.addTable('Reconciliation', rcCols, rcRows);
    var issCols = [['Severity', 'r'], ['DISCOM', 't'], ['File', 't'], ['Row(s) in file', 't'], ['Check', 't'], ['Detail', 't']];
    var order = { FAIL: 0, WARN: 1, INFO: 2 };
    var issRows = issues.items.map(function (it, i) { return [it, i]; }).sort(function (a, b) {
      var oa = order[a[0].severity] === undefined ? 3 : order[a[0].severity], ob = order[b[0].severity] === undefined ? 3 : order[b[0].severity];
      return oa - ob || a[1] - b[1];
    }).map(function (p) { var it = p[0]; return [it.severity, it.discom || '', basename(it.file || ''), it.row ? String(it.row) : '', it.check, it.detail]; });
    if (!issRows.length) issRows = [[PASS, '', '', '', 'All checks', 'No problems found']];
    x.addTable('Data_Issues', issCols, issRows);
    dds.forEach(function (dd) {
      [['circle', 'Circle'], ['division', 'Division'], ['sub_division', 'SubDivision'], ['section', 'Section']].forEach(function (lv) {
        var r = levelTable(dd, lv[0]); x.addTable(dd.discom + '_' + lv[1], r[0], r[1], r[2]);
      });
      if (dd.channels.size) { var c = channelWideTable(dd, S); x.addTable(dd.discom + '_Channels', c[0], c[1], c[2]); }
      var tb = topBottomTable(dd, S); x.addTable(dd.discom + '_Top_Bottom', tb[0], tb[1]);
    });
    t = channelMixTable(dds, S); if (t[1].length) x.addTable('Channel_Mix', t[0], t[1], t[2]);
    t = bandsTable(dds); x.addTable('Performance_Bands', t[0], t[1]);
    t = segmentTable(dds, combined); x.addTable('Consumer_Segment', t[0], t[1]);
    t = targetsTable(dds); x.addTable('Targets', t[0], t[1], t[2]);
    dds.forEach(function (dd) {
      if (dd.mon && dd.mon.rowsKept <= S.maxTraceRows) { var m = rawMonitoringTable(dd); x.addTable(dd.discom + '_Monitoring_Data', m[0], m[1], m[2]); }
      if (dd.src && dd.src.rowsKept <= S.maxTraceRows) { var r = rawSourceTable(dd); x.addTable(dd.discom + '_SourceWise_Data', r[0], r[1], r[2]); }
    });
    t = notesTable(S); x.addTable('Notes', t[0], t[1]);
    return x;
  }

  /* ================================================================== */
  /* Whole job: read -> check -> calculate -> Excel -> upload data      */
  /* ================================================================== */
  var SECTION_COLS = ['Circle', 'Division', 'Sub Division', 'Section', 'Active Consumers', 'Smart Consumers', 'Non-Smart Consumers',
    'Smart Billed', 'Non-Smart Billed', 'Total Billed', 'Billed Units', 'Current Assessment', 'Paying Consumers',
    'Receipts', 'Collection', 'Channel Collection', 'Counter Collection', 'Channel Receipts'];
  var SECTION_FIELDS = ['active_consumers', 'smart_consumers', 'non_smart_consumers', 'smart_billed', 'non_smart_billed', 'total_billed',
    'billed_units', 'current_assessment', 'paying_consumers', 'receipts', 'collection', 'src_amount', 'counter_amount', 'src_receipts'];
  var CHANNEL_COLS = ['Circle', 'Division', 'Payment Source', 'Receipts', 'Unique Payers', 'Amount'];
  function rnd(v, f) {
    if (f === 'current_assessment' || f === 'collection' || f === 'src_amount' || f === 'counter_amount') return pyRound(v, 5);
    if (f === 'billed_units') return pyRound(v, 2);
    return Math.abs(v - Math.round(v)) < 1e-9 ? Math.round(v) : pyRound(v, 4);
  }
  function localIso(d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + 'T' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()); }

  function buildPayload(res, S, started) {
    var out = { version: 1, appVersion: APP_VERSION, period: res.reportDate, preparedAt: localIso(started), sectionCols: SECTION_COLS, channelCols: CHANNEL_COLS,
      discoms: {}, rules: { excellent: S.thExcellent, good: S.thGood, average: S.thAverage, minRankConsumers: S.minRankConsumers, counterSources: Array.from(S.counterSources).sort() } };
    res.dds.forEach(function (dd) {
      var secs = [], chans = [];
      dd.sections.forEach(function (u) { secs.push(u.key.concat(SECTION_FIELDS.map(function (f) { return rnd(u[f], f); }))); });
      dd.channels.forEach(function (c) { chans.push([c.key[0], c.key[1], c.key[2], Math.round(c.receipts), Math.round(c.unique_paid), pyRound(c.amount, 5)]); });
      var tot = {};
      SECTION_FIELDS.forEach(function (f, j) { tot[f] = pyRound(sum(secs, function (r) { return r[4 + j]; }), 5); });
      tot.sections = secs.length; tot.channelRows = chans.length; tot.channelAmount = pyRound(sum(chans, function (c) { return c[5]; }), 5);
      var tgts = [];
      dd.units.division.forEach(function (a) { if (a.target !== null && a.target !== undefined) tgts.push([dd.targetMonth, a.key[0], a.key[1], pyRound(a.target, 5)]); });
      var files = [];
      [dd.mon, dd.src].forEach(function (pf) { if (pf) files.push({ name: pf.name, kind: pf.kind, sha256: pf.sha256, rows: pf.rowsKept }); });
      out.discoms[dd.discom] = { sections: secs, channels: chans, targets: tgts, totals: tot, files: files,
        checks: { fail: res.issues.n(FAIL, dd.discom), warn: res.issues.n(WARN, dd.discom) }, absent: dd.absent.slice() };
    });
    return out;
  }

  /**
   * selection = {DISCOM: {monitoring: {name, bytes}, sourcewise: {name, bytes}}}
   * reportDate = 'YYYY-MM-DD'. Returns res with .workbook (XlsxWriter), .reportName, .payload (only when no check failed).
   */
  async function runJob(selection, reportDate, S, opts) {
    opts = opts || {};
    var log = opts.log || function () {}, started = opts.now || new Date();
    var res = { reportDate: reportDate, dds: [], combined: null, issues: new Issues(), failCount: 0, warnCount: 0, payload: null, workbook: null, reportName: null, summaryLines: [], error: null };
    var issues = res.issues;
    var today = opts.today || (started.getFullYear() + '-' + two(started.getMonth() + 1) + '-' + two(started.getDate()));
    if (reportDate > today) issues.add(FAIL, '', null, null, 'Report date', 'The report date ' + dmy(reportDate) + ' is in the future');
    if (daysBetween(reportDate, today) > 400) issues.add(WARN, '', null, null, 'Report date', 'The report date is more than 400 days old');
    S.errors.concat(S.targetErrors || []).forEach(function (e) { issues.add(WARN, '', 'config', null, 'Settings', e); });
    var seen = {}, dds = [];
    for (var di = 0; di < S.discoms.length; di++) {
      var d = S.discoms[di], sel = selection[d] || {}, mf = sel.monitoring, sf = sel.sourcewise;
      if (!mf && !sf) continue;
      if (!mf) { issues.add(FAIL, d, sf.name, null, 'Files', 'Only the Source-wise report was chosen for ' + d + '. The Monitoring report is also needed.'); continue; }
      var dd = new DiscomData(d), kinds = [['monitoring', mf], ['sourcewise', sf]];
      for (var ki = 0; ki < kinds.length; ki++) {
        var kind = kinds[ki][0], file = kinds[ki][1];
        if (!file) continue;
        log(d + ': reading ' + file.name + ' ...');
        var pf = await readReportFile(file, d, kind, S, issues);
        if (pf.sha256 && seen[pf.sha256]) { issues.add(FAIL, d, file.name, null, 'Same file twice', 'This file was already chosen as ' + seen[pf.sha256]); pf.fatal = 'same file twice'; }
        else if (pf.sha256) seen[pf.sha256] = d + ' ' + S.profiles[kind].title;
        if (pf.fatal) { log(d + ': ' + pf.fatal, 'error'); if (kind === 'monitoring') { dd = null; break; } continue; }
        log(d + ': ' + pf.rowsKept + ' data rows read (' + S.profiles[pf.kind].title + ')', 'ok');
        if (kind === 'monitoring') dd.mon = pf; else dd.src = pf;
      }
      if (!dd) continue;
      buildDiscom(dd, S, issues, reportDate);
      computeUnits(dd, S);
      dds.push(dd);
    }
    res.dds = dds;
    if (!dds.length) {
      var fails = issues.items.filter(function (i) { return i.severity === FAIL; }).map(function (i) { return i.detail; }).join('; ').slice(0, 600);
      res.error = 'No report could be made. ' + (fails || 'Choose at least one Monitoring report.');
      res.failCount = issues.n(FAIL);
      return res;
    }
    res.combined = dds.length > 1 ? combineTotals(dds, S) : null;
    res.failCount = issues.n(FAIL); res.warnCount = issues.n(WARN);
    res.reportName = 'Revenue_Collection_Report_' + dmy(reportDate) + '_' + dds.map(function (x) { return x.discom; }).join('_') + (res.failCount ? '_CHECKS_FAILED' : '') + '.xlsx';
    log('Writing the Excel report ...');
    res.workbook = buildWorkbook(dds, res.combined, S, issues, reportDate, started);
    dds.forEach(function (x) {
      var t = x.total;
      res.summaryLines.push(x.discom + ': Demand Rs ' + fmtNum(t.current_assessment) + ' lakh, Collection Rs ' + fmtNum(t.collection) + ' lakh, Efficiency ' + (t.efficiency !== null ? pct1(t.efficiency) : '-'));
    });
    if (res.failCount === 0) res.payload = buildPayload(res, S, started);
    return res;
  }

  function keyWarnings(res) { return res.issues.items.filter(function (i) { return i.severity === WARN && i.check === 'Reports do not agree'; }); }

  /**
   * Works out the DISCOM and report type of each file from its contents.
   * files = [{name, bytes}]. Returns {selection, rows, errors}.
   */
  async function sortFiles(files, S) {
    var infos = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i], info = { file: f, name: f.name, kind: null, discom: '', rows: 0, divs: new Set(), note: '', ok: false, kindTitle: '', sha: null, named: new Set() };
      var pf = await readReportFile(f, '', null, S, new Issues());
      info.sha = pf.sha256;
      if (pf.fatal || !pf.kind) { info.note = 'Not recognised: ' + (pf.fatal || 'unknown layout'); infos.push(info); continue; }
      info.kind = pf.kind; info.rows = pf.rowsKept; info.kindTitle = S.profiles[pf.kind].title;
      pf.records.forEach(function (r) { if (r.division) info.divs.add(S.alias('', 'division', r.division)); if (r.discom) info.named.add(normName(r.discom)); });
      infos.push(info);
    }
    var known = {};
    S.discoms.forEach(function (d) { known[d] = new Set(Object.keys(S.master.divCircle[d] || {})); });
    infos.forEach(function (info) {
      if (info.named.size === 1) { var d = Array.from(info.named)[0]; if (known[d]) info.divs.forEach(function (x) { known[d].add(x); }); }
    });
    infos.forEach(function (info) {
      if (!info.kind) return;
      var nm = Array.from(info.named).sort();
      if (nm.length > 1) { info.note = 'Holds more than one DISCOM (' + nm.join(', ') + '); give one file per DISCOM'; return; }
      if (nm.length === 1) {
        if (S.discoms.indexOf(nm[0]) < 0) { info.note = "DISCOM '" + nm[0] + "' is not in the settings"; return; }
        info.discom = nm[0]; info.ok = true; return;
      }
      var scores = S.discoms.map(function (d) { var n = 0; info.divs.forEach(function (x) { if (known[d].has(x)) n++; }); return [n, d]; });
      scores.sort(function (a, b) { return b[0] - a[0] || (b[1] < a[1] ? -1 : b[1] > a[1] ? 1 : 0); });
      var best = scores[0] || [0, null], second = scores.length > 1 ? scores[1][0] : 0;
      if (best[0] === 0) info.note = 'DISCOM not found: its Divisions are not in the master list';
      else if (best[0] < 2 * second) info.note = 'DISCOM not clear: Divisions of more than one DISCOM';
      else {
        info.discom = best[1]; info.ok = true;
        var share = best[0] * 100 / Math.max(1, info.divs.size);
        if (share < 90) info.note = share.toFixed(0) + '% of Divisions matched';
      }
    });
    var sel = {}, errors = [], seenSha = {};
    infos.forEach(function (info) {
      if (info.sha && seenSha[info.sha]) { info.ok = false; info.note = 'Same file as ' + seenSha[info.sha]; }
      else if (info.sha) seenSha[info.sha] = info.name;
      if (!info.ok) { errors.push(info.name + ': ' + (info.note || 'not recognised')); return; }
      var slot = sel[info.discom] = sel[info.discom] || {};
      if (slot[info.kind]) {
        info.ok = false; info.note = 'Two ' + info.kindTitle + ' files for ' + info.discom;
        errors.push(slot[info.kind].name + ' and ' + info.name + ' are both the ' + info.kindTitle + ' of ' + info.discom + '. Keep only one.');
        return;
      }
      slot[info.kind] = info.file;
      if (!info.note) info.note = 'Ready';
    });
    Object.keys(sel).forEach(function (d) {
      var slot = sel[d];
      if (!slot.monitoring) {
        errors.push(d + ': the Billing & Collection Monitoring report is missing (it is needed).');
        infos.forEach(function (info) { if (info.ok && info.discom === d) info.note = 'Monitoring report of ' + d + ' also needed'; });
      } else if (!slot.sourcewise) {
        infos.forEach(function (info) { if (info.ok && info.discom === d) info.note = 'Ready (no Source-wise report: payment channels not shown)'; });
      }
    });
    var order = {}; S.discoms.forEach(function (d, i) { order[d] = i; });
    infos = infos.map(function (x, i) { x._i = i; return x; }).sort(function (a, b) {
      return ((a.ok ? 0 : 1) - (b.ok ? 0 : 1)) || ((order[a.discom] === undefined ? 99 : order[a.discom]) - (order[b.discom] === undefined ? 99 : order[b.discom])) ||
        ((a.kind === 'monitoring' ? 0 : 1) - (b.kind === 'monitoring' ? 0 : 1)) || (a._i - b._i);
    });
    var rows = infos.map(function (x) { return { name: x.name, discom: x.discom, kindTitle: x.kindTitle, kind: x.kind, rows: x.rows, note: x.note, ok: x.ok }; });
    return { selection: sel, rows: rows, errors: errors };
  }

  /** Same integrity string as the desktop app: SHA-256 of the JSON text of the data. */
  async function packUpload(payload, password) {
    var data = JSON.stringify(payload);
    var sha = await sha256Hex(utf8.encode(data));
    return JSON.stringify({ action: 'upload', password: password, sha256: sha, data: data });
  }

  return {
    APP_VERSION: APP_VERSION, PASS: PASS, WARN: WARN, FAIL: FAIL, INFO: INFO,
    makeSettings: makeSettings, parseIni: parseIni, runJob: runJob, sortFiles: sortFiles, keyWarnings: keyWarnings,
    buildPayload: buildPayload, packUpload: packUpload, readXlsxRows: readXlsxRows, fileRows: fileRows,
    sha256Hex: sha256Hex, fmtNum: fmtNum, dmy: dmy, parseDate: parseDate, normName: normName, makeZip: makeZip,
    _internals: { Issues: Issues, readReportFile: readReportFile, XlsxWriter: XlsxWriter, Cell: Cell }
  };
});
