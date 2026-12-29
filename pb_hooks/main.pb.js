/// <reference path="../pb_data/types.d.ts" />

/*
 * TEMPORARY (issue 18): login is commented out so Quip can be tested without sign-in.
 * Restore by uncommenting this block. Do not delete it.
 *
 * Marks the password session unusable until dummy 2FA succeeds.
 *
onRecordAuthRequest((e) => {
  if (e.authMethod === "password" && e.record) {
    e.record.set("twoFactorVerified", false);
    e.record.set("twoFactorToken", "");
    e.app.save(e.record);
  }
  e.next();
}, "users");
 */

/*
 * TEMPORARY (issue 18): login is commented out so Quip can be tested without sign-in.
 * Restore by uncommenting this block. Do not delete it.
 *
 * Blocks collection APIs for a password session that has not finished 2FA.
 *
routerUse((e) => {
  var path = "";
  try {
    path = e.request.url.path;
  } catch (err) {
    path = "";
  }
  var isCollection = path.indexOf("/api/collections/") === 0;
  var isAuth = path.indexOf("/auth-") !== -1 || path.indexOf("/auth/") !== -1;
  if (isCollection && !isAuth && e.auth && e.auth.collection().name === "users") {
    var twofa = require(__hooks + "/lib/twofa.js");
    var record = e.app.findRecordById("users", e.auth.id);
    if (!twofa.isTwoFactorVerified(record, twofa.requestToken(e))) {
      throw new ForbiddenError("Two-factor verification required");
    }
  }
  return e.next();
});
 */

/*
 * TEMPORARY (issue 18): login is commented out so Quip can be tested without sign-in.
 * Restore by uncommenting this block. Do not delete it.
 *
 * Session probe used by the SPA after password login.
 *
routerAdd("GET", "/api/quip/session", (e) => {
  if (!e.auth) {
    return e.json(200, { authenticated: false, twoFactorVerified: false });
  }
  var twofa = require(__hooks + "/lib/twofa.js");
  var record = e.app.findRecordById("users", e.auth.id);
  return e.json(200, {
    authenticated: true,
    twoFactorVerified: twofa.isTwoFactorVerified(record, twofa.requestToken(e)),
    email: record.get("email"),
  });
});
 */

/*
 * TEMPORARY (issue 18): login is commented out so Quip can be tested without sign-in.
 * Restore by uncommenting this block. Do not delete it.
 *
 * Dummy 2FA verify. Any six digits proceed. Replace verifyTwoFactor for TOTP.
 *
routerAdd("POST", "/api/quip/2fa/verify", (e) => {
  if (!e.auth) {
    throw new UnauthorizedError("Sign in required");
  }
  var twofa = require(__hooks + "/lib/twofa.js");
  var http = require(__hooks + "/lib/http.js");
  var body = http.readBody(e);
  if (!twofa.verifyTwoFactor(String(body.code || ""))) {
    throw new BadRequestError("Enter six digits to continue.");
  }
  var record = e.app.findRecordById("users", e.auth.id);
  record.set("twoFactorVerified", true);
  record.set("twoFactorToken", twofa.requestToken(e));
  e.app.save(record);
  return e.json(200, { ok: true, twoFactorVerified: true });
}, $apis.requireAuth("users"));
 */

/*
 * TEMPORARY (issue 18): login is commented out so Quip can be tested without sign-in.
 * Restore by uncommenting this block. Do not delete it.
 *
 * Clears the second-factor flag on logout.
 *
routerAdd("POST", "/api/quip/logout", (e) => {
  if (e.auth) {
    var record = e.app.findRecordById("users", e.auth.id);
    record.set("twoFactorVerified", false);
    record.set("twoFactorToken", "");
    e.app.save(record);
  }
  return e.json(200, { ok: true });
});
 */

/**
 * Returns masked settings for the Settings screen.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 */
routerAdd("GET", "/api/quip/settings", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var store = require(__hooks + "/lib/store.js");
  return e.json(200, store.publicSettings(e.app));
} /*, $apis.requireAuth("users") */);

/**
 * Saves environment and optional replacement keys.
 * Stored defaultBox is cleared on every save; the UI no longer reads it.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 */
