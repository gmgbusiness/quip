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

/**
 * Returns public settings with masked keys. Secrets never leave this helper in full.
 */
function publicSettings(app) {
  var record = settingsRecord(app);
  var box = record.get("defaultBox") || {};
  if (typeof box === "string") {
    try { box = JSON.parse(box); } catch (err) { box = {}; }
  }
  return {
    environment: record.get("environment") || "test",
    defaultAddress: record.get("defaultAddress") || "",
    defaultBox: {
      weightKg: box.weightKg || 4.5,
      lengthCm: box.lengthCm || 40,
      widthCm: box.widthCm || 30,
      heightCm: box.heightCm || 25,
    },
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
 * Appends one line to log.txt. Keys are never written.
 */
function appendLog(app, line) {
  var record = logRecord(app);
  var existing = "";
  try {
    var files = record.get("file");
    if (files) {
      existing = "";
    }
  } catch (err) {
    existing = "";
  }
  var previous = readLogText(app, record);
  var next = previous + (previous && previous.slice(-1) !== "\n" ? "\n" : "") + line + "\n";
  record.set("file", $filesystem.fileFromBytes(next, "log.txt"));
  app.save(record);
}

/**
 * Reads the current log file text.
 */
function readLogText(app, record) {
  try {
    var name = record.getString("file");
    if (!name) {
      return "";
    }
    var path = record.baseFilesPath() + "/" + name;
    return toString($os.readFile(path));
  } catch (err) {
    return "";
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
