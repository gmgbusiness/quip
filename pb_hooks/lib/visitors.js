/**
 * Approximate visitor counting for Quip.
 * A dedicated POST records one app page load. Raw IP and raw user-agent are never stored.
 * Each stored row keeps a timestamp and sha256(salt + IP + user-agent).
 * Daily unique visitors are distinct hashes per America/Toronto calendar day.
 * Obvious bot user-agents, and a missing user-agent, are excluded and not stored.
 * Raw visit rows are pruned after 90 days. Daily aggregates are kept.
 * GET summaries stay behind the same log password gate as the API log.
 */

var RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
var BOT_MARKERS = [
  "bot",
  "crawl",
  "spider",
  "slurp",
  "facebookexternalhit",
  "preview",
  "wget",
  "curl",
  "python-requests",
  "httpclient",
  "scrapy",
  "phantom",
  "headless",
  "monitor",
  "pingdom",
  "uptime",
];

var nowFn = function () {
  return Date.now();
};

/**
 * Returns the current time in milliseconds. Tests may override the clock.
 */
function now() {
  return nowFn();
}

/**
 * Replaces the clock for unit tests.
 */
function setNowForTests(fn) {
  nowFn = typeof fn === "function" ? fn : function () {
    return Date.now();
  };
}

/**
 * Restores the real clock after unit tests.
 */
function resetForTests() {
  nowFn = function () {
    return Date.now();
  };
}

/**
 * Pads a month or day number to two digits.
 */
function pad2(value) {
  return (value < 10 ? "0" : "") + String(value);
}

/**
 * Returns the day-of-month for the nth weekday in a UTC month.
 * weekday 0 is Sunday. monthIndex is 0-based.
 */
function nthWeekdayOfMonth(year, monthIndex, weekday, n) {
  var first = new Date(Date.UTC(year, monthIndex, 1));
  var firstWd = first.getUTCDay();
  return 1 + ((weekday - firstWd + 7) % 7) + (n - 1) * 7;
}

/**
 * Returns the America/Toronto UTC offset in milliseconds for a UTC instant.
 * Eastern Standard Time is UTC-5. Eastern Daylight Time is UTC-4.
 * DST starts the second Sunday in March at 07:00 UTC and ends the first Sunday
 * in November at 06:00 UTC.
 */
function torontoOffsetMs(utcMs) {
  var year = new Date(utcMs).getUTCFullYear();
  var march = nthWeekdayOfMonth(year, 2, 0, 2);
  var nov = nthWeekdayOfMonth(year, 10, 0, 1);
  var start = Date.UTC(year, 2, march, 7, 0, 0);
  var end = Date.UTC(year, 10, nov, 6, 0, 0);
  if (utcMs >= start && utcMs < end) {
    return -4 * 3600 * 1000;
  }
  return -5 * 3600 * 1000;
}

/**
 * Returns the America/Toronto calendar day as YYYY-MM-DD.
 */
function torontoDay(utcMs) {
  var local = new Date(utcMs + torontoOffsetMs(utcMs));
  return local.getUTCFullYear() + "-" + pad2(local.getUTCMonth() + 1) + "-" + pad2(local.getUTCDate());
}

/**
 * Returns the UTC instant of local midnight for a civil date in America/Toronto.
 * Offset is taken at local noon so the DST switch at 02:00 cannot land on midnight.
 */
function torontoMidnightUtc(year, month, date) {
  var noonGuess = Date.UTC(year, month - 1, date, 16, 0, 0);
  var offset = torontoOffsetMs(noonGuess);
  return Date.UTC(year, month - 1, date, 0, 0, 0) - offset;
}

/**
 * Returns the UTC millisecond range covering one America/Toronto calendar day.
 */
function torontoDayBounds(day) {
  var parts = String(day || "").split("-");
  var year = parseInt(parts[0], 10);
  var month = parseInt(parts[1], 10);
  var date = parseInt(parts[2], 10);
  if (!year || !month || !date) {
    return { start: 0, end: 0 };
  }
  var start = torontoMidnightUtc(year, month, date);
  var next = new Date(Date.UTC(year, month - 1, date + 1));
  var end = torontoMidnightUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
  return { start: start, end: end };
}

/**
 * Returns the Toronto calendar day that is offsetDays away from the given day.
 */
function shiftTorontoDay(day, offsetDays) {
  var parts = String(day || "").split("-");
  var year = parseInt(parts[0], 10);
  var month = parseInt(parts[1], 10);
  var date = parseInt(parts[2], 10);
  var shifted = new Date(Date.UTC(year, month - 1, date + offsetDays));
  return shifted.getUTCFullYear() + "-" + pad2(shifted.getUTCMonth() + 1) + "-" + pad2(shifted.getUTCDate());
}

