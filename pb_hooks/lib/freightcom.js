var mapper = require("./freightcom-map.js");
var fixtures = require("./fixtures.js");
var apilog = require("./apilog.js");

var TEST_URL = "https://customer-external-api.ssd-test.freightcom.com";
var PROD_URL = "https://external-api.freightcom.com";
var MAX_POLLS = 20;

/**
 * Returns the Freightcom base URL for the Settings environment.
 */
function baseUrl(environment) {
  return environment === "production" ? PROD_URL : TEST_URL;
}

/**
 * TEMPORARY (issue 18): login is commented out, so live Freightcom calls stay blocked.
 * Flip this to false when login is restored. Fixture mode is unaffected.
 */
var LOGIN_TEMPORARILY_DISABLED = true;

/**
 * Test-only override for LOGIN_TEMPORARILY_DISABLED. PocketBase never calls this.
 */
function setLoginTemporarilyDisabledForTests(disabled) {
  LOGIN_TEMPORARILY_DISABLED = !!disabled;
}

/**
 * Returns true while sign-in is commented out for temporary testing.
 */
function loginTemporarilyDisabled() {
  return LOGIN_TEMPORARILY_DISABLED;
}

/**
 * Throws when a live Freightcom call must not run.
 * faketoken is never sent. While login is off, a real key is also refused.
 */
function assertLiveCallAllowed(apiKey) {
  if (fixtures.isFakeToken(apiKey)) {
    throw new Error("The faketoken key is never sent to Freightcom.");
  }
  if (loginTemporarilyDisabled()) {
    throw new Error("Live Freightcom calls are disabled until login returns.");
  }
}

/**
 * Throws when rates or booking cannot run with the stored key.
 * Fixture mode, including faketoken and QUIP_FREIGHTCOM_FIXTURES=1, is allowed with no key.
 */
function requireFreightcomReady(apiKey) {
  if (fixtures.fixturesEnabled(apiKey)) {
    return;
  }
  if (!apiKey) {
    throw new Error("Freightcom key is not set. Add it in Settings to get rates.");
  }
  assertLiveCallAllowed(apiKey);
}

/**
 * Returns the diagnostic environment mark for a Freightcom call.
 */
function callEnv(environment, apiKey) {
  if (fixtures.fixturesEnabled(apiKey)) {
    return "fixture";
  }
  return environment === "production" ? "production" : "test";
}

/**
 * Sends one Freightcom request with the API key in Authorization.
 * The diagnostic log records the call with the key redacted. Logging never throws.
 */
function send(environment, apiKey, method, path, body) {
  assertLiveCallAllowed(apiKey);
  var url = baseUrl(environment) + path;
  var started = Date.now();
  var res;
  try {
    res = $http.send({
      url: url,
      method: method,
      headers: {
        "Content-Type": "application/json",
        Authorization: apiKey,
      },
      body: body ? JSON.stringify(body) : "",
      timeout: 60,
    });
  } catch (err) {
    apilog.recordCall({
      env: callEnv(environment, apiKey),
      method: method,
      endpoint: path,
      url: url,
      request: body || null,
      status: null,
      response: null,
      elapsedMs: Date.now() - started,
      error: String(err && err.message ? err.message : err),
      secrets: apiKey ? [apiKey] : [],
    });
    throw err;
  }
  var json = {};
  try {
    json = res.json || {};
  } catch (parseErr) {
    json = {};
  }
  apilog.recordCall({
    env: callEnv(environment, apiKey),
    method: method,
    endpoint: path,
    url: url,
    request: body || null,
    status: res.statusCode,
    response: apilog.loggableBody(res.body, json, apiKey ? [apiKey] : []),
    elapsedMs: Date.now() - started,
    error: null,
    secrets: apiKey ? [apiKey] : [],
  });
  return { statusCode: res.statusCode, json: json, body: res.body };
}

/**
 * Logs a fixture Freightcom call with env=fixture and the payload that would have been sent.
 */
