var keys = require("./keys.js");
var logline = require("./logline.js");
var fixtures = require("./fixtures.js");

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
 * Returns null when this request was already logged or was never started here.
 * Marks the request logged so a second poll does not duplicate the line.
 * Call restoreQuoteLog when the append fails so a later poll can retry.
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
  var totals = quoteBoxTotals(quote.boxes);
  return {
    from: from.label || "unknown",
    to: String(to.postalCode || "").replace(/\s+/g, ""),
    country: to.country || "CA",
    boxes: totals.boxes,
    weightKg: totals.weightKg,
    cheapest: cheapest && cheapest.name,
    price: cheapest && cheapest.price,
    currency: cheapest && cheapest.currency,
    env: env,
    requestId: id,
    quote: quote,
  };
}

/**
 * Restores a quote so a failed QUOTE append can be retried on the next poll.
 */
function restoreQuoteLog(fields) {
  if (!fields || !fields.requestId) {
    return;
  }
  var id = String(fields.requestId);
  delete loggedQuotes[id];
  pendingQuotes[id] = fields.quote || {};
}

/**
 * Counts quantity-expanded boxes and sums their weight for the QUOTE log line.
 */
function quoteBoxTotals(boxes) {
  var count = 0;
  var weight = 0;
  (boxes || []).forEach(function (box) {
    var qty = Math.max(1, parseInt(box.quantity, 10) || 1);
    count += qty;
    weight += (Number(box.weightKg) || 0) * qty;
  });
  return { boxes: count || 1, weightKg: weight || "" };
}

/**
 * Marks a log env value when fixture Freightcom responses are active.
 */
function logEnvironment(env, fixtures) {
  if (fixtures) {
    return "fixture";
  }
  return env || "test";
}

/**
 * Returns public settings with masked keys. Secrets never leave this helper in full.
 * fixtures follows the same predicate as Freightcom calls, including a stored faketoken.
 */
function publicSettings(app) {
  var record = settingsRecord(app);
  var freightcomApiKey = keys.readSecret(record, "freightcomApiKey");
  return {
    environment: record.get("environment") || "test",
    defaultAddress: record.get("defaultAddress") || "",
    defaultBox: safeDefaultBox(record.get("defaultBox")),
    freightcomApiKey: keys.maskKey(freightcomApiKey),
    googlePlacesKey: keys.maskKey(keys.readSecret(record, "googlePlacesKey")),
    freightcomReady: !!freightcomApiKey,
    placesReady: !!keys.readSecret(record, "googlePlacesKey"),
    fixtures: fixtures.fixturesEnabled(freightcomApiKey),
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
 * Appends one line to log.txt. Keys are never written.
 * A read failure aborts the append so the existing log is not replaced.
 * Concurrent appends wait on a process lock because PocketBase handlers share one process.
 */
function appendLog(app, line) {
  var spins = 0;
  while (logLock && spins < 200) {
    sleep(10);
    spins += 1;
  }
  if (logLock) {
    throw new Error("Log is busy");
  }
  logLock = true;
  try {
    var record = logRecord(app);
    var previous = readLogText(app, record);
    var next = previous + (previous && previous.slice(-1) !== "\n" ? "\n" : "") + line + "\n";
    record.set("file", $filesystem.fileFromBytes(next, "log.txt"));
    app.save(record);
  } finally {
    logLock = false;
  }
}

/**
 * Reads the current log file text. Throws when a stored file cannot be read.
 * PocketBase stores uploads under dataDir/storage, not at baseFilesPath alone.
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
  var key = record.baseFilesPath() + "/" + name;
  var fsys = app.newFilesystem();
  try {
    var reader = fsys.getReader(key);
    try {
      return toString(reader);
    } finally {
      if (reader && typeof reader.close === "function") {
        reader.close();
      }
    }
  } catch (err) {
    try {
      var diskPath = app.dataDir() + "/storage/" + key;
      return toString($os.readFile(diskPath));
    } catch (diskErr) {
      throw new Error("Could not read log.txt");
    }
  } finally {
    if (fsys && typeof fsys.close === "function") {
      fsys.close();
    }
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
  restoreQuoteLog: restoreQuoteLog,
  quoteBoxTotals: quoteBoxTotals,
  logEnvironment: logEnvironment,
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
