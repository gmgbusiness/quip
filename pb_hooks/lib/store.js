var keys = require("./keys.js");
var logline = require("./logline.js");

/**
 * Loads the singleton settings record.
 */
function settingsRecord(app) {
  var rows = app.findRecordsByFilter("settings", "id != ''", "", 1, 0);
  if (!rows.length) {
    throw new Error("Settings record is missing");
  }
  return rows[0];
}

/**
 * Loads the singleton log record.
 */
function logRecord(app) {
  var rows = app.findRecordsByFilter("log", "id != ''", "", 1, 0);
  if (!rows.length) {
    throw new Error("Log record is missing");
  }
  return rows[0];
}

var FALLBACK_BOX = { weightKg: 4.5, lengthCm: 40, widthCm: 30, heightCm: 25 };
var pendingQuotes = {};
var loggedQuotes = {};
var logLock = false;
var mapper = require("./freightcom-map.js");

/**
 * Returns a finite number inside the allowed range, or null.
 */
function boundedNumber(value, min, max) {
  var number = Number(value);
  if (!isFinite(number) || number < min || number > max) {
    return null;
  }
  return number;
}

/**
 * Accepts a default box only when every measurement is a plain number in range.
 * Rejects strings and other values that are not measurements.
 */
function parseDefaultBox(input) {
  var box = input || {};
  if (typeof box === "string") {
    try { box = JSON.parse(box); } catch (err) { return null; }
  }
  if (!box || typeof box !== "object") {
    return null;
  }
  var weightKg = boundedNumber(box.weightKg, 0.01, 10000);
  var lengthCm = boundedNumber(box.lengthCm, 0.1, 1000);
  var widthCm = boundedNumber(box.widthCm, 0.1, 1000);
  var heightCm = boundedNumber(box.heightCm, 0.1, 1000);
  if (weightKg == null || lengthCm == null || widthCm == null || heightCm == null) {
    return null;
  }
  return { weightKg: weightKg, lengthCm: lengthCm, widthCm: widthCm, heightCm: heightCm };
}

/**
 * Returns a stored default box, or the fallback measurements when the stored value is unusable.
 */
function safeDefaultBox(input) {
  return parseDefaultBox(input) || {
    weightKg: FALLBACK_BOX.weightKg,
    lengthCm: FALLBACK_BOX.lengthCm,
    widthCm: FALLBACK_BOX.widthCm,
    heightCm: FALLBACK_BOX.heightCm,
  };
}

/**
 * Remembers the quote that started a rate request so the log is not taken from the poll URL.
 */
function rememberQuote(requestId, quote) {
  if (!requestId) {
    return;
  }
  pendingQuotes[String(requestId)] = quote || {};
}

/**
 * Builds QUOTE log fields from the remembered quote and the cheapest returned rate.
 * Box count and weight are quantity-expanded totals, not the first box row.
 * Returns null when this request was already logged or was never started here.
 */
function quoteLogFields(requestId, cheapest, env) {
  var id = String(requestId || "");
  if (!id || loggedQuotes[id] || !pendingQuotes[id]) {
    return null;
  }
  loggedQuotes[id] = true;
  var quote = pendingQuotes[id];
  delete pendingQuotes[id];
  var from = quote.from || {};
  var to = quote.to || {};
  var totals = mapper.packageTotals(quote.boxes);
  return {
    from: from.label || "unknown",
    to: String(to.postalCode || "").replace(/\s+/g, ""),
    country: to.country || "CA",
    boxes: totals.boxes || 1,
    weightKg: totals.weightKg || "",
    cheapest: cheapest && cheapest.name,
    price: cheapest && cheapest.price,
    currency: cheapest && cheapest.currency,
    env: env,
    fixture: !!quote.fixture,
  };
}

/**
 * Returns public settings with masked keys. Secrets never leave this helper in full.
 */
function publicSettings(app) {
  var record = settingsRecord(app);
  return {
    environment: record.get("environment") || "test",
    defaultAddress: record.get("defaultAddress") || "",
    defaultBox: safeDefaultBox(record.get("defaultBox")),
    freightcomApiKey: keys.maskKey(keys.readSecret(record, "freightcomApiKey")),
    googlePlacesKey: keys.maskKey(keys.readSecret(record, "googlePlacesKey")),
    freightcomReady: !!keys.readSecret(record, "freightcomApiKey"),
    placesReady: !!keys.readSecret(record, "googlePlacesKey"),
    fixtures: String($os.getenv("QUIP_FREIGHTCOM_FIXTURES") || "") === "1",
  };
}

/**
 * Reads the Freightcom key for server-side calls only.
 */
function freightcomKey(app) {
  return keys.readSecret(settingsRecord(app), "freightcomApiKey");
}

