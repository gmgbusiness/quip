/**
 * Log-only password gate. Verifies the PocketBase users password on the server
 * and issues a short-lived session scoped to diagnostic log endpoints.
 * Full app sign-in stays commented out (issue 18). When login returns, an
 * authenticated session may satisfy this gate; this module does not restore login.
 *
 * Rate limit: 5 failed unlocks per client key in 15 minutes, then 429.
 * Session expiry: 15 minutes from unlock. Lock deletes the session immediately.
 * Leaving the Log screen drops the unlock (the client calls lock).
 */

var COOKIE_NAME = "quip_log";
var HEADER_NAME = "X-Quip-Log-Session";
var SESSION_MS = 15 * 60 * 1000;
var FAIL_WINDOW_MS = 15 * 60 * 1000;
var MAX_FAILURES = 5;
var SETUP_MESSAGE = "Create a PocketBase user and set a password, then unlock the API log.";
var WRONG_MESSAGE = "Wrong password.";
var LIMITED_MESSAGE = "Too many attempts. Try again later.";
var LOCKED_MESSAGE = "API log is locked.";

var sessions = {};
var failures = {};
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
 * Clears sessions, failure counts, and the test clock.
 */
function resetForTests() {
  sessions = {};
  failures = {};
  nowFn = function () {
    return Date.now();
  };
}

/**
 * Returns a random session token. PocketBase JSVM exposes $security.
 */
