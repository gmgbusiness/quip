/**
 * Masks a stored secret for Settings: "Not set", or "Set ...." plus last four characters.
 */
function maskKey(value) {
  if (!value) {
    return { set: false, display: "Not set" };
  }
  var text = String(value);
  var last = text.length <= 4 ? text : text.slice(-4);
  return { set: true, display: "Set ...." + last };
}

/**
 * Reads a hidden settings field without exposing it to API responses.
 */
function readSecret(record, field) {
  if (!record) {
    return "";
  }
  var value = record.get(field);
  return value ? String(value) : "";
}

module.exports = {
  maskKey: maskKey,
  readSecret: readSecret,
};
