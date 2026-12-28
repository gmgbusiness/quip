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
 * Shifts a UTC instant into America/Toronto wall time using the DST offset.
 */
function torontoLocal(date) {
  var d = date || new Date();
  var dst = torontoIsDst(d);
  var offsetHours = dst ? -4 : -5;
  return {
    local: new Date(d.getTime() + offsetHours * 3600 * 1000),
    dst: dst,
  };
}

/**
 * Formats a timestamp in America/Toronto with a numeric offset for the txt log.
 */
function torontoStamp(date) {
  var shifted = torontoLocal(date);
  var local = shifted.local;
  return local.getUTCFullYear() + "-" + pad(local.getUTCMonth() + 1) + "-" + pad(local.getUTCDate()) +
    "T" + pad(local.getUTCHours()) + ":" + pad(local.getUTCMinutes()) + ":" + pad(local.getUTCSeconds()) +
    (shifted.dst ? "-04:00" : "-05:00");
}

/**
 * Returns today's calendar date in America/Toronto for Freightcom expected_ship_date.
 */
function torontoDate(date) {
  var local = torontoLocal(date).local;
  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth() + 1,
    day: local.getUTCDate(),
  };
}

/**
 * Keeps a log field on one line and inside a short length.
 */
function logField(value, max) {
  return String(value == null ? "" : value).replace(/[\r\n"]/g, " ").slice(0, max || 80);
}

/**
 * Builds one append-only QUOTE log line. Never includes API keys.
 * Fixture quotes are marked so they are not read as live Freightcom history.
 */
function quoteLine(fields) {
  return torontoStamp() +
    " QUOTE from=" + logField(fields.from) +
    " to=" + logField(fields.to, 16) +
    " " + logField(fields.country, 8) +
    " boxes=" + logField(fields.boxes, 8) +
    " weightKg=" + logField(fields.weightKg, 16) +
    " cheapest=\"" + logField(fields.cheapest) + "\"" +
    " price=" + logField(fields.price, 16) +
    " currency=" + logField(fields.currency, 8) +
    " env=" + logField(fields.env, 16) +
    (fields.fixture ? " fixture=1" : "");
}

/**
 * Builds one append-only BOOKED log line. Never includes API keys.
 * Fixture bookings are marked so they are not read as live Freightcom history.
 */
function bookedLine(fields) {
  return torontoStamp() +
    " BOOKED ref=" + logField(fields.ref) +
    " carrier=\"" + logField(fields.carrier) + "\"" +
    " price=" + logField(fields.price, 16) +
    " currency=" + logField(fields.currency, 8) +
    " tracking=" + logField(fields.tracking) +
    " env=" + logField(fields.env, 16) +
    (fields.fixture ? " fixture=1" : "");
}

module.exports = {
  torontoStamp: torontoStamp,
  torontoDate: torontoDate,
  logField: logField,
  quoteLine: quoteLine,
  bookedLine: bookedLine,
  torontoIsDst: torontoIsDst,
};
