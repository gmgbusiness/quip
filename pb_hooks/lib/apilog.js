var logline = require("./logline.js");

/** Maximum diagnostic entries kept on the volume. Oldest entries are dropped first. */
var MAX_ENTRIES = 500;
/** Maximum diagnostic log file size in bytes. Oldest entries are dropped until the file fits. */
var MAX_BYTES = 2 * 1024 * 1024;
/** Maximum characters stored for one request or response body. */
var MAX_BODY_CHARS = 64 * 1024;
/** Append attempts before a log write is abandoned. The logged call still succeeds. */
var APPEND_ATTEMPTS = 3;
var REDACTED = "[redacted]";
var LOG_FILENAME = "quip-api-log.jsonl";

var memoryText = null;
var useMemory = false;
var logLock = false;
var contextStack = [];
var failWrites = false;

/**
 * Field names whose values are secrets or raw payment data.
 */
function isSensitiveKey(name) {
  var key = String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!key) {
    return false;
  }
  if (key === "authorization" || key === "apikey" || key === "password" || key === "secret") {
    return true;
  }
  if (key === "token" || key === "accesstoken" || key === "refreshtoken" || key === "sessiontoken") {
    return true;
  }
  if (key === "googleplaceskey" || key === "freightcomapikey" || key === "placeskey") {
    return true;
  }
  if (key === "cardnumber" || key === "pan" || key === "cvv" || key === "cvc" || key === "cid") {
    return true;
  }
  if (key === "accountnumber" || key === "iban" || key === "routingnumber") {
    return true;
  }
  if (key === "expiry" || key === "expiration" || key === "expmonth" || key === "expyear") {
    return true;
  }
  return false;
}

/**
 * Returns true when a payment value is already masked by Freightcom, such as ".... 4242".
 * A bare four-digit string is not treated as masked: that would store a CVV in the clear.
 */
function looksMasked(value) {
  var text = String(value == null ? "" : value);
  if (!text) {
    return false;
  }
  return /\*{2,}|\.{3,}|•{2,}|x{4,}|last\s*4/i.test(text);
}

/**
 * Returns true when a string looks like a raw card number.
 */
function looksLikePan(value) {
  var digits = String(value == null ? "" : value).replace(/[\s-]/g, "");
  return /^\d{13,19}$/.test(digits);
}

/**
 * Replaces known secret strings inside a text value.
 */
function scrubSecrets(text, secrets) {
  var out = String(text == null ? "" : text);
  (secrets || []).forEach(function (secret) {
    var value = String(secret || "");
    if (value.length >= 4) {
      out = out.split(value).join(REDACTED);
    }
  });
  return out;
}

/**
 * Redacts API keys that ride in a URL query string, including the Places key.
 */
function redactUrl(url, secrets) {
  var text = String(url == null ? "" : url);
  text = text.replace(/([?&](?:key|api[_-]?key|access_token|token|sessiontoken)=)[^&]*/gi, "$1" + REDACTED);
  return scrubSecrets(text, secrets);
}

/**
 * Redacts one scalar value, keeping Freightcom-masked payment labels.
 */
