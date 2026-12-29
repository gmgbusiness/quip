const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");

const BASE = process.env.QUIP_TEST_URL || "http://127.0.0.1:8090";

var stateAttempt = { id: "" };
var logCookie = "";

/**
 * Reads the Quip user password for the log gate from the environment.
 * The value is never printed.
 */
function testUserPassword() {
  return String(process.env.QUIP_TEST_USER_PASSWORD || "");
}

/**
 * Sends a JSON request to the running PocketBase test server.
 * TEMPORARY (issue 18): login is commented out, so these calls send no app session token.
 * Log reads send the log unlock cookie when one is held.
 * extraHeaders can set User-Agent for visitor counting checks.
 */
function api(method, path, body, extraHeaders) {
  var headers = { "Content-Type": "application/json" };
  if (logCookie) {
    headers.Cookie = logCookie;
  }
  if (extraHeaders) {
    Object.keys(extraHeaders).forEach(function (name) {
      headers[name] = extraHeaders[name];
    });
  }
  return fetch(BASE + path, {
    method: method,
    headers: headers,
    body: body ? JSON.stringify(body) : undefined,
  }).then(function (res) {
    var setCookie = res.headers.get("set-cookie") || "";
    if (setCookie.indexOf("quip_log=") === 0 || setCookie.indexOf("quip_log=") !== -1) {
      logCookie = setCookie.split(";")[0];
    }
    return res.json().catch(function () {
      return {};
    }).then(function (data) {
      return { status: res.status, data: data };
    });
  });
}

/**
 * Creates the PocketBase users record used by the log gate when it is missing.
 * Superuser credentials come from the environment and are never logged.
 */
function ensureLogUser() {
  var adminEmail = String(process.env.QUIP_TEST_ADMIN_EMAIL || "");
  var adminPassword = String(process.env.QUIP_TEST_ADMIN_PASSWORD || "");
  var userEmail = String(process.env.QUIP_TEST_USER_EMAIL || "quip-user@example.com");
  var userPassword = testUserPassword();
  if (!adminEmail || !adminPassword || !userPassword) {
    throw new Error("Set QUIP_TEST_ADMIN_EMAIL, QUIP_TEST_ADMIN_PASSWORD, and QUIP_TEST_USER_PASSWORD for log-gate integration tests.");
  }
  return fetch(BASE + "/api/collections/_superusers/auth-with-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identity: adminEmail, password: adminPassword }),
  }).then(function (res) {
    return res.json().then(function (data) {
      if (!res.ok) {
        throw new Error("Superuser auth failed");
      }
      return data.token;
    });
  }).then(function (token) {
    return fetch(BASE + "/api/collections/users/records?perPage=1", {
      headers: { Authorization: token },
    }).then(function (res) {
      return res.json().then(function (data) {
        if (data.items && data.items.length) {
          return token;
        }
        return fetch(BASE + "/api/collections/users/records", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: token },
          body: JSON.stringify({
            email: userEmail,
            password: userPassword,
            passwordConfirm: userPassword,
          }),
        }).then(function (created) {
          if (!created.ok) {
            throw new Error("Could not create the log-gate user");
          }
          return token;
        });
      });
    });
  });
}

/**
 * Unlocks the API log with the PocketBase user password.
 */
function unlockLog() {
  return api("POST", "/api/quip/log/unlock", { password: testUserPassword() }).then(function (res) {
    if (res.status !== 200) {
      throw new Error("Log unlock failed");
    }
    return res;
  });
}

/**
 * Polls a rate request until done or the attempt budget is spent.
 */
