/**
 * Requires a signed-in user who has completed dummy 2FA.
 * PocketBase isolates each handler, so this lives in a required module.
 * TEMPORARY (issue 18): handlers comment out calls to this function until login returns.
 * Keep the function so restoring login is an uncomment, not a rewrite.
 */
function requireVerified(e) {
  if (!e.auth) {
    throw new UnauthorizedError("Sign in required");
  }
  var twofa = require(__hooks + "/lib/twofa.js");
  var record = e.app.findRecordById("users", e.auth.id);
  if (!twofa.isTwoFactorVerified(record, twofa.requestToken(e))) {
    throw new ForbiddenError("Two-factor verification required");
  }
}

/**
 * Reads a JSON object body from the request.
 */
function readBody(e) {
  try {
    return e.requestInfo().body || {};
  } catch (err) {
    return {};
  }
}

/**
 * Decodes a base64 PDF into a byte array for e.blob.
 */
function decodeBase64(b64) {
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var clean = String(b64).replace(/[^A-Za-z0-9+/=]/g, "");
  var bytes = [];
  for (var i = 0; i < clean.length; i += 4) {
    var n = (chars.indexOf(clean[i]) << 18) |
      (chars.indexOf(clean[i + 1]) << 12) |
      ((clean[i + 2] === "=" ? 0 : chars.indexOf(clean[i + 2])) << 6) |
      (clean[i + 3] === "=" ? 0 : chars.indexOf(clean[i + 3]));
    bytes.push((n >> 16) & 255);
    if (clean[i + 2] !== "=") {
      bytes.push((n >> 8) & 255);
    }
    if (clean[i + 3] !== "=") {
      bytes.push(n & 255);
    }
  }
  return bytes;
}

/**
 * Parses a PocketBase JSON field that may arrive as an object or a string.
 */
function parseJsonField(value) {
  if (!value) {
    return {};
  }
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch (err) {
      return {};
    }
  }
  if (typeof value.string === "function") {
    try {
      return JSON.parse(String(value.string()));
    } catch (err) {
      return {};
    }
  }
  return value;
}

/**
 * Public shipment payload without internal Freightcom URLs.
 */
function shipmentPublic(record) {
  var documents = parseJsonField(record.get("documents"));
  var labels = documents.labels || [];
  return {
    id: record.id,
    status: record.get("status"),
    reference: record.get("reference"),
    carrier: record.get("carrier"),
    tracking: record.get("tracking"),
    environment: record.get("environment"),
    fixture: !!record.get("fixture"),
    uniqueId: record.get("uniqueId") || "",
    labelCount: labels.length,
    hasBol: !!(documents.bol && documents.bol.pdfBase64),
    hasCustoms: !!(documents.customs && documents.customs.pdfBase64),
    payload: parseJsonField(record.get("payload")),
  };
}

/**
 * Downloads Freightcom PDF labels (never ZPL) and optional BOL/customs files.
 */
function collectDocuments(freightcom, shipment) {
  var urls = freightcom.pdfLabelUrls(shipment);
  var labels = urls.map(function (url, index) {
    return { name: "label-" + (index + 1) + ".pdf", pdfBase64: freightcom.downloadPdf(url) };
  });
  var documents = { labels: labels, bol: null, customs: null };
  if (shipment.customs_invoice_url) {
    documents.customs = { name: "customs.pdf", pdfBase64: freightcom.downloadPdf(shipment.customs_invoice_url) };
  }
  var bolUrl = shipment.bol_url || shipment.bill_of_lading_url;
  if (bolUrl) {
    documents.bol = { name: "bol.pdf", pdfBase64: freightcom.downloadPdf(bolUrl) };
  }
  return documents;
}

module.exports = {
  requireVerified: requireVerified,
  readBody: readBody,
  decodeBase64: decodeBase64,
  parseJsonField: parseJsonField,
  shipmentPublic: shipmentPublic,
  collectDocuments: collectDocuments,
};
