var mapper = require("./freightcom-map.js");
var fixtures = require("./fixtures.js");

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
 * Sends one Freightcom request with the API key in Authorization.
 * Never logs the key.
 */
function send(environment, apiKey, method, path, body) {
  var res = $http.send({
    url: baseUrl(environment) + path,
    method: method,
    headers: {
      "Content-Type": "application/json",
      Authorization: apiKey,
    },
    body: body ? JSON.stringify(body) : "",
    timeout: 60,
  });
  var json = {};
  try {
    json = res.json || {};
  } catch (err) {
    json = {};
  }
  return { statusCode: res.statusCode, json: json, body: res.body };
}

/**
 * Starts a rate request. Uses recorded fixtures when enabled.
 */
function startRate(environment, apiKey, quote) {
  if (fixtures.fixturesEnabled()) {
    return fixtures.startRate(quote);
  }
  var payload = mapper.rateRequest(quote);
  var res = send(environment, apiKey, "POST", "/rate", payload);
  if (res.statusCode >= 400) {
    throw new Error(errorMessage(res, "Freightcom rate request failed"));
  }
  return { request_id: res.json.request_id, fixture: false };
}

/**
 * Polls GET /rate/{id} until done or the poll budget is exhausted.
 */
function pollRate(environment, apiKey, requestId) {
  if (fixtures.fixturesEnabled()) {
    return fixtures.pollRate(requestId);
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
 */
function paymentMethods(environment, apiKey) {
  if (fixtures.fixturesEnabled()) {
    return fixtures.paymentMethods();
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
 */
function startShipment(environment, apiKey, quote, booking, rate) {
  if (fixtures.fixturesEnabled()) {
    return fixtures.startShipment(quote, booking, rate);
  }
  var payload = mapper.shipmentRequest(quote, booking, rate);
  var res = send(environment, apiKey, "POST", "/shipment", payload);
  if (res.statusCode >= 400) {
    throw new Error(errorMessage(res, "Freightcom booking failed"));
  }
  return { id: res.json.id, fixture: false };
}

/**
 * Polls GET /shipment/{id}.
 */
function pollShipment(environment, apiKey, shipmentId) {
  if (fixtures.fixturesEnabled()) {
    return fixtures.pollShipment(shipmentId);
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
 * Downloads a Freightcom document URL and returns base64 PDF bytes.
 */
function downloadPdf(url) {
  var res = $http.send({ url: url, method: "GET", timeout: 60 });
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
 * Returns true when a Freightcom label size denotes a 4x6 thermal label.
 * Customer API 2.12.0 enumerates label size as letter or a6; a6 is the 4x6 stock.
 * An explicit 4x6 size, if a carrier returns one, ranks above a6.
 */
function isFourBySixSize(size) {
  var value = String(size || "").toLowerCase().replace(/\s+/g, "");
  return value === "4x6" || value === "4×6" || value === "4x6in";
}

/**
 * Picks a 4x6 PDF label URL from a Freightcom shipment. ZPL is ignored.
 * Prefers an explicit 4x6 size, then Freightcom a6, then unsized PDF. Letter is last.
 */
function pdfLabelUrls(shipment) {
  var labels = (shipment && shipment.labels) || [];
  var pdfs = labels.filter(function (label) {
    var format = String(label.format || "").toLowerCase();
    return format === "pdf" || format === "";
  });
  var explicit = pdfs.filter(function (label) {
    return isFourBySixSize(label.size);
  });
  var a6 = pdfs.filter(function (label) {
    return String(label.size || "").toLowerCase() === "a6";
  });
  var unsized = pdfs.filter(function (label) {
    return !label.size;
  });
  var chosen = explicit.length ? explicit : (a6.length ? a6 : (unsized.length ? unsized : pdfs));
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
  isFourBySixSize: isFourBySixSize,
  mapper: mapper,
  MAX_POLLS: MAX_POLLS,
};