function randomToken() {
  try {
    if (typeof $security !== "undefined" && $security && typeof $security.randomString === "function") {
      return $security.randomString(40);
    }
  } catch (err) {
    // Node unit tests fall through to the Math.random token.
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
 * Drops expired sessions so the in-memory map cannot grow without bound.
 */
function pruneSessions() {
  var t = now();
  Object.keys(sessions).forEach(function (token) {
    if (!sessions[token] || sessions[token].expiresAt <= t) {
      delete sessions[token];
    }
  });
}

/**
 * Returns true when at least one users record exists.
 * PocketBase auth records always store a password hash; an empty collection is the setup gap.
 */
function usersReady(app) {
  if (!app || typeof app.findRecordsByFilter !== "function") {
    return false;
  }
  try {
    var rows = app.findRecordsByFilter("users", "id != ''", "", 1, 0);
    return !!(rows && rows.length);
  } catch (err) {
    return false;
  }
}

/**
 * Returns true when the password matches any users record.
 * The password is never stored, logged, or written to the diagnostic log.
 */
function passwordMatches(app, password) {
  var secret = String(password == null ? "" : password);
  if (!secret || !usersReady(app)) {
    return false;
  }
  var rows = [];
  try {
    rows = app.findRecordsByFilter("users", "id != ''", "", 200, 0) || [];
  } catch (err) {
    return false;
  }
  var i = 0;
  for (i = 0; i < rows.length; i++) {
    try {
      if (rows[i] && typeof rows[i].validatePassword === "function" && rows[i].validatePassword(secret)) {
        return true;
      }
    } catch (err) {
      // A record that cannot validate is skipped; other users may still match.
    }
  }
  return false;
}

/**
 * Returns the client key used for rate limiting. Prefer PocketBase realIP.
 */
function clientKey(e) {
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
    // Unknown clients share one bucket rather than skipping the limit.
  }
  return "unknown";
}

/**
 * Returns true when this client has already spent the failure budget.
 */
function isRateLimited(key) {
  var bucket = failures[key];
  if (!bucket) {
    return false;
  }
  if (bucket.resetAt <= now()) {
    delete failures[key];
    return false;
  }
  return bucket.count >= MAX_FAILURES;
}

/**
 * Records one failed unlock for this client.
 */
function recordFailure(key) {
  var t = now();
  var bucket = failures[key];
  if (!bucket || bucket.resetAt <= t) {
    failures[key] = { count: 1, resetAt: t + FAIL_WINDOW_MS };
    return;
  }
  bucket.count += 1;
}

/**
 * Clears the failure count after a successful unlock.
 */
function clearFailures(key) {
  delete failures[key];
}

/**
 * Reads a named cookie from the request Cookie header.
 */
function readCookie(e, name) {
  var header = "";
  try {
    header = e.request.header.get("Cookie") || "";
  } catch (err) {
    header = "";
  }
  var parts = String(header).split(";");
  var i = 0;
  for (i = 0; i < parts.length; i++) {
    var piece = parts[i].trim();
    var eq = piece.indexOf("=");
    if (eq === -1) {
      continue;
    }
    if (piece.slice(0, eq) === name) {
      return piece.slice(eq + 1);
    }
  }
  return "";
}

/**
 * Reads the log session token from the dedicated header or the HttpOnly cookie.
 */
function requestToken(e) {
  var header = "";
  try {
    header = String(e.request.header.get(HEADER_NAME) || "").trim();
  } catch (err) {
    header = "";
  }
  if (header) {
    return header;
  }
  return String(readCookie(e, COOKIE_NAME) || "").trim();
}

/**
 * Writes the HttpOnly log session cookie. Path covers unlock, lock, and log reads.
 */
function writeCookie(e, token, maxAgeSec) {
  var value = COOKIE_NAME + "=" + (token || "") +
    "; Path=/api/quip; HttpOnly; SameSite=Lax; Max-Age=" + String(maxAgeSec);
  try {
    e.response.header().set("Set-Cookie", value);
  } catch (err) {
    // Cookie write failure still leaves the in-memory session; the client can send the header.
  }
}

/**
 * Creates a log-scoped session and returns its token and lifetime.
 */
function createSession() {
  pruneSessions();
  var token = randomToken();
  sessions[token] = { expiresAt: now() + SESSION_MS };
  return { token: token, expiresIn: Math.floor(SESSION_MS / 1000) };
}

/**
 * Returns true when the token names a live log session.
 */
function sessionValid(token) {
  pruneSessions();
  var id = String(token || "");
  if (!id || !sessions[id]) {
    return false;
  }
  return sessions[id].expiresAt > now();
}

/**
 * Ends one log session immediately.
 */
function destroySession(token) {
  var id = String(token || "");
  if (id) {
    delete sessions[id];
  }
}

/**
 * Throws 401 unless the request carries a live log session.
 */
function requireSession(e) {
  if (!sessionValid(requestToken(e))) {
    if (typeof UnauthorizedError === "function") {
      throw new UnauthorizedError(LOCKED_MESSAGE);
    }
    var err = new Error(LOCKED_MESSAGE);
    err.status = 401;
    throw err;
  }
}

/**
 * Public gate status. Does not reveal whether a password guess would succeed.
 */
function statusPayload(app, e) {
  return {
    unlocked: sessionValid(requestToken(e)),
    userReady: usersReady(app),
    expiresIn: Math.floor(SESSION_MS / 1000),
    setupMessage: SETUP_MESSAGE,
  };
}

/**
 * Attempts unlock. Never logs or returns the password.
 * Returns { status, body, token } for the route handler to write.
 */
function unlock(app, e, password) {
  var key = clientKey(e);
  if (!usersReady(app)) {
    return { status: 403, body: { message: SETUP_MESSAGE, userReady: false } };
  }
  if (isRateLimited(key)) {
    return { status: 429, body: { message: LIMITED_MESSAGE } };
  }
  var secret = String(password == null ? "" : password);
  if (!secret) {
    return { status: 400, body: { message: "Enter your user password." } };
  }
  if (!passwordMatches(app, secret)) {
    recordFailure(key);
    if (isRateLimited(key)) {
      return { status: 429, body: { message: LIMITED_MESSAGE } };
    }
    return { status: 401, body: { message: WRONG_MESSAGE } };
  }
  clearFailures(key);
  var created = createSession();
  writeCookie(e, created.token, created.expiresIn);
  return {
    status: 200,
    body: { ok: true, expiresIn: created.expiresIn },
    token: created.token,
  };
}

/**
 * Ends the request's log session and clears the cookie.
 */
function lock(e) {
  destroySession(requestToken(e));
  writeCookie(e, "", 0);
  return { ok: true };
}

module.exports = {
  COOKIE_NAME: COOKIE_NAME,
  HEADER_NAME: HEADER_NAME,
  SESSION_MS: SESSION_MS,
  FAIL_WINDOW_MS: FAIL_WINDOW_MS,
  MAX_FAILURES: MAX_FAILURES,
  SETUP_MESSAGE: SETUP_MESSAGE,
  WRONG_MESSAGE: WRONG_MESSAGE,
  LIMITED_MESSAGE: LIMITED_MESSAGE,
  LOCKED_MESSAGE: LOCKED_MESSAGE,
  resetForTests: resetForTests,
  setNowForTests: setNowForTests,
  usersReady: usersReady,
  passwordMatches: passwordMatches,
  clientKey: clientKey,
  isRateLimited: isRateLimited,
  recordFailure: recordFailure,
  requestToken: requestToken,
  sessionValid: sessionValid,
  createSession: createSession,
  destroySession: destroySession,
  requireSession: requireSession,
  statusPayload: statusPayload,
  unlock: unlock,
  lock: lock,
};