routerAdd("POST", "/api/quip/settings", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var store = require(__hooks + "/lib/store.js");
  var body = http.readBody(e);
  var record = store.settingsRecord(e.app);
  if (body.environment === "test" || body.environment === "production") {
    record.set("environment", body.environment);
  }
  // Issue 40: default box sizes are gone. Clear any leftover stored value on save.
  record.set("defaultBox", null);
  if (body.defaultAddress) {
    record.set("defaultAddress", body.defaultAddress);
  }
  if (body.freightcomApiKey) {
    record.set("freightcomApiKey", String(body.freightcomApiKey));
  }
  if (body.clearFreightcomApiKey) {
    record.set("freightcomApiKey", "");
  }
  if (body.googlePlacesKey) {
    record.set("googlePlacesKey", String(body.googlePlacesKey));
  }
  if (body.clearGooglePlacesKey) {
    record.set("googlePlacesKey", "");
  }
  e.app.save(record);
  return e.json(200, store.publicSettings(e.app));
} /*, $apis.requireAuth("users") */);

/**
 * Lists ship-from addresses.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 */
routerAdd("GET", "/api/quip/addresses", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var store = require(__hooks + "/lib/store.js");
  return e.json(200, { items: store.listAddresses(e.app) });
} /*, $apis.requireAuth("users") */);

/**
 * Creates a ship-from address.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 */
routerAdd("POST", "/api/quip/addresses", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var store = require(__hooks + "/lib/store.js");
  return e.json(200, store.saveAddress(e.app, http.readBody(e)));
} /*, $apis.requireAuth("users") */);

/**
 * Updates a ship-from address.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 */
routerAdd("PATCH", "/api/quip/addresses/{id}", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var store = require(__hooks + "/lib/store.js");
  return e.json(200, store.saveAddress(e.app, http.readBody(e), e.request.pathValue("id")));
} /*, $apis.requireAuth("users") */);

/**
 * Places autocomplete proxy. Key stays on the server.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 */
routerAdd("POST", "/api/quip/places/autocomplete", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var store = require(__hooks + "/lib/store.js");
  var places = require(__hooks + "/lib/places.js");
  var apilog = require(__hooks + "/lib/apilog.js");
  var key = store.placesKey(e.app);
  if (!key) {
    return e.json(200, { degraded: true, predictions: [] });
  }
  var body = http.readBody(e);
  apilog.begin(apilog.contextFromApp(e.app, ""));
  var result;
  try {
    result = places.autocomplete(key, body.input || "", body.sessionToken || "");
  } finally {
    apilog.end();
  }
  if (result.error) {
    return e.json(200, {
      degraded: true,
      status: result.status,
      message: result.message,
      predictions: [],
    });
  }
  return e.json(200, { degraded: false, predictions: result.predictions || [] });
} /*, $apis.requireAuth("users") */);

/**
 * Places details proxy. Key stays on the server.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 */
routerAdd("POST", "/api/quip/places/details", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var store = require(__hooks + "/lib/store.js");
  var places = require(__hooks + "/lib/places.js");
  var key = store.placesKey(e.app);
  if (!key) {
    return e.json(200, { degraded: true });
  }
  var apilog = require(__hooks + "/lib/apilog.js");
  var body = http.readBody(e);
  apilog.begin(apilog.contextFromApp(e.app, ""));
  var result;
  try {
    result = places.details(key, body.placeId || "", body.sessionToken || "");
  } finally {
    apilog.end();
  }
  if (result.error) {
    return e.json(200, {
      degraded: true,
      status: result.status,
      message: result.message,
    });
  }
  return e.json(200, result);
} /*, $apis.requireAuth("users") */);

/**
 * Starts a Freightcom rate request, or returns the missing-key degrade.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 * Live Freightcom calls stay blocked until login returns.
 */
routerAdd("POST", "/api/quip/rates", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var store = require(__hooks + "/lib/store.js");
  var freightcom = require(__hooks + "/lib/freightcom.js");
  var key = store.freightcomKey(e.app);
  try {
    freightcom.requireFreightcomReady(key);
  } catch (readyErr) {
    throw new BadRequestError(readyErr.message);
  }
  var quote = http.readBody(e);
  var mapper = freightcom.mapper;
  if (!mapper.internationalEmailsReady(quote)) {
    throw new BadRequestError("International shipments need an email on both the ship-from address and the destination.");
  }
  var apilog = require(__hooks + "/lib/apilog.js");
  apilog.begin(apilog.contextFromApp(e.app, ""));
  var started;
  try {
    started = freightcom.startRate(store.environment(e.app), key, quote);
  } finally {
    apilog.end();
  }
  store.rememberQuote(started.request_id, quote);
  return e.json(202, started);
} /*, $apis.requireAuth("users") */);

/**
 * Polls a rate request. When done, appends a QUOTE log line.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 */