function logFixture(environment, method, path, request, response, started, ref) {
  apilog.recordCall({
    env: "fixture",
    fixture: true,
    method: method,
    endpoint: path,
    url: "fixture://" + String(path || "").replace(/^\//, ""),
    request: request || null,
    status: 200,
    response: response,
    elapsedMs: Date.now() - started,
    ref: ref || "",
    error: null,
  });
}

/**
 * Starts a rate request. Uses recorded fixtures when enabled.
 * Live calls are refused while login is commented out.
 */
function startRate(environment, apiKey, quote) {
  var payload = mapper.rateRequest(quote);
  if (fixtures.fixturesEnabled(apiKey)) {
    var started = Date.now();
    var fixtureStarted = fixtures.startRate(quote);
    logFixture(environment, "POST", "/rate", payload, fixtureStarted, started, fixtureStarted.request_id);
    apilog.setRef(fixtureStarted.request_id);
    return fixtureStarted;
  }
  var res = send(environment, apiKey, "POST", "/rate", payload);
  if (res.statusCode >= 400) {
    throw new Error(errorMessage(res, "Freightcom rate request failed"));
  }
  if (res.json && res.json.request_id) {
    apilog.setRef(res.json.request_id);
  }
  return { request_id: res.json.request_id, fixture: false };
}

/**
 * Polls GET /rate/{id} until done or the poll budget is exhausted.
 * Live polls are refused while login is commented out.
 */
function pollRate(environment, apiKey, requestId) {
  apilog.setRef(requestId);
  if (fixtures.fixturesEnabled(apiKey)) {
    var started = Date.now();
    var fixturePayload = fixtures.pollRate(requestId);
    logFixture(environment, "GET", "/rate/" + requestId, null, fixturePayload, started, requestId);
    return fixturePayload;
  }
  var res = send(environment, apiKey, "GET", "/rate/" + requestId, null);
  if (res.statusCode >= 400) {
    throw new Error(errorMessage(res, "Freightcom rate poll failed"));
  }
  return res.json;
}

/**
 * Polls rates to completion for server-side callers and tests.
 */
function waitForRates(environment, apiKey, requestId) {
  for (var i = 0; i < MAX_POLLS; i++) {
    var payload = pollRate(environment, apiKey, requestId);
    if (payload.status && payload.status.done) {
      return payload;
    }
    sleep(500);
  }
  return { timedOut: true, status: { done: false }, rates: [] };
}

/**
 * Lists payment methods on the Freightcom account.
 * Live reads are refused while login is commented out.
 */
function paymentMethods(environment, apiKey) {
  if (fixtures.fixturesEnabled(apiKey)) {
    var started = Date.now();
    var fixtureMethods = fixtures.paymentMethods();
    logFixture(environment, "GET", "/finance/payment-methods", null, fixtureMethods, started, "");
    return fixtureMethods;
  }
  var res = send(environment, apiKey, "GET", "/finance/payment-methods", null);
  if (res.statusCode >= 400) {
    throw new Error(errorMessage(res, "Could not load payment methods"));
  }
  var list = Array.isArray(res.json) ? res.json : (res.json.payment_methods || res.json.items || []);
  return list.map(function (method) {
    return {
      id: method.id,
      type: method.type,
      label: method.label || method.name || method.type,
    };
  });
}

/**
 * Books a shipment. Uses recorded fixtures when enabled.
 * Live bookings are refused while login is commented out.
 */
function startShipment(environment, apiKey, quote, booking, rate) {
  var payload = mapper.shipmentRequest(quote, booking, rate);
  if (fixtures.fixturesEnabled(apiKey)) {
    var started = Date.now();
    var fixtureStarted = fixtures.startShipment(quote, booking, rate);
    logFixture(
      environment,
      "POST",
      "/shipment",
      payload,
      fixtureStarted,
      started,
      fixtureStarted.id || payload.unique_id
    );
    if (fixtureStarted.id) {
      apilog.setRef(fixtureStarted.id);
    }
    return fixtureStarted;
  }
  var res = send(environment, apiKey, "POST", "/shipment", payload);
  if (res.statusCode >= 400) {
    throw new Error(errorMessage(res, "Freightcom booking failed"));
  }
  if (res.json && res.json.id) {
    apilog.setRef(res.json.id);
  }
  return { id: res.json.id, fixture: false };
}

/**
 * Polls GET /shipment/{id}.
 * Live polls are refused while login is commented out.
 */
function pollShipment(environment, apiKey, shipmentId) {
  apilog.setRef(shipmentId);
  if (fixtures.fixturesEnabled(apiKey)) {
    var started = Date.now();
    var fixturePayload = fixtures.pollShipment(shipmentId);
    logFixture(environment, "GET", "/shipment/" + shipmentId, null, fixturePayload, started, shipmentId);
    if (fixturePayload && fixturePayload.documents) {
      logFixtureDocuments(fixturePayload.documents, shipmentId);
    }
    return fixturePayload;
  }
  var res = send(environment, apiKey, "GET", "/shipment/" + shipmentId, null);
  if (res.statusCode === 202 || res.statusCode === 404) {
    return { status: "pending" };
  }
  if (res.statusCode >= 400) {
    throw new Error(errorMessage(res, "Freightcom shipment poll failed"));
  }
  return res.json;
}

/**
 * Records fixture label, BOL, and customs document reads as diagnostic document calls.
 */
function logFixtureDocuments(documents, shipmentId) {
  var started = Date.now();
  var labels = (documents && documents.labels) || [];
  labels.forEach(function (label, index) {
    logFixture(
      "fixture",
      "GET",
      "fixture://label-" + (index + 1),
      { name: label && label.name },
      { binary: true, name: label && label.name },
      started,
      shipmentId
    );
  });
  if (documents && documents.bol) {
    logFixture("fixture", "GET", "fixture://bol", { name: documents.bol.name }, { binary: true, name: documents.bol.name }, started, shipmentId);
  }
  if (documents && documents.customs) {
    logFixture("fixture", "GET", "fixture://customs", { name: documents.customs.name }, { binary: true, name: documents.customs.name }, started, shipmentId);
  }
}

/**
 * Downloads a Freightcom document URL and returns base64 PDF bytes.
 * The diagnostic log stores status and byte length, not the PDF bytes.
 * Live downloads are refused while login is commented out.
 */
function downloadPdf(url) {
  if (loginTemporarilyDisabled()) {
    throw new Error("Live Freightcom calls are disabled until login returns.");
  }
  var started = Date.now();
  var res;
  try {
    res = $http.send({ url: url, method: "GET", timeout: 60 });
  } catch (err) {
    apilog.recordCall({
      kind: "book",
      document: true,
      method: "GET",
      endpoint: apilog.redactUrl(url),
      url: url,
      request: null,
      status: null,
      response: null,
      elapsedMs: Date.now() - started,
      error: String(err && err.message ? err.message : err),
    });
    throw err;
  }
  apilog.recordCall({
    kind: "book",
    document: true,
    method: "GET",
    endpoint: apilog.redactUrl(url),
    url: url,
    request: null,
    status: res.statusCode,
    response: apilog.loggableBody(res.body, null, []),
    elapsedMs: Date.now() - started,
    error: res.statusCode >= 400 ? "Could not download Freightcom document" : null,
  });
  if (res.statusCode >= 400) {
    throw new Error("Could not download Freightcom document");
  }
  return toByteBase64(res.body);
}

/**
 * Converts a byte array from $http to base64.
 */
function toByteBase64(bytes) {
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var out = "";
  var i = 0;
  var len = bytes.length;
  while (i < len) {
    var a = bytes[i++] & 255;
    var b = i < len ? bytes[i++] & 255 : NaN;
    var c = i < len ? bytes[i++] & 255 : NaN;
    var triple = (a << 16) | ((isNaN(b) ? 0 : b) << 8) | (isNaN(c) ? 0 : c);
    out += chars[(triple >> 18) & 63];
    out += chars[(triple >> 12) & 63];
    out += isNaN(b) ? "=" : chars[(triple >> 6) & 63];
    out += isNaN(c) ? "=" : chars[triple & 63];
  }
  return out;
}

/**
 * Picks a 4x6 PDF label URL from a Freightcom shipment. ZPL is ignored.
 * Freightcom names the 4x6 thermal size "a6"; letter is the other PDF size.
 * Prefer unpadded a6, then any a6, then unsized PDF, then remaining PDFs.
 */
function pdfLabelUrls(shipment) {
  var labels = (shipment && shipment.labels) || [];
  var pdfs = labels.filter(function (label) {
    var format = String(label.format || "").toLowerCase();
    return format === "pdf" || format === "";
  });
  /**
   * Returns true when the Freightcom size value is the 4x6 / A6 label.
   */
  function isFourBySix(label) {
    var size = String(label.size || "").toLowerCase();
    return size === "a6" || size === "4x6" || size === "4x6in";
  }
  var a6Plain = pdfs.filter(function (label) {
    return isFourBySix(label) && !label.padded;
  });
  var a6 = pdfs.filter(isFourBySix);
  var unsized = pdfs.filter(function (label) {
    return !label.size;
  });
  var chosen = a6Plain.length ? a6Plain : (a6.length ? a6 : (unsized.length ? unsized : pdfs));
  return chosen.map(function (label) { return label.url; }).filter(Boolean);
}

/**
 * Extracts a readable Freightcom error without echoing secrets.
 */
function errorMessage(res, fallback) {
  var json = res.json || {};
  return json.message || json.error || fallback;
}

module.exports = {
  baseUrl: baseUrl,
  startRate: startRate,
  pollRate: pollRate,
  waitForRates: waitForRates,
  paymentMethods: paymentMethods,
  startShipment: startShipment,
  pollShipment: pollShipment,
  downloadPdf: downloadPdf,
  pdfLabelUrls: pdfLabelUrls,
  mapper: mapper,
  MAX_POLLS: MAX_POLLS,
  loginTemporarilyDisabled: loginTemporarilyDisabled,
  setLoginTemporarilyDisabledForTests: setLoginTemporarilyDisabledForTests,
  assertLiveCallAllowed: assertLiveCallAllowed,
  requireFreightcomReady: requireFreightcomReady,
};
