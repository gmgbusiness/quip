/// <reference path="../pb_data/types.d.ts" />

/**
 * Adds session-bound dummy 2FA, booking idempotency, and fixture markers.
 * Existing installs already ran the first Quip migration.
 */
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  if (!users.fields.getByName("twoFactorToken")) {
    users.fields.add(new TextField({
      name: "twoFactorToken",
      required: false,
      hidden: true,
    }));
    app.save(users);
  }

  const shipments = app.findCollectionByNameOrId("shipments");
  if (!shipments.fields.getByName("uniqueId")) {
    shipments.fields.add(new TextField({
      name: "uniqueId",
      required: false,
    }));
  }
  if (!shipments.fields.getByName("fixture")) {
    shipments.fields.add(new BoolField({
      name: "fixture",
      required: false,
    }));
  }
  app.save(shipments);
}, (app) => {
  try {
    const users = app.findCollectionByNameOrId("users");
    const tokenField = users.fields.getByName("twoFactorToken");
    if (tokenField) {
      users.fields.removeById(tokenField.id);
      app.save(users);
    }
  } catch (err) {
    // Users collection is owned by PocketBase and is left in place.
  }
  try {
    const shipments = app.findCollectionByNameOrId("shipments");
    ["uniqueId", "fixture"].forEach((name) => {
      const field = shipments.fields.getByName(name);
      if (field) {
        shipments.fields.removeById(field.id);
      }
    });
    app.save(shipments);
  } catch (err) {
    // Shipments collection may already be gone during rollback.
  }
});