routerAdd("GET", "/api/quip/rates/{id}", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var store = require(__hooks + "/lib/store.js");
  var freightcom = require(__hooks + "/lib/freightcom.js");
  var key = store.freightcomKey(e.app);
  try {
    freightcom.requireFreightcomReady(key);
  } catch (readyErr) {
    throw new BadRequestError(readyErr.message);
  }
  var apilog = require(__hooks + "/lib/apilog.js");
  apilog.begin(apilog.contextFromApp(e.app, e.request.pathValue("id")));
  var payload;
  try {
    payload = freightcom.pollRate(store.environment(e.app), key, e.request.pathValue("id"));
  } finally {
    apilog.end();
  }
  var done = payload.status && payload.status.done;
  var rates = done ? freightcom.mapper.normalizeRates(payload) : [];
  if (done && rates.length) {
    var fields = store.quoteLogFields(
      e.request.pathValue("id"),
      rates[0],
      store.logEnvironment(store.environment(e.app), require(__hooks + "/lib/fixtures.js").fixturesEnabled(key))
    );
    if (fields) {
      var wrote = apilog.safeBusinessAppend(function () {
        store.logQuote(e.app, fields);
      });
      if (!wrote) {
        store.restoreQuoteLog(fields);
      }
    }
  }
  return e.json(200, {
    done: !!done,
    timedOut: !!payload.timedOut,
    fixture: !!payload.fixture,
    rates: rates,
  });
} /*, $apis.requireAuth("users") */);

/**
 * Lists payment methods on file. The UI never collects card details.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 */
routerAdd("GET", "/api/quip/payment-methods", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var store = require(__hooks + "/lib/store.js");
  var freightcom = require(__hooks + "/lib/freightcom.js");
  var key = store.freightcomKey(e.app);
  try {
    freightcom.requireFreightcomReady(key);
  } catch (readyErr) {
    throw new BadRequestError(readyErr.message);
  }
  var apilog = require(__hooks + "/lib/apilog.js");
  apilog.begin(apilog.contextFromApp(e.app, ""));
  try {
    return e.json(200, { items: freightcom.paymentMethods(store.environment(e.app), key) });
  } finally {
    apilog.end();
  }
} /*, $apis.requireAuth("users") */);

/**
 * Submits a booking. Long-running Freightcom work is polled by the client.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 */
routerAdd("POST", "/api/quip/book", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var store = require(__hooks + "/lib/store.js");
  var freightcom = require(__hooks + "/lib/freightcom.js");
  var key = store.freightcomKey(e.app);
  try {
    freightcom.requireFreightcomReady(key);
  } catch (readyErr) {
    throw new BadRequestError(readyErr.message);
  }
  var body = http.readBody(e);
  if (!freightcom.mapper.internationalEmailsReady(body.quote || {})) {
    throw new BadRequestError("International shipments need an email on both the ship-from address and the destination.");
  }
  var uniqueId = freightcom.mapper.bookingUniqueId(body.booking || {});
  var existing = [];
  try {
    existing = e.app.findRecordsByFilter("shipments", "uniqueId = {:uniqueId}", "", 1, 0, { uniqueId: uniqueId });
  } catch (err) {
    existing = [];
  }
  if (existing.length) {
    var prior = existing[0];
    return e.json(prior.get("status") === "booked" ? 200 : 202, {
      id: prior.id,
      freightcomId: prior.get("freightcomId"),
      status: prior.get("status"),
      fixture: !!prior.get("fixture"),
    });
  }
  var apilog = require(__hooks + "/lib/apilog.js");
  apilog.begin(apilog.contextFromApp(e.app, ""));
  var started;
  try {
    started = freightcom.startShipment(store.environment(e.app), key, body.quote, body.booking, body.rate);
  } finally {
    apilog.end();
  }
  if (started.error) {
    throw new BadRequestError(started.message || "Booking failed");
  }
  var fixturesOn = require(__hooks + "/lib/fixtures.js").fixturesEnabled(key);
  var collection = e.app.findCollectionByNameOrId("shipments");
  var record = new Record(collection);
  record.set("freightcomId", started.id);
  record.set("status", "submitted");
  record.set("carrier", (body.rate && body.rate.name) || "");
  record.set("environment", store.environment(e.app));
  record.set("uniqueId", uniqueId);
  record.set("fixture", fixturesOn || !!started.fixture);
  record.set("payload", body);
  e.app.save(record);
  return e.json(202, { id: record.id, freightcomId: started.id, status: "submitted", fixture: !!started.fixture });
} /*, $apis.requireAuth("users") */);