function redactScalar(value, secrets) {
  if (value == null) {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  var text = scrubSecrets(String(value), secrets);
  if (looksLikePan(text) && !looksMasked(text)) {
    return REDACTED;
  }
  return text;
}

/**
 * Deep-copies a payload while stripping keys, tokens, and unmasked payment fields.
 */
function redactValue(value, secrets, depth) {
  var level = depth || 0;
  if (value == null) {
    return value;
  }
  if (level > 20) {
    return "[truncated]";
  }
  if (Array.isArray(value)) {
    return value.map(function (item) {
      return redactValue(item, secrets, level + 1);
    });
  }
  if (typeof value === "object") {
    var out = {};
    Object.keys(value).forEach(function (key) {
      if (isSensitiveKey(key)) {
        var current = value[key];
        if (looksMasked(current)) {
          out[key] = redactScalar(current, secrets);
        } else {
          out[key] = REDACTED;
        }
        return;
      }
      out[key] = redactValue(value[key], secrets, level + 1);
    });
    return out;
  }
  return redactScalar(value, secrets);
}

/**
 * Converts an $http body (string or bytes) into text.
 */
function bodyToString(body) {
  if (body == null) {
    return "";
  }
  if (typeof body === "string") {
    return body;
  }
  if (typeof body.length === "number") {
    var chars = [];
    var i = 0;
    for (i = 0; i < body.length; i++) {
      chars.push(String.fromCharCode(body[i] & 255));
    }
    return chars.join("");
  }
  try {
    return String(body);
  } catch (err) {
    return "";
  }
}

/**
 * Returns true when a body is a PDF or other non-text payload.
 */
function looksBinary(body, text) {
  if (body && typeof body.length === "number" && typeof body !== "string") {
    if (body.length >= 4 && body[0] === 0x25 && body[1] === 0x50 && body[2] === 0x44 && body[3] === 0x46) {
      return true;
    }
  }
  var sample = String(text || "").slice(0, 8);
  return sample.indexOf("%PDF") === 0;
}

/**
 * Turns a response body into a loggable JSON value, summarizing binary files.
 */
function loggableBody(body, json, secrets) {
  if (json && typeof json === "object") {
    var keys = Object.keys(json);
    if (keys.length) {
      return truncateValue(redactValue(json, secrets));
    }
  }
  var text = bodyToString(body);
  if (!text) {
    return null;
  }
  if (looksBinary(body, text)) {
    return { binary: true, bytes: typeof body.length === "number" ? body.length : text.length };
  }
  try {
    return truncateValue(redactValue(JSON.parse(text), secrets));
  } catch (err) {
    return truncateValue(redactScalar(text, secrets));
  }
}

/**
 * Caps a stored body so one call cannot fill the volume.
 */
function truncateValue(value) {
  var encoded = "";
  try {
    encoded = JSON.stringify(value);
  } catch (err) {
    encoded = String(value);
  }
  if (encoded.length <= MAX_BODY_CHARS) {
    return value;
  }
  return { truncated: true, preview: encoded.slice(0, MAX_BODY_CHARS) };
}

/**
 * Classifies a call for the Log view filters.
 */
function kindFromCall(fields) {
  if (fields && fields.kind) {
    return String(fields.kind);
  }
  var endpoint = String((fields && fields.endpoint) || "");
  var method = String((fields && fields.method) || "").toUpperCase();
  if (endpoint.indexOf("maps.googleapis.com") !== -1 || endpoint.indexOf("/place/") !== -1) {
    return "places";
  }
  if (endpoint.indexOf("/finance/payment-methods") !== -1) {
    return "book";
  }
  if (endpoint.indexOf("/shipment") !== -1 && method === "POST") {
    return "book";
  }
  if (endpoint.indexOf("/rate") === 0 && method === "POST") {
    return "rate";
  }
  if (endpoint.indexOf("/rate/") === 0 || endpoint.indexOf("/shipment/") === 0) {
    return "poll";
  }
  if (fields && fields.document) {
    return "book";
  }
  return "book";
}

/**
 * Returns true when an entry is a transport or HTTP error.
 */
function isErrorEntry(entry) {
  if (!entry) {
    return false;
  }
  if (entry.error) {
    return true;
  }
  var status = Number(entry.status);
  return isFinite(status) && status >= 400;
}

/**
 * Builds one diagnostic entry with secrets already removed.
 */
function buildEntry(fields) {
  var ctx = currentContext();
  var secrets = (fields && fields.secrets) || ctx.secrets || [];
  var env = (fields && fields.env) || ctx.env || "test";
  if (ctx.fixture || (fields && fields.fixture)) {
    env = "fixture";
  }
  var endpoint = redactUrl((fields && fields.endpoint) || "", secrets);
  var url = redactUrl((fields && fields.url) || endpoint, secrets);
  var entry = {
    id: (fields && fields.id) || ("api-" + Date.now() + "-" + Math.floor(Math.random() * 100000)),
    ts: (fields && fields.ts) || logline.torontoStamp(),
    env: env,
    kind: kindFromCall(fields || {}),
    method: String((fields && fields.method) || "GET").toUpperCase(),
    endpoint: endpoint,
    url: url,
    ref: (fields && fields.ref) || ctx.ref || "",
    request: truncateValue(redactValue(fields && fields.request != null ? fields.request : null, secrets)),
    status: fields && fields.status != null ? fields.status : null,
    response: fields && fields.response !== undefined ? truncateValue(redactValue(fields.response, secrets)) : null,
    elapsedMs: fields && fields.elapsedMs != null ? Number(fields.elapsedMs) : 0,
    error: fields && fields.error ? scrubSecrets(String(fields.error), secrets) : null,
  };
  var encoded = JSON.stringify(entry);
  encoded = scrubSecrets(encoded, secrets);
  try {
    return JSON.parse(encoded);
  } catch (err) {
    return entry;
  }
}

/**
 * Parses JSONL text into entry objects, skipping blank or broken lines.
 */
function parseJsonl(text) {
  var entries = [];
  String(text || "").split(/\n/).forEach(function (line) {
    var trimmed = line.trim();
    if (!trimmed) {
      return;
    }
    try {
      entries.push(JSON.parse(trimmed));
    } catch (err) {
      // A corrupt line is skipped so the rest of the log stays readable.
    }
  });
  return entries;
}

/**
 * Serializes entries as JSONL with a trailing newline when non-empty.
 */
function serializeJsonl(entries) {
  if (!entries || !entries.length) {
    return "";
  }
  return entries.map(function (entry) {
    return JSON.stringify(entry);
  }).join("\n") + "\n";
}

/**
 * Drops oldest entries until the log is inside the entry and byte caps.
 */
function applyRetention(entries) {
  var kept = (entries || []).slice();
  while (kept.length > MAX_ENTRIES) {
    kept.shift();
  }
  var text = serializeJsonl(kept);
  while (kept.length && byteLength(text) > MAX_BYTES) {
    kept.shift();
    text = serializeJsonl(kept);
  }
  return kept;
}

/**
 * Returns the UTF-8 byte length of a string, with a character-length fallback.
 */
function byteLength(text) {
  var value = String(text || "");
  try {
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(value).length;
    }
  } catch (err) {
    // PocketBase JSVM may not expose TextEncoder.
  }
  return value.length;
}