/**
 * Reads the Places key for server-side calls only.
 */
function placesKey(app) {
  return keys.readSecret(settingsRecord(app), "googlePlacesKey");
}

/**
 * Reads the active Freightcom environment.
 */
function environment(app) {
  return settingsRecord(app).get("environment") || "test";
}

/**
 * Serializes an address record for the browser.
 */
function addressJson(record) {
  return {
    id: record.id,
    label: record.get("label"),
    name: record.get("name"),
    company: record.get("company"),
    street: record.get("street"),
    unit: record.get("unit"),
    city: record.get("city"),
    province: record.get("province"),
    postalCode: record.get("postalCode"),
    country: record.get("country") || "CA",
    phone: record.get("phone"),
    email: record.get("email"),
    locationType: record.get("locationType") || "commercial",
    isDefault: !!record.get("isDefault"),
  };
}

/**
 * Lists saved ship-from addresses.
 */
function listAddresses(app) {
  return app.findRecordsByFilter("addresses", "id != ''", "label", 200, 0).map(addressJson);
}

/**
 * Creates or updates a ship-from address from a request body.
 */
function saveAddress(app, body, id) {
  var collection = app.findCollectionByNameOrId("addresses");
  var record = id ? app.findRecordById("addresses", id) : new Record(collection);
  ["label", "name", "company", "street", "unit", "city", "province", "postalCode", "country", "phone", "email", "locationType"].forEach(function (field) {
    if (body[field] !== undefined) {
      record.set(field, body[field]);
    }
  });
  if (!record.get("country")) {
    record.set("country", "CA");
  }
  if (!record.get("locationType")) {
    record.set("locationType", "commercial");
  }
  if (body.isDefault) {
    listAddresses(app).forEach(function (item) {
      if (item.isDefault && item.id !== record.id) {
        var other = app.findRecordById("addresses", item.id);
        other.set("isDefault", false);
        app.save(other);
      }
    });
    record.set("isDefault", true);
  }
  app.save(record);
  if (record.get("isDefault")) {
    var settings = settingsRecord(app);
    settings.set("defaultAddress", record.id);
    app.save(settings);
  }
  return addressJson(record);
}

/**
 * Waits until this process can append the log without overlapping another append.
 */
function acquireLogLock() {
  var spins = 0;
  while (logLock) {
    spins += 1;
    if (spins > 200) {
      throw new Error("Log append is busy");
    }
    sleep(10);
  }
  logLock = true;
}

/**
 * Releases the in-process log append lock.
 */
function releaseLogLock() {
  logLock = false;
}

/**
 * Appends one line to log.txt. Keys are never written.
 * A failed read aborts the append so the existing file is not replaced with one line.
 * Appends are serialized so two events cannot drop a line.
 */
function appendLog(app, line) {
  acquireLogLock();
  try {
    var record = logRecord(app);
    var previous = readLogText(app, record);
    var next = previous + (previous && previous.slice(-1) !== "\n" ? "\n" : "") + line + "\n";
    record.set("file", $filesystem.fileFromBytes(next, "log.txt"));
    app.save(record);
  } finally {
    releaseLogLock();
  }
}

/**
 * Reads the current log file text.
 * Throws when a stored file cannot be read, instead of returning empty text.
 */
function readLogText(app, record) {
  var name = "";
  try {
    name = record.getString("file");
  } catch (err) {
    throw new Error("Could not read the log file name");
  }
  if (!name) {
    return "";
  }
  // PocketBase baseFilesPath is relative to dataDir/storage, not the process cwd.
  var path = app.dataDir() + "/storage/" + record.baseFilesPath() + "/" + name;
  try {
    return toString($os.readFile(path));
  } catch (err) {
    throw new Error("Could not read the existing log");
  }
}

/**
 * Appends a QUOTE line using the spec format.
 */
function logQuote(app, fields) {
  appendLog(app, logline.quoteLine(fields));
}

/**
 * Appends a BOOKED line using the spec format.
 */
function logBooked(app, fields) {
  appendLog(app, logline.bookedLine(fields));
}

module.exports = {
  parseDefaultBox: parseDefaultBox,
  safeDefaultBox: safeDefaultBox,
  rememberQuote: rememberQuote,
  quoteLogFields: quoteLogFields,
  settingsRecord: settingsRecord,
  publicSettings: publicSettings,
  freightcomKey: freightcomKey,
  placesKey: placesKey,
  environment: environment,
  listAddresses: listAddresses,
  saveAddress: saveAddress,
  addressJson: addressJson,
  appendLog: appendLog,
  logQuote: logQuote,
  logBooked: logBooked,
  readLogText: readLogText,
};
