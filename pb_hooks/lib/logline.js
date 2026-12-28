/**
 * Returns the UTC instant of the nth Sunday of a month at the given UTC hour.
 */
function nthSundayUtc(year, monthIndex, nth, utcHour) {
  var first = new Date(Date.UTC(year, monthIndex, 1, utcHour, 0, 0));
  var day = first.getUTCDay();
  var date = 1 + ((7 - day) % 7) + (nth - 1) * 7;
  return Date.UTC(year, monthIndex, date, utcHour, 0, 0);
}

/**
 * Returns true when America/Toronto is on daylight saving time.
 * PocketBase JSVM has no Intl, so the offset is computed from the DST rules.
 */
function torontoIsDst(date) {
  var year = date.getUTCFullYear();
  var start = nthSundayUtc(year, 2, 2, 7);
  var end = nthSundayUtc(year, 10, 1, 6);
  var t = date.getTime();
  return t >= start && t < end;
}

/**
 * Pads a number to two digits.
 */
function pad(value) {
  return (value < 10 ? "0" : "") + value;
}

/**
 * Formats a timestamp in America/Toronto with a numeric offset for the txt log.
 */
function torontoStamp(date) {
  var d = date || new Date();
  var dst = torontoIsDst(d);
  var offsetHours = dst ? -4 : -5;
  var local = new Date(d.getTime() + offsetHours * 3600 * 1000);
  return local.getUTCFullYear() + "-" + pad(local.getUTCMonth() + 1) + "-" + pad(local.getUTCDate()) +
    "T" + pad(local.getUTCHours()) + ":" + pad(local.getUTCMinutes()) + ":" + pad(local.getUTCSeconds()) +
    (dst ? "-04:00" : "-05:00");
}

/**
 * Builds one append-only QUOTE log line. Never includes API keys.
 */
function quoteLine(fields) {
  return torontoStamp() +
    " QUOTE from=" + fields.from +
    " to=" + fields.to +
    " " + fields.country +
    " boxes=" + fields.boxes +
    " weightKg=" + fields.weightKg +
    " cheapest=\"" + fields.cheapest + "\"" +
    " price=" + fields.price +
    " currency=" + fields.currency +
    " env=" + fields.env;
}

/**
 * Builds one append-only BOOKED log line. Never includes API keys.
 */
function bookedLine(fields) {
  return torontoStamp() +
    " BOOKED ref=" + fields.ref +
    " carrier=\"" + fields.carrier + "\"" +
    " price=" + fields.price +
    " currency=" + fields.currency +
    " tracking=" + fields.tracking +
    " env=" + fields.env;
}

module.exports = {
  torontoStamp: torontoStamp,
  quoteLine: quoteLine,
  bookedLine: bookedLine,
  torontoIsDst: torontoIsDst,
};