/**
 * Returns true when this process is the PocketBase JSVM.
 */
function inPocketBase() {
  try {
    return typeof $os !== "undefined" && $os && typeof $os.readFile === "function";
  } catch (err) {
    return false;
  }
}

/**
 * Resolves the on-disk diagnostic log path inside the PocketBase data directory.
 */
function logPath(app) {
  var dir = "";
  try {
    dir = app && typeof app.dataDir === "function" ? app.dataDir() : "";
  } catch (err) {
    dir = "";
  }
  if (!dir) {
    try {
      dir = $app.dataDir();
    } catch (appErr) {
      dir = "pb_data";
    }
  }
  return dir + "/" + LOG_FILENAME;
}

/**
 * Reads the diagnostic log text from memory or from the volume.
 */
function readRaw(app) {
  if (useMemory || !inPocketBase()) {
    return memoryText == null ? "" : memoryText;
  }
  var path = logPath(app);
  try {
    return toString($os.readFile(path));
  } catch (err) {
    return "";
  }
}

/**
 * Writes the diagnostic log text to memory or to the volume.
 */
function writeRaw(app, text) {
  if (failWrites) {
    throw new Error("Diagnostic log write failed");
  }
  if (useMemory || !inPocketBase()) {
    memoryText = String(text || "");
    return;
  }
  $os.writeFile(logPath(app), String(text || ""), 0o644);
}

/**
 * Returns parsed entries oldest first.
 */
function readEntries(app) {
  return parseJsonl(readRaw(app));
}

/**
 * Filters entries and returns them newest first.
 */
function listEntries(app, kind) {
  var entries = readEntries(app).slice().reverse();
  if (!kind) {
    return entries;
  }
  return entries.filter(function (entry) {
    if (kind === "error") {
      return isErrorEntry(entry);
    }
    return entry.kind === kind;
  });
}

/**
 * Builds diagnostic-log context from the PocketBase app.
 * Lives in this module because PocketBase isolates each route handler.
 */
function contextFromApp(app, ref) {
  var store = require("./store.js");
  var secrets = [];
  var freightcomKey = store.freightcomKey(app);
  var placesKey = store.placesKey(app);
  if (freightcomKey) {
    secrets.push(freightcomKey);
  }
  if (placesKey) {
    secrets.push(placesKey);
  }
  return {
    app: app,
    env: store.environment(app) || "test",
    fixture: false,
    ref: ref || "",
    secrets: secrets,
  };
}

/**
 * Pushes call context for nested Freightcom and Places logging.
 */
function begin(ctx) {
  contextStack.push(ctx || {});
}

/**
 * Pops the current call context.
 */
function end() {
  if (contextStack.length) {
    contextStack.pop();
  }
}

/**
 * Returns the innermost logging context, or an empty object.
 */
function currentContext() {
  if (!contextStack.length) {
    return {};
  }
  return contextStack[contextStack.length - 1] || {};
}

