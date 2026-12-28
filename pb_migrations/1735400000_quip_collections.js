/// <reference path="../pb_data/types.d.ts" />

/**
 * Creates Quip collections, locks client rules so keys stay server-side,
 * and seeds the singleton settings and log records.
 */
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  users.fields.add(new BoolField({
    name: "twoFactorVerified",
    required: false,
  }));
  users.listRule = null;
  users.viewRule = "id = @request.auth.id";
  users.createRule = null;
  users.updateRule = null;
  users.deleteRule = null;
  app.save(users);

  const addresses = new Collection({
    type: "base",
    name: "addresses",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "text", name: "label", required: true },
      { type: "text", name: "name", required: true },
      { type: "text", name: "company" },
      { type: "text", name: "street", required: true },
      { type: "text", name: "unit" },
      { type: "text", name: "city", required: true },
      { type: "text", name: "province", required: true },
      { type: "text", name: "postalCode", required: true },
      { type: "text", name: "country", required: true },
      { type: "text", name: "phone" },
      { type: "email", name: "email" },
      { type: "select", name: "locationType", maxSelect: 1, values: ["commercial", "residential", "limited"] },
      { type: "bool", name: "isDefault" },
    ],
  });
  app.save(addresses);

  const settings = new Collection({
    type: "base",
    name: "settings",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "relation", name: "defaultAddress", maxSelect: 1, collectionId: addresses.id },
      { type: "json", name: "defaultBox" },
      { type: "select", name: "environment", maxSelect: 1, values: ["test", "production"] },
      { type: "text", name: "freightcomApiKey", hidden: true },
      { type: "text", name: "googlePlacesKey", hidden: true },
    ],
  });
  app.save(settings);

  const log = new Collection({
    type: "base",
    name: "log",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "file", name: "file", maxSelect: 1, mimeTypes: ["text/plain"] },
      { type: "text", name: "note" },
    ],
  });
  app.save(log);

  const shipments = new Collection({
    type: "base",
    name: "shipments",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { type: "text", name: "freightcomId" },
      { type: "text", name: "reference" },
      { type: "text", name: "carrier" },
      { type: "text", name: "tracking" },
      { type: "text", name: "status" },
      { type: "json", name: "payload" },
      { type: "json", name: "documents" },
      { type: "text", name: "environment" },
    ],
  });
  app.save(shipments);

  const settingsRecord = new Record(settings);
  settingsRecord.set("environment", "test");
  settingsRecord.set("defaultBox", { weightKg: 4.5, lengthCm: 40, widthCm: 30, heightCm: 25 });
  app.save(settingsRecord);

  const logRecord = new Record(log);
  logRecord.set("note", "one record holding log.txt; each quote and booking appends a line");
  // PocketBase rejects an empty file upload, so the log starts with a header line.
  logRecord.set("file", $filesystem.fileFromBytes("# Quip append-only log\n", "log.txt"));
  app.save(logRecord);
}, (app) => {
  ["shipments", "log", "settings", "addresses"].forEach((name) => {
    try {
      app.delete(app.findCollectionByNameOrId(name));
    } catch (err) {
      // Collection may already be gone during a partial rollback.
    }
  });
  try {
    const users = app.findCollectionByNameOrId("users");
    const field = users.fields.getByName("twoFactorVerified");
    if (field) {
      users.fields.removeById(field.id);
      app.save(users);
    }
  } catch (err) {
    // Users collection is owned by PocketBase and is left in place.
  }
});
