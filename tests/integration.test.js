const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");

const BASE = process.env.QUIP_TEST_URL || "http://127.0.0.1:8090";
const EMAIL = process.env.QUIP_TEST_EMAIL || "";
const PASSWORD = process.env.QUIP_TEST_PASSWORD || "";

var token = "";
var stateAttempt = { id: "" };

/**
 * Sends a JSON request to the running PocketBase test server.
 */
function api(method, path, body, auth) {
  var headers = { "Content-Type": "application/json" };
  if (auth) {
    headers.Authorization = auth;
  }
  return fetch(BASE + path, {
    method: method,
    headers: headers,
    body: body ? JSON.stringify(body) : undefined,
  }).then(function (res) {
    return res.json().catch(function () {
      return {};
    }).then(function (data) {
      return { status: res.status, data: data };
    });
  });
}

/**
 * Signs in and completes dummy 2FA.
 */
function signInVerified() {
  return api("POST", "/api/collections/users/auth-with-password", {
    identity: EMAIL,
    password: PASSWORD,
  }).then(function (res) {
    assert.equal(res.status, 200);
    token = res.data.token;
    return api("GET", "/api/quip/settings", null, token);
  }).then(function (blocked) {
    assert.equal(blocked.status, 403);
    return api("POST", "/api/quip/2fa/verify", { code: "000000" }, token);
  }).then(function (ok) {
    assert.equal(ok.status, 200);
  });
}

/**
 * Polls a rate request until done or the attempt budget is spent.
 */
function pollRates(id, attempt) {
  return api("GET", "/api/quip/rates/" + id, null, token).then(function (res) {
    if (res.data.done || attempt >= 20) {
      return res;
    }
    return new Promise(function (resolve) {
      setTimeout(resolve, 200);
    }).then(function () {
      return pollRates(id, attempt + 1);
    });
  });
}

/**
 * Polls a shipment until booked or failed.
 */
function pollShipment(id, attempt) {
  return api("GET", "/api/quip/shipments/" + id, null, token).then(function (res) {
    if (res.data.status === "booked" || res.status >= 400 || attempt >= 20) {
      return res;
    }
    return new Promise(function (resolve) {
      setTimeout(resolve, 200);
    }).then(function () {
      return pollShipment(id, attempt + 1);
    });
  });
}

