/** @OnlyCurrentDoc Google only grants access to this one spreadsheet. */

/* Zee Roo Cup Club parlay record. Paste this into a Google Sheet's Apps Script editor.
   Setup steps are in SETUP.md next to this file.

   "Parlays" holds one row per week. "Log" gets a new row on every save and is never
   changed, so there is always a record of who entered what and when.
   The league passcode lives in Script Properties, never in this file. */

var PARLAYS = 'Parlays';
var LOG = 'Log';
var HEAD = ['Id', 'Season', 'Week', 'Placed by', 'Odds', 'Payout', 'Legs', 'Updated', 'Updated by', 'Data (do not edit)'];
var RESULTS = ['', 'hit', 'miss', 'void'];
var MAX_BAD_TRIES = 30; // wrong passcodes allowed per 10 minutes

// Run this once from the editor. It makes the two tabs and asks for permission.
function setup() {
  sheet_(PARLAYS);
  sheet_(LOG);
}

function doGet() {
  try {
    return json_({ok: true, parlays: readAll_()});
  } catch (err) {
    return json_({ok: false, error: 'Could not read the parlay sheet.'});
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return json_({ok: false, error: 'Someone else is saving. Try again in a moment.'});
  }
  try {
    var req = JSON.parse(e.postData.contents);
    var bad = checkPasscode_(req.passcode);
    if (bad) return json_({ok: false, error: bad, badPasscode: true});
    var saved = save_(req);
    return json_({ok: true, parlay: saved, parlays: readAll_()});
  } catch (err) {
    return json_({ok: false, error: err && err.userMessage ? err.userMessage : 'Could not save that parlay.'});
  } finally {
    lock.releaseLock();
  }
}

function checkPasscode_(given) {
  var want = PropertiesService.getScriptProperties().getProperty('PASSCODE');
  if (!want) return 'No league passcode is set up yet.';
  var cache = CacheService.getScriptCache();
  var tries = Number(cache.get('bad') || 0);
  if (tries >= MAX_BAD_TRIES) return 'Too many wrong passcodes. Try again in 10 minutes.';
  if (String(given || '') === String(want)) return '';
  cache.put('bad', String(tries + 1), 600);
  return 'Wrong league passcode.';
}

// Only the fields that were sent change, so two people can add legs at the same time.
function save_(req) {
  var season = whole_(req.season, 2016, 2100, 'season');
  var week = whole_(req.week, 1, 18, 'week');
  var id = season + '-' + week;
  var ch = req.changes || {};
  var sh = sheet_(PARLAYS);
  var found = find_(sh, id);
  var p = found.data || {id: id, season: season, week: week, legs: {}, odds: null, payout: null};

  if (req.placedBy) p.placedBy = ownerId_(req.placedBy);
  if (req.placedByName) p.placedByName = text_(req.placedByName, 60);

  var legs = ch.legs || {};
  Object.keys(legs).forEach(function (key) {
    var owner = ownerId_(key);
    var inLeg = legs[key] || {};
    var leg = p.legs[owner] || {bet: '', result: ''};
    if ('bet' in inLeg) leg.bet = text_(inLeg.bet, 140);
    if ('result' in inLeg) {
      if (RESULTS.indexOf(inLeg.result) < 0) fail_('That leg result is not valid.');
      leg.result = inLeg.result;
    }
    if (inLeg.team) leg.team = text_(inLeg.team, 60);
    p.legs[owner] = leg;
  });
  if (Object.keys(p.legs).length > 20) fail_('Too many legs.');

  if ('odds' in ch) {
    if (ch.odds === null) p.odds = null;
    else {
      p.odds = whole_(ch.odds, -100000000, 100000000, 'odds');
      if (Math.abs(p.odds) < 100) fail_('Odds should look like +25000 or -110.');
    }
  }
  if ('payout' in ch) {
    if (ch.payout === null) p.payout = null;
    else {
      var pay = Number(ch.payout);
      if (!isFinite(pay) || pay < 0 || pay > 100000000) fail_('That payout is not valid.');
      p.payout = Math.round(pay * 100) / 100;
    }
  }

  p.updatedAt = new Date().toISOString();
  p.updatedBy = text_(req.by || '', 60);

  var row = toRow_(p);
  if (found.row) sh.getRange(found.row, 1, 1, HEAD.length).setValues([row]);
  else sh.appendRow(row);
  sheet_(LOG).appendRow(row);
  return p;
}

function toRow_(p) {
  var legs = Object.keys(p.legs).filter(function (k) { return p.legs[k].bet || p.legs[k].result; }).map(function (k) {
    var l = p.legs[k];
    return (l.team || k) + ': ' + (l.bet || '-') + (l.result ? ' (' + l.result + ')' : '');
  }).join('\n');
  return [p.id, p.season, p.week, safe_(p.placedByName || ''), p.odds === null ? '' : p.odds,
    p.payout === null ? '' : p.payout, safe_(legs), p.updatedAt, safe_(p.updatedBy), JSON.stringify(p)];
}

function readAll_() {
  var sh = sheet_(PARLAYS);
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, HEAD.length, n, 1).getValues().map(function (r) {
    try { return JSON.parse(r[0]); } catch (err) { return null; }
  }).filter(Boolean);
}

function find_(sh, id) {
  var n = sh.getLastRow() - 1;
  if (n < 1) return {};
  var col = sh.getRange(2, HEAD.length, n, 1).getValues();
  for (var i = 0; i < col.length; i++) {
    var p = null;
    try { p = JSON.parse(col[i][0]); } catch (err) { continue; }
    if (p && p.id === id) return {row: i + 2, data: p};
  }
  return {};
}

function sheet_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    // plain text, so Google does not turn "2026-17" into a date
    sh.getRange('A:A').setNumberFormat('@');
    sh.appendRow(HEAD);
    sh.setFrozenRows(1);
  }
  return sh;
}

function whole_(v, min, max, what) {
  var n = Number(v);
  if (v === '' || v === null || !isFinite(n) || Math.floor(n) !== n || n < min || n > max) fail_('That ' + what + ' is not valid.');
  return n;
}
function ownerId_(v) {
  if (!/^\{[0-9A-Fa-f-]{36}\}$/.test(String(v))) fail_('That team is not valid.');
  return String(v);
}
function text_(v, max) { return String(v === null || v === undefined ? '' : v).trim().slice(0, max); }
// Stops typed text from being run as a spreadsheet formula
function safe_(v) { return /^[=+\-@]/.test(v) ? "'" + v : v; }
function fail_(msg) { var e = new Error(msg); e.userMessage = msg; throw e; }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