/**
 * Polls booking status until labels are ready, then stores PDF documents.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 */
routerAdd("GET", "/api/quip/shipments/{id}", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var store = require(__hooks + "/lib/store.js");
  var freightcom = require(__hooks + "/lib/freightcom.js");
  var record = e.app.findRecordById("shipments", e.request.pathValue("id"));
  if (record.get("status") === "booked") {
    return e.json(200, http.shipmentPublic(record));
  }
  var key = store.freightcomKey(e.app);
  try {
    freightcom.requireFreightcomReady(key);
  } catch (readyErr) {
    throw new BadRequestError(readyErr.message);
  }
  var apilog = require(__hooks + "/lib/apilog.js");
  apilog.begin(apilog.contextFromApp(e.app, record.get("freightcomId")));
  var payload;
  try {
    payload = freightcom.pollShipment(store.environment(e.app), key, record.get("freightcomId"));
  } finally {
    apilog.end();
  }
  if (payload.error) {
    record.set("status", "failed");
    e.app.save(record);
    throw new BadRequestError(payload.message || "Booking failed");
  }
  var shipment = payload.shipment || payload;
  var ready = payload.status === "booked" || (shipment && (shipment.labels || shipment.primary_tracking_number));
  if (!ready && payload.status === "pending") {
    return e.json(200, { id: record.id, status: "submitted", fixture: !!payload.fixture });
  }
  if (!ready && !(shipment && shipment.id)) {
    return e.json(200, { id: record.id, status: "submitted", fixture: !!payload.fixture });
  }
  var documents;
  apilog.begin(apilog.contextFromApp(e.app, record.get("freightcomId")));
  try {
    documents = payload.documents || http.collectDocuments(freightcom, shipment);
  } finally {
    apilog.end();
  }
  record.set("status", "booked");
  record.set("reference", shipment.unique_id || shipment.id || record.get("freightcomId"));
  record.set("tracking", shipment.primary_tracking_number || "");
  record.set("documents", documents);
  if (shipment.rate && shipment.rate.service_name) {
    record.set("carrier", shipment.rate.service_name);
  }
  e.app.save(record);
  var bookingPayload = http.parseJsonField(record.get("payload"));
  var rate = bookingPayload.rate || {};
  apilog.safeBusinessAppend(function () {
    store.logBooked(e.app, {
      ref: record.get("reference"),
      carrier: record.get("carrier"),
      price: rate.price || "",
      currency: rate.currency || "CAD",
      tracking: record.get("tracking"),
      env: store.logEnvironment(store.environment(e.app), !!record.get("fixture")),
    });
  });
  return e.json(200, http.shipmentPublic(record));
} /*, $apis.requireAuth("users") */);

/**
 * Serves a stored label, BOL, or customs PDF for browser preview and print.
 * TEMPORARY (issue 18): requireAuth and requireVerified are commented out until login returns.
 */
routerAdd("GET", "/api/quip/shipments/{id}/documents/{kind}", (e) => {
  var http = require(__hooks + "/lib/http.js");
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var record = e.app.findRecordById("shipments", e.request.pathValue("id"));
  var documents = http.parseJsonField(record.get("documents"));
  var kind = e.request.pathValue("kind");
  var file = null;
  if (kind === "label") {
    var labels = documents.labels || [];
    var index = parseInt(e.request.url.query().get("index") || "0", 10) || 0;
    file = labels[index];
  } else {
    file = documents[kind];
  }
  if (!file || !file.pdfBase64) {
    throw new NotFoundError("Document is not available");
  }
  var bytes = http.decodeBase64(file.pdfBase64);
  e.response.header().set("Content-Type", "application/pdf");
  e.response.header().set("Content-Disposition", "inline; filename=\"" + (file.name || kind + ".pdf") + "\"");
  return e.blob(200, "application/pdf", bytes);
} /*, $apis.requireAuth("users") */);

/**
 * Reports whether the API log is unlocked and whether a PocketBase user exists.
 * TEMPORARY (issue 18): app login stays commented out. This gate is log-only.
 * When login returns later, an authenticated session may satisfy the gate.
 */
routerAdd("GET", "/api/quip/log/status", (e) => {
  var loggate = require(__hooks + "/lib/loggate.js");
  return e.json(200, loggate.statusPayload(e.app, e));
});

/**
 * Unlocks the API log with the PocketBase users password.
 * The password is verified server-side and is never stored, logged, or returned.
 * TEMPORARY (issue 18): app login stays commented out. This gate is log-only.
 * When login returns later, an authenticated session may satisfy the gate.
 */
