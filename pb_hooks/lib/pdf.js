/**
 * Builds a minimal one-page 4x6 PDF used only for recorded fixture labels.
 * Live Freightcom labels are downloaded as PDFs and are not typeset here.
 */
function fixtureLabelPdf(lines) {
  var contentLines = (lines || ["Fixture label"]).map(function (line, index) {
    var y = 400 - index * 18;
    return "BT /F1 12 Tf 24 " + y + " Td (" + escapePdf(line) + ") Tj ET";
  });
  var stream = contentLines.join("\n");
  var objects = [];
  objects.push("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n");
  objects.push("2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n");
  objects.push("3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 288 432] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n");
  objects.push("4 0 obj << /Length " + stream.length + " >> stream\n" + stream + "\nendstream endobj\n");
  objects.push("5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n");
  var body = "%PDF-1.4\n";
  var offsets = [0];
  objects.forEach(function (obj) {
    offsets.push(body.length);
    body += obj;
  });
  var xref = body.length;
  body += "xref\n0 6\n0000000000 65535 f \n";
  for (var i = 1; i <= 5; i++) {
    body += padOffset(offsets[i]) + " 00000 n \n";
  }
  body += "trailer << /Size 6 /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  return body;
}

/**
 * Escapes PDF literal string characters.
 */
function escapePdf(text) {
  return String(text).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/**
 * Pads an xref offset to 10 digits.
 */
function padOffset(n) {
  var s = String(n);
  while (s.length < 10) {
    s = "0" + s;
  }
  return s;
}

/**
 * Encodes a binary string as base64 without Node Buffer (PocketBase JSVM).
 */
function toBase64(binary) {
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var out = "";
  var i = 0;
  while (i < binary.length) {
    var a = binary.charCodeAt(i++) & 255;
    var b = i < binary.length ? binary.charCodeAt(i++) & 255 : NaN;
    var c = i < binary.length ? binary.charCodeAt(i++) & 255 : NaN;
    var triple = (a << 16) | ((isNaN(b) ? 0 : b) << 8) | (isNaN(c) ? 0 : c);
    out += chars[(triple >> 18) & 63];
    out += chars[(triple >> 12) & 63];
    out += isNaN(b) ? "=" : chars[(triple >> 6) & 63];
    out += isNaN(c) ? "=" : chars[triple & 63];
  }
  return out;
}

module.exports = {
  fixtureLabelPdf: fixtureLabelPdf,
  toBase64: toBase64,
};