describe("Quip API paths", { skip: process.env.QUIP_SKIP_INTEGRATION === "1" || !EMAIL || !PASSWORD }, function () {
  before(function () {
    return fetch(BASE + "/api/health").then(function (res) {
      if (!res.ok) {
        throw new Error("PocketBase is not running at " + BASE);
      }
      return signInVerified();
    });
  });

  /**
   * Dummy 2FA rejects a non-digit code.
   */
  it("rejects a dummy 2FA code that is not six digits", function () {
    return api("POST", "/api/collections/users/auth-with-password", {
      identity: EMAIL,
      password: PASSWORD,
    }).then(function (res) {
      return api("POST", "/api/quip/2fa/verify", { code: "12" }, res.data.token);
    }).then(function (res) {
      assert.equal(res.status, 400);
    }).then(signInVerified);
  });

  /**
   * Missing Freightcom key disables rates with a Settings prompt.
   */
  it("degrades rates when the Freightcom key is missing", function () {
    return api("POST", "/api/quip/settings", { clearFreightcomApiKey: true }, token).then(function () {
      return api("POST", "/api/quip/rates", { to: { postalCode: "H2Y2M4" } }, token);
    }).then(function (res) {
      assert.equal(res.status, 400);
      assert.match(String(res.data.message || ""), /Settings/);
    });
  });

  /**
   * Missing Places key degrades autocomplete to plain entry.
   */
  /**
   * Unauthenticated callers cannot read Settings or collection records.
   */
  it("rejects unauthenticated settings and hides key collections", function () {
    return api("GET", "/api/quip/settings").then(function (res) {
      assert.equal(res.status, 401);
      return api("GET", "/api/collections/settings/records");
    }).then(function (records) {
      assert.ok(records.status === 401 || records.status === 403 || records.status === 404);
    });
  });

  /**
   * Missing Places key degrades autocomplete to plain entry.
   */
  it("degrades Places autocomplete when the Places key is missing", function () {
    return api("POST", "/api/quip/settings", { clearGooglePlacesKey: true }, token).then(function () {
      return api("POST", "/api/quip/places/autocomplete", { input: "417 Rue" }, token);
    }).then(function (res) {
      assert.equal(res.status, 200);
      assert.equal(res.data.degraded, true);
    });
  });

  /**
   * Fixture rates, booking, international customs, timeout, and booking failure.
   */
  /**
   * Fixture rates, booking, international customs, timeout, booking failure, and idempotent retry.
   */
  it("quotes, books, times out, and fails booking with fixtures", function () {
    var quote = {
      from: {
        label: "Warehouse",
        name: "Shipper",
        street: "100 Rue Example",
        city: "Montreal",
        province: "QC",
        postalCode: "H2Y2M4",
        country: "CA",
        email: "shipper@quip.local",
      },
      to: {
        name: "Recipient",
        street: "417 Rue Saint-Pierre",
        city: "Montreal",
        province: "QC",
        postalCode: "H2Y2M4",
        country: "CA",
        locationType: "commercial",
        email: "recv@example.com",
      },
      boxes: [{ weightKg: 4.5, lengthCm: 40, widthCm: 30, heightCm: 25, quantity: 1 }],
      service: "parcel",
      signatureRequired: true,
    };
    return api("POST", "/api/quip/settings", { freightcomApiKey: "fixture-key" }, token).then(function () {
      return api("POST", "/api/quip/addresses", {
        label: "Warehouse - Montreal",
        name: "Shipper",
        street: "100 Rue Example",
        city: "Montreal",
        province: "QC",
        postalCode: "H2Y2M4",
        country: "CA",
        isDefault: true,
      }, token);
    }).then(function () {
      return api("POST", "/api/quip/rates", quote, token);
    }).then(function (started) {
      assert.equal(started.status, 202);
      return pollRates(started.data.request_id, 0);
    }).then(function (rates) {
      assert.equal(rates.data.done, true);
      assert.equal(rates.data.fixture, true);
      assert.ok(rates.data.rates.length >= 1);
      quote.to.country = "US";
      quote.to.city = "Buffalo";
      quote.to.province = "NY";
      quote.to.postalCode = "14201";
      quote.customs = {
        products: [{ description: "Cotton t-shirts", hsCode: "6109.10", quantity: 24, unitValue: "8.50 USD", origin: "CA", cusmaAttached: true }],
        duties: "ddp",
        classification: "B2B",
        broker: "freightcom",
      };
      return api("POST", "/api/quip/rates", quote, token);
    }).then(function (started) {
      return pollRates(started.data.request_id, 0);
    }).then(function (intl) {
      assert.equal(intl.data.done, true);
      var timeoutQuote = JSON.parse(JSON.stringify(quote));
      timeoutQuote.to.postalCode = "TIMEOUT";
      timeoutQuote.to.country = "CA";
      return api("POST", "/api/quip/rates", timeoutQuote, token);
    }).then(function (started) {
      return pollRates(started.data.request_id, 0);
    }).then(function (timed) {
      assert.equal(timed.data.done, false);
      quote.to.country = "CA";
      quote.to.city = "Montreal";
      quote.to.province = "QC";
      quote.to.postalCode = "H2Y2M4";
      quote.customs = null;
      return api("GET", "/api/quip/payment-methods", null, token);
    }).then(function (pay) {
      return api("POST", "/api/quip/book", {
        quote: quote,
        booking: { paymentMethodId: pay.data.items[0].id, pickup: "pickup", readyTime: "14h", closingTime: "17h", insurance: true, declaredValue: "250", attemptId: "attempt-book-" + Date.now() },
        rate: { serviceId: "purolator.ground", name: "Purolator Ground", price: "18.42", currency: "CAD" },
      }, token);
    }).then(function (booked) {
      assert.equal(booked.status, 202);
      stateAttempt.id = booked.data.id;
      return pollShipment(booked.data.id, 0);
    }).then(function (ready) {
      assert.equal(ready.data.status, "booked");
      assert.equal(ready.data.fixture, true);
      return api("POST", "/api/quip/book", {
        quote: quote,
        booking: { paymentMethodId: "fixture-card", pickup: "pickup", readyTime: "14h", closingTime: "17h", attemptId: ready.data.uniqueId.replace(/^quip-/, "") },
        rate: { serviceId: "purolator.ground", name: "Purolator Ground", price: "18.42", currency: "CAD" },
      }, token);
    }).then(function (retry) {
      assert.equal(retry.status, 200);
      assert.equal(retry.data.id, stateAttempt.id);
      var failQuote = JSON.parse(JSON.stringify(quote));
      failQuote.to.postalCode = "FAILBOOK";
      return api("POST", "/api/quip/book", {
        quote: failQuote,
        booking: { paymentMethodId: "fixture-card", pickup: "drop" },
        rate: { serviceId: "purolator.ground", name: "Purolator Ground", price: "18.42" },
      }, token);
    }).then(function (failed) {
      assert.equal(failed.status, 400);
    });
  });

  /**
   * The diagnostic log is behind the same login as Settings.
   */
  it("rejects an unauthenticated diagnostic log read", function () {
    return api("GET", "/api/quip/api-log").then(function (res) {
      assert.equal(res.status, 401);
    });
  });

  /**
   * Fixture Freightcom calls are stored with env=fixture, and the API key is absent.
   */
  it("logs fixture rate calls without the Freightcom key", function () {
    var quote = {
      from: {
        label: "Warehouse",
        name: "Shipper",
        street: "100 Rue Example",
        city: "Montreal",
        province: "QC",
        postalCode: "H2Y2M4",
        country: "CA",
        email: "shipper@quip.local",
      },
      to: {
        name: "Recipient",
        street: "417 Rue Saint-Pierre",
        city: "Montreal",
        province: "QC",
        postalCode: "H2Y2M4",
        country: "CA",
        email: "recv@example.com",
      },
      boxes: [{ weightKg: 4.5, lengthCm: 40, widthCm: 30, heightCm: 25, quantity: 1 }],
      service: "parcel",
    };
    return api("POST", "/api/quip/settings", { freightcomApiKey: "fixture-key" }, token).then(function () {
      return api("POST", "/api/quip/rates", quote, token);
    }).then(function (started) {
      assert.equal(started.status, 202);
      return pollRates(started.data.request_id, 0);
    }).then(function (rates) {
      assert.equal(rates.data.done, true);
      return api("GET", "/api/quip/api-log?kind=rate", null, token);
    }).then(function (log) {
      assert.equal(log.status, 200);
      assert.ok(log.data.items.length >= 1);
      assert.equal(log.data.items[0].env, "fixture");
      var encoded = JSON.stringify(log.data);
      assert.equal(encoded.indexOf("fixture-key"), -1);
      return api("GET", "/api/quip/api-log?kind=poll", null, token);
    }).then(function (polls) {
      assert.ok(polls.data.items.length >= 1);
      assert.equal(polls.data.items[0].env, "fixture");
    });
  });
});
