/// <reference path="../pb_data/types.d.ts" />

/**
 * Adds visitor counting collections and a hidden server-side salt.
 * Raw IP and raw user-agent are never stored. Client rules stay locked.
 */
migrate((app) => {
  const settings = app.findCollectionByNameOrId("settings");
  if (!settings.fields.getByName("visitorSalt")) {
    settings.fields.add(new TextField({
      name: "visitorSalt",
      required: false,
      hidden: true,
    }));
    app.save(settings);
  }

  try {
    app.findCollectionByNameOrId("visits");
  } catch (err) {
    const visits = new Collection({
      type: "base",
      name: "visits",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: "date", name: "at", required: true },
        { type: "text", name: "hash", required: true },
      ],
    });
    app.save(visits);
  }

  try {
    app.findCollectionByNameOrId("visitDays");
  } catch (err) {
    const visitDays = new Collection({
      type: "base",
      name: "visitDays",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: "text", name: "day", required: true },
        { type: "number", name: "visits", required: false },
        { type: "number", name: "unique", required: false },
      ],
    });
    app.save(visitDays);
  }
}, (app) => {
  ["visitDays", "visits"].forEach((name) => {
    try {
      app.delete(app.findCollectionByNameOrId(name));
    } catch (err) {
      // Collection may already be gone during a partial rollback.
    }
  });
  try {
    const settings = app.findCollectionByNameOrId("settings");
    const field = settings.fields.getByName("visitorSalt");
    if (field) {
      settings.fields.removeById(field.id);
      app.save(settings);
    }
  } catch (err) {
    // Settings collection may already be gone during rollback.
  }
});