routerAdd("POST", "/api/quip/log/unlock", (e) => {
  var http = require(__hooks + "/lib/http.js");
  var loggate = require(__hooks + "/lib/loggate.js");
  var body = http.readBody(e);
  var result = loggate.unlock(e.app, e, body.password);
  // Drop the password from the parsed body so later logging cannot echo it.
  if (body && typeof body === "object") {
    body.password = "";
  }
  return e.json(result.status, result.body);
});

/**
 * Ends the log session immediately and clears the HttpOnly cookie.
 * TEMPORARY (issue 18): app login stays commented out. This gate is log-only.
 */
routerAdd("POST", "/api/quip/log/lock", (e) => {
  var loggate = require(__hooks + "/lib/loggate.js");
  return e.json(200, loggate.lock(e));
});

/**
 * Lists diagnostic API log entries newest first.
 * Requires a live log unlock session. Client-side hiding is not enough.
 * TEMPORARY (issue 18): requireAuth and requireVerified stay commented out until login returns.
 * When login returns later, an authenticated session may satisfy the gate.
 */
routerAdd("GET", "/api/quip/api-log", (e) => {
  var http = require(__hooks + "/lib/http.js");
  var loggate = require(__hooks + "/lib/loggate.js");
  loggate.requireSession(e);
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var apilog = require(__hooks + "/lib/apilog.js");
  var kind = "";
  try {
    kind = String(e.request.url.query().get("kind") || "");
  } catch (err) {
    kind = "";
  }
  if (kind && ["rate", "book", "poll", "places", "error"].indexOf(kind) === -1) {
    throw new BadRequestError("Unknown log filter");
  }
  return e.json(200, {
    items: apilog.listEntries(e.app, kind),
    retention: { maxEntries: apilog.MAX_ENTRIES, maxBytes: apilog.MAX_BYTES },
  });
} /*, $apis.requireAuth("users") */);

/**
 * Records one app page-load visit. The browser calls this once on boot and ignores failure.
 * Raw IP and raw user-agent are hashed with a server-side salt and never stored.
 * Obvious bot user-agents are excluded. This route sets no cookie.
 * TEMPORARY (issue 18): login is commented out. Counting stays fire-and-forget.
 */
routerAdd("POST", "/api/quip/visit", (e) => {
  var visitors = require(__hooks + "/lib/visitors.js");
  var loggate = require(__hooks + "/lib/loggate.js");
  try {
    var result = visitors.recordVisit(
      e.app,
      visitors.requestIp(e) || loggate.clientKey(e),
      visitors.requestUserAgent(e)
    );
    return e.json(200, { ok: true, counted: !!result.counted });
  } catch (err) {
    // Counting must never break page load, rate, or booking.
    return e.json(200, { ok: false, counted: false });
  }
});

/**
 * Returns approximate visitor counts for Settings Diagnostics.
 * Requires a live log unlock session. Counts are not public.
 * TEMPORARY (issue 18): requireAuth and requireVerified stay commented out until login returns.
 * When login returns later, an authenticated session may satisfy the gate.
 */
routerAdd("GET", "/api/quip/visitors", (e) => {
  var loggate = require(__hooks + "/lib/loggate.js");
  loggate.requireSession(e);
  var visitors = require(__hooks + "/lib/visitors.js");
  return e.json(200, visitors.summary(e.app));
} /*, $apis.requireAuth("users") */);

/**
 * Downloads the raw diagnostic JSONL log.
 * Requires a live log unlock session. Client-side hiding is not enough.
 * TEMPORARY (issue 18): requireAuth and requireVerified stay commented out until login returns.
 * When login returns later, an authenticated session may satisfy the gate.
 */
routerAdd("GET", "/api/quip/api-log/download", (e) => {
  var http = require(__hooks + "/lib/http.js");
  var loggate = require(__hooks + "/lib/loggate.js");
  loggate.requireSession(e);
  // TEMPORARY (issue 18): login is commented out. Restore: http.requireVerified(e);
  // http.requireVerified(e);
  var apilog = require(__hooks + "/lib/apilog.js");
  var text = apilog.readRaw(e.app);
  var bytes = [];
  var i = 0;
  for (i = 0; i < text.length; i++) {
    bytes.push(text.charCodeAt(i) & 255);
  }
  e.response.header().set("Content-Type", "application/x-ndjson");
  e.response.header().set("Content-Disposition", "attachment; filename=\"quip-api-log.jsonl\"");
  return e.blob(200, "application/x-ndjson", bytes);
} /*, $apis.requireAuth("users") */);