/**
 * Returns true when the user-agent is missing or matches an obvious bot marker.
 * Matching is case-insensitive substring search. Empty user-agents are treated as non-browser.
 */
function isBotUserAgent(userAgent) {
  var ua = String(userAgent == null ? "" : userAgent).trim().toLowerCase();
  if (!ua) {
    return true;
  }
  var i = 0;
  for (i = 0; i < BOT_MARKERS.length; i++) {
    if (ua.indexOf(BOT_MARKERS[i]) !== -1) {
      return true;
    }
  }
  return false;
}

/**
 * SHA-256 hex digest. PocketBase JSVM exposes $security. Node tests use crypto.
 */
function sha256Hex(text) {
  var value = String(text == null ? "" : text);
  try {
    if (typeof $security !== "undefined" && $security && typeof $security.sha256 === "function") {
      return $security.sha256(value);
    }
  } catch (err) {
    // Node unit tests fall through to the crypto module.
  }
  var crypto = require("crypto");
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Hashes salt, IP, and user-agent. Newlines keep the three parts unambiguous.
 * The raw IP and raw user-agent are not returned.
 */
function visitHash(salt, ip, userAgent) {
  return sha256Hex(String(salt || "") + "\n" + String(ip || "") + "\n" + String(userAgent || ""));
}

/**
 * Returns a random server-side salt. PocketBase JSVM exposes $security.
 */
function randomSalt() {
  try {
    if (typeof $security !== "undefined" && $security && typeof $security.randomString === "function") {
      return $security.randomString(40);
    }
  } catch (err) {
    // Node unit tests fall through to the Math.random salt.
  }
  var chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  var out = "";
  var i = 0;
  for (i = 0; i < 40; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

/**
 * Reads a stored date field as milliseconds since epoch.
 */
function recordTime(record) {
  if (!record) {
    return 0;
  }
  var value = record.get("at");
  if (value && typeof value.string === "function") {
    value = value.string();
  }
  var parsed = Date.parse(String(value || ""));
  return parsed || 0;
}

/**
 * Lists every matching record in batches so a busy day is not truncated.
 */
function listAll(app, collection, filter, params) {
  var out = [];
  var offset = 0;
  var batch = 200;
  var query = filter || "id != ''";
  while (true) {
    var rows = [];
    try {
      rows = app.findRecordsByFilter(collection, query, "", batch, offset, params || {}) || [];
    } catch (err) {
      rows = [];
    }
    out = out.concat(rows);
    if (rows.length < batch) {
      break;
    }
    offset += batch;
  }
  return out;
}

/**
 * Loads or creates the hidden visitor salt on the settings record.
 * The salt never leaves the server.
 */
function ensureSalt(app) {
  var store = require("./store.js");
  var record = store.settingsRecord(app);
  var salt = "";
  try {
    salt = String(record.get("visitorSalt") || "");
  } catch (err) {
    salt = "";
  }
  if (salt) {
    return salt;
  }
  salt = randomSalt();
  record.set("visitorSalt", salt);
  app.save(record);
  return salt;
}

/**
 * Creates a new record. PocketBase exposes Record. Node tests supply createRecord.
 */
function newRecord(app, collectionName) {
  var collection = app.findCollectionByNameOrId(collectionName);
  if (typeof Record === "function") {
    return new Record(collection);
  }
  if (app && typeof app.createRecord === "function") {
    return app.createRecord(collectionName);
  }
  throw new Error("Cannot create a " + collectionName + " record");
}

/**
 * Finds the daily aggregate row for one Toronto calendar day.
 */
function dayRecord(app, day) {
  var rows = [];
  try {
    rows = app.findRecordsByFilter("visitDays", "day = {:day}", "", 1, 0, { day: day }) || [];
  } catch (err) {
    rows = [];
  }
  return rows.length ? rows[0] : null;
}

/**
 * Writes visits and unique counts for one Toronto calendar day from raw rows.
 */
function refreshDayAggregate(app, day) {
  var bounds = torontoDayBounds(day);
  var rows = listAll(app, "visits", "id != ''");
  var hashes = {};
  var visits = 0;
  var unique = 0;
  var i = 0;
  for (i = 0; i < rows.length; i++) {
    var at = recordTime(rows[i]);
    if (at < bounds.start || at >= bounds.end) {
      continue;
    }
    visits += 1;
    var hash = String(rows[i].get("hash") || "");
    if (hash && !hashes[hash]) {
      hashes[hash] = true;
      unique += 1;
    }
  }
  var record = dayRecord(app, day);
  if (!record) {
    record = newRecord(app, "visitDays");
    record.set("day", day);
  }
  record.set("visits", visits);
  record.set("unique", unique);
  app.save(record);
  return { visits: visits, unique: unique };
}

/**
 * Deletes raw visit rows older than 90 days. Daily aggregates stay.
 */
function pruneOldVisits(app, atMs) {
  var cutoff = (atMs || now()) - RETENTION_MS;
  var rows = listAll(app, "visits", "id != ''");
  var i = 0;
  for (i = 0; i < rows.length; i++) {
    if (recordTime(rows[i]) < cutoff) {
      try {
        app.delete(rows[i]);
      } catch (err) {
        // A failed delete leaves the row for the next prune.
      }
    }
  }
}

/**
 * Records one human page-load visit. Bots are excluded and not stored.
 * Failures throw to the caller; the route handler swallows them.
 */
function recordVisit(app, ip, userAgent, atMs) {
  var stamp = typeof atMs === "number" ? atMs : now();
  if (isBotUserAgent(userAgent)) {
    pruneOldVisits(app, stamp);
    return { counted: false, reason: "bot" };
  }
  var salt = ensureSalt(app);
  var hash = visitHash(salt, ip, userAgent);
  var record = newRecord(app, "visits");
  record.set("at", new Date(stamp).toISOString());
  record.set("hash", hash);
  app.save(record);
  refreshDayAggregate(app, torontoDay(stamp));
  pruneOldVisits(app, stamp);
  return { counted: true };
}

/**
 * Distinct hashes whose timestamps fall in the inclusive Toronto day range.
 */
function uniqueHashesBetween(app, startDay, endDay) {
  var start = torontoDayBounds(startDay).start;
  var end = torontoDayBounds(endDay).end;
  var rows = listAll(app, "visits", "id != ''");
  var hashes = {};
  var unique = 0;
  var i = 0;
  for (i = 0; i < rows.length; i++) {
    var at = recordTime(rows[i]);
    if (at < start || at >= end) {
      continue;
    }
    var hash = String(rows[i].get("hash") || "");
    if (hash && !hashes[hash]) {
      hashes[hash] = true;
      unique += 1;
    }
  }
  return unique;
}

/**
 * Sums kept daily visit aggregates, including days whose raw rows were pruned.
 */
function totalVisits(app) {
  var rows = listAll(app, "visitDays", "id != ''");
  var total = 0;
  var i = 0;
  for (i = 0; i < rows.length; i++) {
    total += parseInt(rows[i].get("visits"), 10) || 0;
  }
  return total;
}

/**
 * Builds the gated Diagnostics summary. Prunes expired raw rows first.
 */
function summary(app, atMs) {
  var stamp = typeof atMs === "number" ? atMs : now();
  pruneOldVisits(app, stamp);
  var today = torontoDay(stamp);
  refreshDayAggregate(app, today);
  var start7 = shiftTorontoDay(today, -6);
  var todayRow = dayRecord(app, today);
  return {
    todayUnique: todayRow ? parseInt(todayRow.get("unique"), 10) || 0 : 0,
    todayVisits: todayRow ? parseInt(todayRow.get("visits"), 10) || 0 : 0,
    last7Unique: uniqueHashesBetween(app, start7, today),
    totalVisits: totalVisits(app),
    approximate: true,
    retentionDays: 90,
  };
}

/**
 * Reads the request user-agent. Missing headers become an empty string.
 */
function requestUserAgent(e) {
  try {
    return String(e.request.header.get("User-Agent") || "");
  } catch (err) {
    return "";
  }
}

/**
 * Reads the client IP. Prefer PocketBase realIP. The value is hashed and discarded.
 */
function requestIp(e) {
  try {
    if (e && typeof e.realIP === "function") {
      var ip = String(e.realIP() || "").trim();
      if (ip) {
        return ip;
      }
    }
  } catch (err) {
    // Fall through to the remote address.
  }
  try {
    var remote = e && e.request && (e.request.remoteAddr || e.request.RemoteAddr);
    if (remote) {
      return String(remote);
    }
  } catch (err2) {
    return "";
  }
  return "";
}

module.exports = {
  RETENTION_MS: RETENTION_MS,
  BOT_MARKERS: BOT_MARKERS,
  resetForTests: resetForTests,
  setNowForTests: setNowForTests,
  torontoDay: torontoDay,
  torontoDayBounds: torontoDayBounds,
  shiftTorontoDay: shiftTorontoDay,
  isBotUserAgent: isBotUserAgent,
  visitHash: visitHash,
  ensureSalt: ensureSalt,
  recordVisit: recordVisit,
  pruneOldVisits: pruneOldVisits,
  summary: summary,
  requestUserAgent: requestUserAgent,
  requestIp: requestIp,
};