function pollRates(id, attempt) {
  return api("GET", "/api/quip/rates/" + id).then(function (res) {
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
  return api("GET", "/api/quip/shipments/" + id).then(function (res) {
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

/**
 * Domestic parcel quote used by the fixture booking path.
 */
function sampleQuote() {
  return {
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
}

describe("Quip API paths", { skip: process.env.QUIP_SKIP_INTEGRATION === "1" }, function () {
  /**
   * Waits until PocketBase answers /api/health.
   */
  before(function () {
    return fetch(BASE + "/api/health").then(function (res) {
      if (!res.ok) {
        throw new Error("PocketBase is not running at " + BASE);
      }
      return ensureLogUser();
    });
  });

  /**
   * Missing Freightcom key disables rates with a Settings prompt.
   */
  it("degrades rates when the Freightcom key is missing", function () {
    return api("POST", "/api/quip/settings", { clearFreightcomApiKey: true }).then(function () {
      return api("POST", "/api/quip/rates", { to: { postalCode: "H2Y2M4" } });
    }).then(function (res) {
      assert.equal(res.status, 400);
      assert.match(String(res.data.message || ""), /Settings/);
    });
  });

  /**
   * Unauthenticated /api/quip settings, addresses, and log succeed while login is off.
   * PocketBase collection APIs stay denied.
   */
  it("allows unauthenticated quip routes and still denies collection APIs", function () {
    return api("GET", "/api/quip/settings").then(function (settings) {
      assert.equal(settings.status, 200);
      return api("GET", "/api/quip/addresses");
    }).then(function (addresses) {
      assert.equal(addresses.status, 200);
      return api("GET", "/api/quip/api-log");
    }).then(function (locked) {
      assert.equal(locked.status, 401);
      return api("GET", "/api/quip/visitors");
    }).then(function (visitorsLocked) {
      assert.equal(visitorsLocked.status, 401);
      return unlockLog();
    }).then(function () {
      return api("GET", "/api/quip/api-log");
    }).then(function (log) {
      assert.equal(log.status, 200);
      return api("GET", "/api/collections/settings/records");
    }).then(function (records) {
      assert.ok(records.status === 401 || records.status === 403 || records.status === 404);
      return api("GET", "/api/collections/addresses/records");
    }).then(function (addresses) {
      assert.ok(addresses.status === 401 || addresses.status === 403 || addresses.status === 404);
    });
  });

  /**
   * Missing Places key degrades autocomplete to plain entry.
   */
  it("degrades Places autocomplete when the Places key is missing", function () {
    return api("POST", "/api/quip/settings", { clearGooglePlacesKey: true }).then(function () {
      return api("POST", "/api/quip/places/autocomplete", { input: "417 Rue" });
    }).then(function (res) {
      assert.equal(res.status, 200);
      assert.equal(res.data.degraded, true);
    });
  });

  /**
   * Saving faketoken turns fixture mode on, returns five rates, and books without a session.
   */
  it("quotes five fixture rates and books with faketoken", function () {
    var quote = sampleQuote();
    return api("POST", "/api/quip/settings", { freightcomApiKey: "faketoken" }).then(function (saved) {
      assert.equal(saved.status, 200);
      assert.equal(saved.data.fixtures, true);
      return api("GET", "/api/quip/settings");
    }).then(function (settings) {
      assert.equal(settings.data.fixtures, true);
      return api("POST", "/api/quip/addresses", {
        label: "Warehouse - Montreal",
        name: "Shipper",
        street: "100 Rue Example",
        city: "Montreal",
        province: "QC",
        postalCode: "H2Y2M4",
        country: "CA",
        isDefault: true,
      });
    }).then(function () {
      return api("POST", "/api/quip/rates", quote);
    }).then(function (started) {
      assert.equal(started.status, 202);
      return pollRates(started.data.request_id, 0);
    }).then(function (rates) {
      assert.equal(rates.data.done, true);
      assert.equal(rates.data.fixture, true);
      assert.equal(rates.data.rates.length, 5);
      var ids = rates.data.rates.map(function (rate) { return rate.serviceId; });
      assert.equal(new Set(ids).size, 5);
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
      return api("POST", "/api/quip/rates", quote);
    }).then(function (started) {
      return pollRates(started.data.request_id, 0);
    }).then(function (intl) {
      assert.equal(intl.data.done, true);
      var timeoutQuote = JSON.parse(JSON.stringify(quote));
      timeoutQuote.to.postalCode = "TIMEOUT";
      timeoutQuote.to.country = "CA";
      return api("POST", "/api/quip/rates", timeoutQuote);
    }).then(function (started) {
      return pollRates(started.data.request_id, 0);
    }).then(function (timed) {
      assert.equal(timed.data.done, false);
      quote.to.country = "CA";
      quote.to.city = "Montreal";
      quote.to.province = "QC";
      quote.to.postalCode = "H2Y2M4";
      quote.customs = null;
      quote.boxes = [
        { weightKg: 4.5, lengthCm: 40, widthCm: 30, heightCm: 25, quantity: 1 },
        { weightKg: 2, lengthCm: 20, widthCm: 15, heightCm: 10, quantity: 1 },
      ];
      return api("GET", "/api/quip/payment-methods");
    }).then(function (pay) {
      assert.equal(pay.status, 200);
      return api("POST", "/api/quip/book", {
        quote: quote,
        booking: { paymentMethodId: pay.data.items[0].id, pickup: "pickup", readyTime: "14h", closingTime: "17h", insurance: true, declaredValue: "250", attemptId: "attempt-book-" + Date.now() },
        rate: { serviceId: "purolator.ground", name: "Purolator Ground", price: "18.42", currency: "CAD" },
      });
    }).then(function (booked) {
      assert.equal(booked.status, 202);
      stateAttempt.id = booked.data.id;
      return pollShipment(booked.data.id, 0);
    }).then(function (ready) {
      assert.equal(ready.data.status, "booked");
      assert.equal(ready.data.fixture, true);
      assert.equal(ready.data.labelCount, 2);
      return api("POST", "/api/quip/book", {
        quote: quote,
        booking: { paymentMethodId: "fixture-card", pickup: "pickup", readyTime: "14h", closingTime: "17h", attemptId: ready.data.uniqueId.replace(/^quip-/, "") },
        rate: { serviceId: "purolator.ground", name: "Purolator Ground", price: "18.42", currency: "CAD" },
      });
    }).then(function (retry) {
      assert.equal(retry.status, 200);
      assert.equal(retry.data.id, stateAttempt.id);
      var failQuote = JSON.parse(JSON.stringify(quote));
      failQuote.to.postalCode = "FAILBOOK";
      return api("POST", "/api/quip/book", {
        quote: failQuote,
        booking: { paymentMethodId: "fixture-card", pickup: "drop", attemptId: "fail-" + Date.now() },
        rate: { serviceId: "purolator.ground", name: "Purolator Ground", price: "18.42" },
      });
    }).then(function (failed) {
      assert.equal(failed.status, 400);
    });
  });

  /**
   * Log endpoints stay 401 until the user password unlocks them. Lock ends the session.
   */
  it("locks log reads until the user password unlocks them", function () {
    logCookie = "";
    return api("POST", "/api/quip/log/lock", {}).then(function () {
      logCookie = "";
      return api("GET", "/api/quip/api-log");
    }).then(function (locked) {
      assert.equal(locked.status, 401);
      return api("GET", "/api/quip/api-log/download");
    }).then(function (download) {
      assert.equal(download.status, 401);
      return api("POST", "/api/quip/log/unlock", { password: "wrong-password" });
    }).then(function (wrong) {
      assert.equal(wrong.status, 401);
      return unlockLog();
    }).then(function () {
      return api("GET", "/api/quip/api-log");
    }).then(function (open) {
      assert.equal(open.status, 200);
      return api("POST", "/api/quip/log/lock", {});
    }).then(function () {
      logCookie = "";
      return api("GET", "/api/quip/api-log");
    }).then(function (relocked) {
      assert.equal(relocked.status, 401);
    });
  });

  /**
   * Two same-day loads add two visits and one unique. A second user-agent adds one unique.
   * Bot user-agents are excluded. Visitor reads stay locked until the log password unlocks them.
   */
  it("counts visits, hides raw identity, excludes bots, and gates visitor reads", function () {
    var stamp = String(Date.now());
    var human = { "User-Agent": "Mozilla/5.0 QuipIntegration/" + stamp };
    var other = { "User-Agent": "Mozilla/5.0 QuipOther/" + stamp };
    var bot = { "User-Agent": "Googlebot/2.1" };
    logCookie = "";
    return api("POST", "/api/quip/log/lock", {}).then(function () {
      logCookie = "";
      return api("GET", "/api/quip/visitors");
    }).then(function (locked) {
      assert.equal(locked.status, 401);
      return unlockLog();
    }).then(function () {
      return api("GET", "/api/quip/visitors");
    }).then(function (before) {
      assert.equal(before.status, 200);
      var startVisits = before.data.todayVisits || 0;
      var startUnique = before.data.todayUnique || 0;
      return api("POST", "/api/quip/visit", {}, human).then(function (first) {
        assert.equal(first.status, 200);
        assert.equal(first.data.counted, true);
        return api("POST", "/api/quip/visit", {}, human);
      }).then(function (second) {
        assert.equal(second.data.counted, true);
        return api("GET", "/api/quip/visitors");
      }).then(function (afterSame) {
        assert.equal(afterSame.data.todayVisits, startVisits + 2);
        assert.equal(afterSame.data.todayUnique, startUnique + 1);
        return api("POST", "/api/quip/visit", {}, other);
      }).then(function () {
        return api("GET", "/api/quip/visitors");
      }).then(function (afterOther) {
        assert.equal(afterOther.data.todayUnique, startUnique + 2);
        return api("POST", "/api/quip/visit", {}, bot);
      }).then(function (botVisit) {
        assert.equal(botVisit.data.counted, false);
        return api("GET", "/api/quip/visitors");
      }).then(function (afterBot) {
        assert.equal(afterBot.data.todayVisits, startVisits + 3);
        assert.equal(afterBot.data.todayUnique, startUnique + 2);
      });
    });
  });

  /**
   * Superuser inspection shows hash-only visit rows. Collection APIs stay denied to the browser.
   */
  it("stores visit hashes without raw IP or user-agent", function () {
    var adminEmail = String(process.env.QUIP_TEST_ADMIN_EMAIL || "");
    var adminPassword = String(process.env.QUIP_TEST_ADMIN_PASSWORD || "");
    return api("POST", "/api/quip/visit", {}, { "User-Agent": "Mozilla/5.0 QuipHashCheck" }).then(function (visit) {
      assert.equal(visit.status, 200);
      return fetch(BASE + "/api/collections/_superusers/auth-with-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identity: adminEmail, password: adminPassword }),
      });
    }).then(function (res) {
      return res.json().then(function (data) {
        assert.equal(res.ok, true);
        return data.token;
      });
    }).then(function (token) {
      return fetch(BASE + "/api/collections/visits/records?perPage=50&sort=-at", {
        headers: { Authorization: token },
      }).then(function (res) {
        return res.json().then(function (data) {
          assert.equal(res.ok, true);
          assert.ok(data.items && data.items.length);
          data.items.forEach(function (row) {
            assert.equal(typeof row.hash, "string");
            assert.equal(row.hash.length, 64);
            assert.equal(row.ip, undefined);
            assert.equal(row.userAgent, undefined);
            var encoded = JSON.stringify(row);
            assert.equal(encoded.indexOf("QuipHashCheck"), -1);
          });
        });
      });
    }).then(function () {
      return api("GET", "/api/collections/visits/records");
    }).then(function (denied) {
      assert.ok(denied.status === 401 || denied.status === 403 || denied.status === 404);
    });
  });

  /**
   * Replacing faketoken with another key returns the live-calls-disabled error.
   */
  it("blocks live Freightcom calls when a non-fake key is stored", function () {
    return api("POST", "/api/quip/settings", { freightcomApiKey: "real-live-key" }).then(function (saved) {
      assert.equal(saved.data.fixtures, false);
      return api("POST", "/api/quip/rates", sampleQuote());
    }).then(function (res) {
      assert.equal(res.status, 400);
      assert.match(String(res.data.message || ""), /Live shipping calls are disabled until login returns/);
      return api("GET", "/api/quip/payment-methods");
    }).then(function (pay) {
      assert.equal(pay.status, 400);
      assert.match(String(pay.data.message || ""), /Live shipping calls are disabled until login returns/);
      return api("POST", "/api/quip/book", {
        quote: sampleQuote(),
        booking: { paymentMethodId: "pay", pickup: "drop", attemptId: "live-block-" + Date.now() },
        rate: { serviceId: "purolator.ground", name: "Purolator Ground", price: "18.42" },
      });
    }).then(function (book) {
      assert.equal(book.status, 400);
      assert.match(String(book.data.message || ""), /Live shipping calls are disabled until login returns/);
    });
  });

  /**
   * Fixture Freightcom calls are stored with env=fixture, and faketoken is absent.
   */
  it("logs fixture rate calls without the Freightcom key", function () {
    var quote = sampleQuote();
    return api("POST", "/api/quip/settings", { freightcomApiKey: "faketoken" }).then(function () {
      return api("POST", "/api/quip/rates", quote);
    }).then(function (started) {
      assert.equal(started.status, 202);
      return pollRates(started.data.request_id, 0);
    }).then(function (rates) {
      assert.equal(rates.data.done, true);
      return unlockLog();
    }).then(function () {
      return api("GET", "/api/quip/api-log?kind=rate");
    }).then(function (log) {
      assert.equal(log.status, 200);
      assert.ok(log.data.items.length >= 1);
      assert.equal(log.data.items[0].env, "fixture");
      var encoded = JSON.stringify(log.data);
      assert.equal(encoded.indexOf("faketoken"), -1);
      return api("GET", "/api/quip/api-log?kind=poll");
    }).then(function (polls) {
      assert.ok(polls.data.items.length >= 1);
      assert.equal(polls.data.items[0].env, "fixture");
    });
  });
});
