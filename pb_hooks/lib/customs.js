/**
 * Customs is required when the destination country is outside Canada.
 * The Country field was added beyond the ASCII wireframe so this check can run.
 */
function needsCustoms(country) {
  var code = String(country || "CA").trim().toUpperCase();
  return code !== "" && code !== "CA";
}

/**
 * Parses a unit-value field such as "8.50 USD" into amount and currency.
 */
function parseUnitValue(raw) {
  var text = String(raw || "").trim();
  var match = text.match(/^([0-9]+(?:\.[0-9]+)?)\s*([A-Za-z]{3})?$/);
  if (!match) {
    return { amount: 0, currency: "USD" };
  }
  return {
    amount: parseFloat(match[1]),
    currency: (match[2] || "USD").toUpperCase(),
  };
}

module.exports = {
  needsCustoms: needsCustoms,
  parseUnitValue: parseUnitValue,
};