/**
 * Sets the shipment or quote reference on the current context.
 */
function setRef(ref) {
  var ctx = currentContext();
  if (ctx && ref) {
    ctx.ref = String(ref);
  }
}

/**
 * Records one outbound call. Never throws to the caller.
 */
function recordCall(fields) {
  try {
    var ctx = currentContext();
    var app = (fields && fields.app) || ctx.app || null;
    var entry = buildEntry(fields || {});
    appendEntry(app, entry);
    return entry;
  } catch (err) {
    return null;
  }
}

/**
 * Appends one entry with retry. Logging failure is swallowed.
 */
function appendEntry(app, entry) {
  var attempt = 0;
  var lastError = null;
  while (attempt < APPEND_ATTEMPTS) {
    try {
      appendEntryOnce(app, entry);
      return true;
    } catch (err) {
      lastError = err;
      attempt += 1;
      if (attempt < APPEND_ATTEMPTS) {
        try {
          if (typeof sleep === "function") {
            sleep(15);
          }
        } catch (sleepErr) {
          // Retry immediately when sleep is unavailable.
        }
      }
    }
  }
  return lastError ? false : false;
}

/**
 * Appends one entry under the process lock and applies retention.
 */
function appendEntryOnce(app, entry) {
  var spins = 0;
  while (logLock && spins < 200) {
    try {
      if (typeof sleep === "function") {
        sleep(10);
      }
    } catch (err) {
      // Busy-wait fallback when sleep is unavailable.
    }
    spins += 1;
  }
  if (logLock) {
    throw new Error("Diagnostic log is busy");
  }
  logLock = true;
  try {
    var entries = readEntries(app);
    entries.push(entry);
    var kept = applyRetention(entries);
    writeRaw(app, serializeJsonl(kept));
  } finally {
    logLock = false;
  }
}

/**
 * Runs a business-log write with retry and never throws to the caller.
 */
function safeBusinessAppend(writeFn) {
  var attempt = 0;
  while (attempt < APPEND_ATTEMPTS) {
    try {
      writeFn();
      return true;
    } catch (err) {
      attempt += 1;
      if (attempt < APPEND_ATTEMPTS) {
        try {
          if (typeof sleep === "function") {
            sleep(15);
          }
        } catch (sleepErr) {
          // Retry immediately when sleep is unavailable.
        }
      }
    }
  }
  return false;
}

/**
 * Directs persistence at an in-memory buffer for unit tests.
 */
function useMemoryStore(initial) {
  useMemory = true;
  memoryText = initial == null ? "" : String(initial);
}

/**
 * Clears the in-memory store and context stack between tests.
 */
function resetForTests() {
  useMemory = true;
  memoryText = "";
  contextStack = [];
  logLock = false;
  failWrites = false;
}

/**
 * Forces diagnostic writes to fail so unit tests can prove logging is not fatal.
 */
function failWritesForTests(on) {
  failWrites = !!on;
}

/**
 * Returns the current in-memory log text for unit tests.
 */
function memorySnapshot() {
  return memoryText == null ? "" : memoryText;
}

module.exports = {
  MAX_ENTRIES: MAX_ENTRIES,
  MAX_BYTES: MAX_BYTES,
  MAX_BODY_CHARS: MAX_BODY_CHARS,
  REDACTED: REDACTED,
  LOG_FILENAME: LOG_FILENAME,
  isSensitiveKey: isSensitiveKey,
  looksMasked: looksMasked,
  redactUrl: redactUrl,
  redactValue: redactValue,
  scrubSecrets: scrubSecrets,
  bodyToString: bodyToString,
  loggableBody: loggableBody,
  kindFromCall: kindFromCall,
  isErrorEntry: isErrorEntry,
  buildEntry: buildEntry,
  parseJsonl: parseJsonl,
  serializeJsonl: serializeJsonl,
  applyRetention: applyRetention,
  readRaw: readRaw,
  readEntries: readEntries,
  listEntries: listEntries,
  contextFromApp: contextFromApp,
  begin: begin,
  end: end,
  currentContext: currentContext,
  setRef: setRef,
  recordCall: recordCall,
  appendEntry: appendEntry,
  safeBusinessAppend: safeBusinessAppend,
  useMemoryStore: useMemoryStore,
  resetForTests: resetForTests,
  failWritesForTests: failWritesForTests,
  memorySnapshot: memorySnapshot,
};
