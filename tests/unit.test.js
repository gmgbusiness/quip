const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const twofa = require("../pb_hooks/lib/twofa.js");
const customs = require("../pb_hooks/lib/customs.js");
const keys = require("../pb_hooks/lib/keys.js");
const mapper = require("../pb_hooks/lib/freightcom-map.js");
const logline = require("../pb_hooks/lib/logline.js");
const store = require("../pb_hooks/lib/store.js");
const freightcom = require("../pb_hooks/lib/freightcom.js");
const places = require("../pb_hooks/lib/places.js");
const apilog = require("../pb_hooks/lib/apilog.js");
const addressParse = require("../pb_public/js/address-parse.js");

/**
 * Dummy 2FA accepts any six digits and rejects other strings.
 */
describe("dummy 2FA", function () {
  it("accepts six digits", function () {
    assert.equal(twofa.verifyTwoFactor("123456"), true);
  });
  /**
   * Dummy 2FA rejects anything that is not exactly six digits.
   */
  it("rejects short or non-digit codes", function () {
    assert.equal(twofa.verifyTwoFactor("12345"), false);
    assert.equal(twofa.verifyTwoFactor("abcdef"), false);
  });
  /**
   * Session-bound 2FA requires the stored token to match this request.
   */
  it("binds verification to the session token", function () {
    var record = {
      get: function (name) {
        if (name === "twoFactorVerified") return true;
        if (name === "twoFactorToken") return "token-a";
        return "";
      },
    };
    assert.equal(twofa.isTwoFactorVerified(record, "token-a"), true);
    assert.equal(twofa.isTwoFactorVerified(record, "token-b"), false);
  });
});

/**
 * Customs appears only when destination country is outside Canada.
 */
describe("customs country check", function () {
  it("skips Canada", function () {
    assert.equal(customs.needsCustoms("CA"), false);
    assert.equal(customs.needsCustoms("ca"), false);
  });
  /**
   * Destinations outside Canada open the customs block.
   */
  it("requires customs for the United States", function () {
    assert.equal(customs.needsCustoms("US"), true);
  });
});

/**
 * Settings masks keys and never returns the full secret.
 */
describe("key masking", function () {
  it("shows Not set for an empty key", function () {
    assert.deepEqual(keys.maskKey(""), { set: false, display: "Not set" });
  });
  /**
   * Masked keys show only the last four characters.
   */
  it("shows only the last four characters", function () {
    assert.deepEqual(keys.maskKey("secret-a1b2"), { set: true, display: "Set ....a1b2" });
  });
});

/**
 * Freightcom mapping uses kg/cm, packaging chips, and cheapest-first rates.
 */
describe("Freightcom mapping", function () {
  it("maps pallet to the same kg/cm measurements as parcel", function () {
    var packages = mapper.expandPackages([{ weightKg: 4.5, lengthCm: 40, widthCm: 30, heightCm: 25, quantity: 1 }]);
    assert.equal(packages[0].measurements.weight.unit, "kg");
    assert.equal(packages[0].measurements.cuboid.unit, "cm");
    assert.equal(mapper.packagingType("pallet"), "pallet");
  });
  /**
   * Normalized rates are ordered cheapest first.
   */
  it("sorts normalized rates cheapest first", function () {
    var rates = mapper.normalizeRates({
      rates: [
        { service_id: "b", service_name: "B", total: { value: "2000", currency: "CAD" } },
        { service_id: "a", service_name: "A", total: { value: "1842", currency: "CAD" } },
      ],
    });
    assert.equal(rates[0].name, "A");
    assert.equal(rates[0].price, "18.42");
  });
  /**
   * International quotes keep each party's own email and do not copy the shipper onto the destination.
   */
  it("does not copy the ship-from email onto the destination", function () {
    var quote = {
      from: { street: "1 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Shipper", email: "shipper@example.com" },
      to: { street: "2 Main", city: "Buffalo", province: "NY", postalCode: "14201", country: "US", name: "Recv" },
      boxes: [{ weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, quantity: 1 }],
      service: "parcel",
      customs: { products: [{ description: "Shirt", hsCode: "6109.10", quantity: 1, unitValue: "8.50 USD", origin: "CA", sku: "TEE-1" }] },
    };
    var body = mapper.rateRequest(quote);
    assert.deepEqual(body.details.origin.email_addresses, ["shipper@example.com"]);
    assert.deepEqual(body.details.destination.email_addresses, []);
    assert.equal(mapper.internationalEmailsReady(quote), false);
    assert.equal(body.details.customs_data.products[0].sku_code, "TEE-1");
  });
  /**
   * Rate and booking payloads never include deliver_to_post_office, even if a quote still carries the old flag.
   */
  it("omits the post-office field from rate and booking payloads", function () {
    var quote = {
      from: { street: "1 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Shipper" },
      to: { street: "2 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Recv" },
      boxes: [{ weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, quantity: 1 }],
      service: "parcel",
      signatureRequired: true,
      deliverToPostOffice: true,
    };
    var rateBody = mapper.rateRequest(quote);
    var bookBody = mapper.shipmentRequest(quote, { paymentMethodId: "pay", pickup: "drop", attemptId: "attempt-po" }, { serviceId: "svc" });
    assert.equal(Object.prototype.hasOwnProperty.call(rateBody.details.destination, "deliver_to_post_office"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(bookBody.details.destination, "deliver_to_post_office"), false);
    assert.equal(JSON.stringify(rateBody).indexOf("deliver_to_post_office"), -1);
    assert.equal(JSON.stringify(bookBody).indexOf("deliver_to_post_office"), -1);
    assert.equal(JSON.stringify(rateBody).indexOf("deliverToPostOffice"), -1);
    assert.equal(JSON.stringify(bookBody).indexOf("deliverToPostOffice"), -1);
  });
  /**
   * Pickup windows go on pickup_details, and unique_id is reused for the same attempt.
   */
  it("puts pickup on pickup_details and reuses unique_id", function () {
    var quote = {
      from: { street: "1 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Shipper", label: "Warehouse" },
      to: { street: "2 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Recv" },
      boxes: [{ weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, quantity: 2 }],
      service: "parcel",
    };
    var booking = { paymentMethodId: "pay", pickup: "pickup", readyTime: "14h", closingTime: "17h", attemptId: "attempt-1" };
    var first = mapper.shipmentRequest(quote, booking, { serviceId: "svc" });
    var second = mapper.shipmentRequest(quote, booking, { serviceId: "svc" });
    assert.equal(first.unique_id, "quip-attempt-1");
    assert.equal(second.unique_id, first.unique_id);
    assert.equal(first.details.destination.ready_at, undefined);
    assert.equal(first.pickup_details.ready_at.hour, 14);
    assert.equal(first.pickup_details.ready_until.hour, 17);
  });
  /**
   * expected_ship_date uses the America/Toronto calendar day.
   */
  it("uses the Toronto calendar date for expected_ship_date", function () {
    var parts = logline.torontoDateParts(new Date("2026-12-29T03:30:00Z"));
    assert.deepEqual(parts, { year: 2026, month: 12, day: 28 });
  });
});

/**
 * Freightcom 4x6 labels are size a6; letter PDFs are not preferred.
 */
describe("label size", function () {
  /**
   * Unpadded a6 PDF labels are chosen over letter and padded copies.
   */
  it("prefers unpadded a6 PDF labels", function () {
    var urls = freightcom.pdfLabelUrls({
      labels: [
        { format: "pdf", size: "letter", url: "letter.pdf" },
        { format: "zpl", size: "a6", url: "label.zpl" },
        { format: "pdf", size: "a6", url: "a6-padded.pdf", padded: true },
        { format: "pdf", size: "a6", url: "a6.pdf", padded: false },
      ],
    });
    assert.deepEqual(urls, ["a6.pdf"]);
  });
});

/**
 * Places status mapping stays visible when Google rejects a request.
 */
describe("Places errors", function () {
  /**
   * REQUEST_DENIED and quota exhaustion produce a hand-entry message.
   */
  it("explains denied and quota statuses", function () {
    assert.match(places.placesErrorMessage("REQUEST_DENIED"), /IP/);
    assert.match(places.placesErrorMessage("OVER_QUERY_LIMIT"), /quota/);
  });
});

/**
 * Place Details components map onto city, province, and postal code.
 * A Toronto result must not write the postal code into province or "ON" into city.
 */
describe("Places address mapping", function () {
  /**
   * locality, administrative_area_level_1, and postal_code stay in their own fields.
   */
  it("maps Toronto components onto city, province, and postal code", function () {
    var parsed = places.parseAddress({
      formatted_address: "100 King Street West, Toronto, ON M5J 2L6, Canada",
      address_components: [
        { long_name: "100", short_name: "100", types: ["street_number"] },
        { long_name: "King Street West", short_name: "King St W", types: ["route"] },
        { long_name: "Toronto", short_name: "Toronto", types: ["locality", "political"] },
        { long_name: "Ontario", short_name: "ON", types: ["administrative_area_level_1", "political"] },
        { long_name: "M5J 2L6", short_name: "M5J 2L6", types: ["postal_code"] },
        { long_name: "Canada", short_name: "CA", types: ["country", "political"] },
      ],
    });
    assert.equal(parsed.street, "100 King Street West");
    assert.equal(parsed.city, "Toronto");
    assert.equal(parsed.province, "ON");
    assert.equal(parsed.postalCode, "M5J 2L6");
    assert.equal(parsed.country, "CA");
  });
  /**
   * Places sometimes writes "Montreal, QC" into locality. The city field keeps Montreal only.
   */
  it("strips a province suffix when mapping a Places city into the city field", function () {
    var parsed = places.parseAddress({
      formatted_address: "425 Av. Viger O, Montreal, QC H2Z 1W5, Canada",
      address_components: [
        { long_name: "425", short_name: "425", types: ["street_number"] },
        { long_name: "Avenue Viger Ouest", short_name: "Av. Viger O", types: ["route"] },
        { long_name: "Montreal, QC", short_name: "Montreal, QC", types: ["locality", "political"] },
        { long_name: "Quebec", short_name: "QC", types: ["administrative_area_level_1", "political"] },
        { long_name: "H2Z 1W5", short_name: "H2Z 1W5", types: ["postal_code"] },
        { long_name: "Canada", short_name: "CA", types: ["country", "political"] },
      ],
    });
    assert.equal(parsed.city, "Montreal");
    assert.equal(parsed.province, "QC");
    assert.equal(parsed.postalCode, "H2Z 1W5");
  });
});

/**
 * Freightcom address payloads trim, split city/province, map region codes, and format postal codes.
 * Origin and destination use the same mapper, so rate, book, and pickup stay aligned.
 */
describe("address payload normalisation", function () {
  /**
   * Builds a one-box domestic quote from origin and destination address fields.
   */
  function quoteFrom(from, to) {
    return {
      from: from,
      to: to,
      boxes: [{ weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, quantity: 1 }],
      service: "parcel",
    };
  }

  /**
   * City "Montreal, QC " drops the province suffix and the trailing space.
   */
  it("strips a city-with-province suffix on origin and destination", function () {
    var body = mapper.rateRequest(quoteFrom(
      { street: "425 Av. Viger O", city: "Montreal, QC ", province: "QC", postalCode: "H2Z 1W5", country: "CA", name: "Shipper" },
      { street: "100 King", city: "Toronto, ON", province: "ON", postalCode: "M5J 2L6", country: "CA", name: "Recv" }
    ));
    assert.equal(body.details.origin.address.city, "Montreal");
    assert.equal(body.details.origin.address.region, "QC");
    assert.equal(body.details.destination.address.city, "Toronto");
    assert.equal(body.details.destination.address.region, "ON");
  });

  /**
   * A full province or state name maps to the two-letter code on both ends.
   */
  it("maps a full-name region to the two-letter code", function () {
    var body = mapper.rateRequest(quoteFrom(
      { street: "1 Main", city: "Montreal", province: "Quebec", postalCode: "H2Y 2M4", country: "CA", name: "Shipper" },
      { street: "2 Main", city: "Toronto", province: "Ontario", postalCode: "M5J 2L6", country: "CA", name: "Recv" }
    ));
    assert.equal(body.details.origin.address.region, "QC");
    assert.equal(body.details.destination.address.region, "ON");
    var us = mapper.party({ street: "1 Main", city: "Austin", province: "Texas", postalCode: "78701", country: "US" });
    assert.equal(us.address.region, "TX");
  });

  /**
   * Leading and trailing whitespace is removed from every address string field.
   */
  it("trims whitespace on address lines, city, region, and postal code", function () {
    var mapped = mapper.party({
      street: "  425 Av. Viger O  ",
      unit: "  Suite 400  ",
      city: "  Montreal  ",
      province: "  QC  ",
      postalCode: "  H2Z1W5  ",
      country: " CA ",
      name: " Shipper ",
    });
    assert.equal(mapped.address.address_line_1, "425 Av. Viger O");
    assert.equal(mapped.address.address_line_2, "Suite 400");
    assert.equal(mapped.address.city, "Montreal");
    assert.equal(mapped.address.region, "QC");
    assert.equal(mapped.address.country, "CA");
    assert.equal(mapped.address.postal_code, "H2Z 1W5");
    assert.equal(mapped.contact_name, "Shipper");
  });

  /**
   * Lowercase unspaced Canadian postal codes become A1A 1A1.
   */
  it("normalises a lowercase unspaced Canadian postal code", function () {
    var mapped = mapper.party({
      street: "100 King",
      city: "Toronto",
      province: "ON",
      postalCode: "m6s2j1",
      country: "CA",
    });
    assert.equal(mapped.address.postal_code, "M6S 2J1");
    var origin = mapper.party({
      street: "425 Av. Viger O",
      city: "Montreal",
      province: "QC",
      postalCode: "H2Z1W5",
      country: "CA",
    });
    assert.equal(origin.address.postal_code, "H2Z 1W5");
  });

  /**
   * US ZIP+4 is preserved, including the hyphen.
   */
  it("leaves a US ZIP+4 untouched", function () {
    var mapped = mapper.party({
      street: "456 Elm Ave",
      city: "Austin",
      province: "TX",
      postalCode: "78701-1234",
      country: "US",
    });
    assert.equal(mapped.address.postal_code, "78701-1234");
    assert.equal(mapped.address.region, "TX");
  });

  /**
   * Already-clean Canadian input is unchanged, including the postal-code space.
   */
  it("leaves already-clean input unchanged", function () {
    var mapped = mapper.party({
      street: "100 King Street West",
      unit: "Suite 400",
      city: "Toronto",
      province: "ON",
      postalCode: "M5J 2L6",
      country: "CA",
      name: "Recv",
    });
    assert.deepEqual(mapped.address, {
      address_line_1: "100 King Street West",
      address_line_2: "Suite 400",
      city: "Toronto",
      region: "ON",
      country: "CA",
      postal_code: "M5J 2L6",
    });
  });

  /**
   * The live dirty rate payload from the diagnostic log is cleaned on both ends.
   */
  it("cleans the diagnostic-log origin and destination together", function () {
    var body = mapper.rateRequest(quoteFrom(
      { street: "425 Av. Viger O ", city: "Montreal, QC ", province: "QC", postalCode: "H2Z1W5", country: "CA", name: "Shipper" },
      { street: "1 King", city: "Toronto", province: "Ontario", postalCode: "m6s2j1", country: "CA", name: "Recv" }
    ));
    assert.deepEqual(body.details.origin.address, {
      address_line_1: "425 Av. Viger O",
      address_line_2: "",
      city: "Montreal",
      region: "QC",
      country: "CA",
      postal_code: "H2Z 1W5",
    });
    assert.deepEqual(body.details.destination.address, {
      address_line_1: "1 King",
      address_line_2: "",
      city: "Toronto",
      region: "ON",
      country: "CA",
      postal_code: "M6S 2J1",
    });
  });

  /**
   * Book and pickup reuse the same party mapper, so those payloads are clean too.
   */
  it("normalises book and pickup payloads the same way as rate", function () {
    var quote = quoteFrom(
      { street: "425 Av. Viger O ", city: "Montreal, QC ", province: "Quebec", postalCode: "H2Z1W5", country: "CA", name: "Shipper", label: "Warehouse" },
      { street: "1 King", city: "Toronto", province: "Ontario", postalCode: "m6s2j1", country: "CA", name: "Recv" }
    );
    var booked = mapper.shipmentRequest(quote, {
      paymentMethodId: "pay",
      pickup: "pickup",
      readyTime: "14h",
      closingTime: "17h",
      attemptId: "attempt-n",
    }, { serviceId: "svc" });
    assert.equal(booked.details.origin.address.city, "Montreal");
    assert.equal(booked.details.origin.address.region, "QC");
    assert.equal(booked.details.origin.address.postal_code, "H2Z 1W5");
    assert.equal(booked.details.destination.address.region, "ON");
    assert.equal(booked.details.destination.address.postal_code, "M6S 2J1");
    assert.equal(booked.pickup_details.date.year, booked.details.expected_ship_date.year);
  });
});

/**
 * Log lines follow the spec format and omit secrets.
 */
describe("log lines", function () {
  /**
   * QUOTE lines follow the spec format and never include keys.
   */
  it("writes a QUOTE line without keys", function () {
    var line = logline.quoteLine({
      from: "Warehouse",
      to: "H2Y2M4",
      country: "CA",
      boxes: 1,
      weightKg: 4.5,
      cheapest: "Purolator Ground",
      price: "18.42",
      currency: "CAD",
      env: "test",
    });
    assert.match(line, /QUOTE from=Warehouse to=H2Y2M4 CA/);
    assert.equal(line.indexOf("key"), -1);
  });
  /**
   * Log fields cannot inject a second line.
   */
  it("keeps a quote field on one line", function () {
    var line = logline.quoteLine({
      from: "Warehouse\nBOOKED ref=forged",
      to: "H2Y2M4",
      country: "CA",
      boxes: 1,
      weightKg: 4.5,
      cheapest: "Purolator Ground",
      price: "18.42",
      currency: "CAD",
      env: "test",
    });
    assert.equal(line.indexOf("\n"), -1);
    assert.equal(line.split("\n").length, 1);
  });
});

/**
 * Default box values are numbers only.
 */
describe("default box", function () {
  it("accepts numeric measurements", function () {
    assert.deepEqual(store.parseDefaultBox({ weightKg: 4.5, lengthCm: 40, widthCm: 30, heightCm: 25 }), {
      weightKg: 4.5,
      lengthCm: 40,
      widthCm: 30,
      heightCm: 25,
    });
  });
  /**
   * Default box measurements must be numbers, not strings.
   */
  it("rejects a non-numeric measurement", function () {
    assert.equal(store.parseDefaultBox({ weightKg: "4.5\"", lengthCm: 40, widthCm: 30, heightCm: 25 }), null);
  });
});

/**
 * Quote log totals expand quantity and sum weight.
 */
describe("quote log totals", function () {
  /**
   * Two boxes of quantity 2 count as four packages and total weight.
   */
  it("expands quantity and sums weight", function () {
    assert.deepEqual(store.quoteBoxTotals([
      { weightKg: 4.5, quantity: 2 },
      { weightKg: 1, quantity: 1 },
    ]), { boxes: 3, weightKg: 10 });
  });
  /**
   * Fixture mode marks the log environment so fixture events stay distinct.
   */
  it("marks fixture log lines", function () {
    assert.equal(store.logEnvironment("test", true), "fixture");
    assert.equal(store.logEnvironment("test", false), "test");
  });
});

/**
 * Diagnostic API log redacts secrets, records errors, and stays inside the retention cap.
 */
describe("API diagnostic log", function () {
  /**
   * Each case starts from an empty in-memory diagnostic log.
   */
  function beforeEachLog() {
    apilog.resetForTests();
  }

  /**
   * A Places URL stores the key as redacted, and the raw key is absent from the stored entry.
   */
  it("redacts the Places key from the stored entry", function () {
    beforeEachLog();
    var key = "places-test-key-xyz9";
    apilog.recordCall({
      kind: "places",
      method: "GET",
      endpoint: "/maps/api/place/autocomplete/json",
      url: "https://maps.googleapis.com/maps/api/place/autocomplete/json?input=417&key=" + key,
      request: { input: "417 Rue", key: key },
      status: 200,
      response: { status: "OK", predictions: [] },
      elapsedMs: 12,
      secrets: [key],
    });
    var stored = apilog.memorySnapshot();
    assert.equal(stored.indexOf(key), -1);
    assert.match(stored, /\[redacted\]/);
    var entries = apilog.readEntries();
    assert.equal(entries.length, 1);
    assert.equal(JSON.stringify(entries[0]).indexOf(key), -1);
  });

  /**
   * Authorization headers and unmasked card numbers never land in the stored entry.
   */
  it("redacts API keys and raw payment details", function () {
    beforeEachLog();
    var freightcomKey = "fc-test-key-ab12";
    apilog.recordCall({
      kind: "book",
      method: "POST",
      endpoint: "/shipment",
      url: "https://customer-external-api.ssd-test.freightcom.com/shipment",
      request: {
        Authorization: freightcomKey,
        payment: { card_number: "4111111111111111", cvv: "123" },
      },
      status: 200,
      response: { label: "Card on file .... 4242", card_number: ".... 4242" },
      elapsedMs: 40,
      secrets: [freightcomKey],
    });
    var stored = apilog.memorySnapshot();
    assert.equal(stored.indexOf(freightcomKey), -1);
    assert.equal(stored.indexOf("4111111111111111"), -1);
    var entry = apilog.readEntries()[0];
    assert.equal(entry.request.Authorization, apilog.REDACTED);
    assert.equal(entry.request.payment.card_number, apilog.REDACTED);
    assert.equal(entry.request.payment.cvv, apilog.REDACTED);
    assert.equal(entry.response.card_number, ".... 4242");
  });

  /**
   * A four-digit CVV is not treated as a masked last-four and is absent from the stored entry.
   */
  it("redacts a four-digit CVV from the stored entry", function () {
    beforeEachLog();
    var cvv = "7391";
    apilog.recordCall({
      kind: "book",
      method: "POST",
      endpoint: "/shipment",
      url: "https://customer-external-api.ssd-test.freightcom.com/shipment",
      request: { payment: { cvv: cvv, cvc: cvv } },
      status: 200,
      response: { label: "Card on file .... 4242" },
      elapsedMs: 8,
    });
    var stored = apilog.memorySnapshot();
    var entry = apilog.readEntries()[0];
    assert.equal(apilog.looksMasked(cvv), false);
    assert.equal(apilog.looksMasked(".... 4242"), true);
    assert.equal(entry.request.payment.cvv, apilog.REDACTED);
    assert.equal(entry.request.payment.cvc, apilog.REDACTED);
    assert.equal(stored.indexOf('"cvv":"' + cvv + '"'), -1);
    assert.equal(stored.indexOf('"cvc":"' + cvv + '"'), -1);
    assert.equal(JSON.stringify(entry.request).indexOf(cvv), -1);
  });

  /**
   * A transport error is stored with the error as raised and shows under the error filter.
   */
  it("logs a transport error path", function () {
    beforeEachLog();
    apilog.recordCall({
      kind: "rate",
      method: "POST",
      endpoint: "/rate",
      url: "https://customer-external-api.ssd-test.freightcom.com/rate",
      request: { details: {} },
      status: null,
      response: null,
      elapsedMs: 60000,
      error: "dial tcp: lookup customer-external-api.ssd-test.freightcom.com: no such host",
    });
    var errors = apilog.listEntries(null, "error");
    assert.equal(errors.length, 1);
    assert.match(errors[0].error, /no such host/);
    assert.equal(errors[0].status, null);
  });

  /**
   * Retention keeps the newest 500 entries and drops the oldest.
   */
  it("enforces the retention entry cap", function () {
    beforeEachLog();
    var i = 0;
    for (i = 0; i < apilog.MAX_ENTRIES + 7; i++) {
      apilog.recordCall({
        id: "entry-" + i,
        kind: "poll",
        method: "GET",
        endpoint: "/rate/" + i,
        request: null,
        status: 200,
        response: { n: i },
        elapsedMs: 1,
      });
    }
    var entries = apilog.readEntries();
    assert.equal(entries.length, apilog.MAX_ENTRIES);
    assert.equal(entries[0].id, "entry-7");
    assert.equal(entries[entries.length - 1].id, "entry-" + (apilog.MAX_ENTRIES + 6));
  });

  /**
   * A failed diagnostic append does not throw to the caller.
   */
  it("does not throw when a diagnostic append fails", function () {
    beforeEachLog();
    apilog.failWritesForTests(true);
    var thrown = false;
    var result = null;
    try {
      result = apilog.recordCall({
        kind: "poll",
        method: "GET",
        endpoint: "/shipment/abc",
        status: 200,
        response: {},
        elapsedMs: 3,
      });
    } catch (err) {
      thrown = true;
    }
    apilog.failWritesForTests(false);
    assert.equal(thrown, false);
    assert.ok(result);
    assert.equal(apilog.readEntries().length, 0);
  });

  /**
   * Business-log retry reports failure without throwing, so a poll can restore the quote.
   */
  it("retries a business log append and returns false on persistent failure", function () {
    var attempts = 0;
    var ok = apilog.safeBusinessAppend(function () {
      attempts += 1;
      throw new Error("append failed");
    });
    assert.equal(ok, false);
    assert.equal(attempts, 3);
  });

  /**
   * Quote log fields can be restored after a failed append so the next poll retries.
   */
  it("restores a quote after a failed QUOTE append", function () {
    store.rememberQuote("rate-1", { from: { label: "Warehouse" }, to: { postalCode: "H2Y2M4", country: "CA" }, boxes: [] });
    var fields = store.quoteLogFields("rate-1", { name: "Purolator Ground", price: "18.42", currency: "CAD" }, "fixture");
    assert.equal(fields.env, "fixture");
    assert.equal(store.quoteLogFields("rate-1", { name: "Purolator Ground" }, "fixture"), null);
    store.restoreQuoteLog(fields);
    var again = store.quoteLogFields("rate-1", { name: "Purolator Ground", price: "18.42", currency: "CAD" }, "fixture");
    assert.equal(again.from, "Warehouse");
  });
});

/**
 * Local paragraph parser fills structured address fields without Places or Freightcom.
 */
describe("paragraph address parse", function () {
  /**
   * Canadian comma form fills street, suite, city, province, and spaced postal code.
   */
  it("parses a Canadian comma address with suite and spaced postal code", function () {
    var parsed = addressParse.parseAddress("123 Main St, Suite 400, Toronto, ON M5J 2L6");
    assert.equal(parsed.street, "123 Main St");
    assert.equal(parsed.unit, "Suite 400");
    assert.equal(parsed.city, "Toronto");
    assert.equal(parsed.province, "ON");
    assert.equal(parsed.postalCode, "M5J 2L6");
    assert.equal(parsed.country, "");
    assert.equal(parsed.flagged, false);
  });

  /**
   * Canadian postal codes parse with or without the middle space.
   */
  it("parses a Canadian postal code without a space", function () {
    var parsed = addressParse.parseAddress("123 Main St, Suite 400, Toronto, ON M5J2L6");
    assert.equal(parsed.postalCode, "M5J 2L6");
    assert.equal(parsed.city, "Toronto");
  });

  /**
   * Province full names map to the same abbreviation as ON.
   */
  it("parses a Canadian province full name", function () {
    var parsed = addressParse.parseAddress("123 Main St, Toronto, Ontario M5J 2L6");
    assert.equal(parsed.province, "ON");
    assert.equal(parsed.city, "Toronto");
  });

  /**
   * Unit 4 is taken from its own comma part.
   */
  it("parses Unit 4 as the unit field", function () {
    var parsed = addressParse.parseAddress("123 Main St, Unit 4, Toronto, ON M5J 2L6");
    assert.equal(parsed.unit, "Unit 4");
    assert.equal(parsed.street, "123 Main St");
  });

  /**
   * Hash-style units such as #4 land in the unit field.
   */
  it("parses a #4 unit", function () {
    var parsed = addressParse.parseAddress("123 Main St, #4, Toronto, ON M5J 2L6");
    assert.match(parsed.unit, /4/);
    assert.equal(parsed.street, "123 Main St");
  });

  /**
   * Civic unit prefix 4-123 Main St splits unit and street.
   */
  it("parses a unit-prefixed civic street", function () {
    var parsed = addressParse.parseAddress("4-123 Main St, Toronto, ON M5J 2L6");
    assert.equal(parsed.unit, "4");
    assert.equal(parsed.street, "123 Main St");
  });

  /**
   * US comma form fills street, city, state, and ZIP.
   */
  it("parses a US address with city, state, and ZIP", function () {
    var parsed = addressParse.parseAddress("456 Elm Ave, Austin, TX 78701");
    assert.equal(parsed.street, "456 Elm Ave");
    assert.equal(parsed.city, "Austin");
    assert.equal(parsed.province, "TX");
    assert.equal(parsed.postalCode, "78701");
    assert.equal(parsed.flagged, false);
  });

  /**
   * ZIP+4 stays intact in the postal field.
   */
  it("parses a US ZIP+4", function () {
    var parsed = addressParse.parseAddress("456 Elm Ave, Austin, TX 78701-1234");
    assert.equal(parsed.postalCode, "78701-1234");
    assert.equal(parsed.city, "Austin");
  });

  /**
   * A company line before the street maps to the existing company field.
   */
  it("parses a name/company line before the street", function () {
    var parsed = addressParse.parseAddress("Acme Corp\n123 Main St\nToronto, ON M5J 2L6");
    assert.equal(parsed.company, "Acme Corp");
    assert.equal(parsed.street, "123 Main St");
    assert.equal(parsed.city, "Toronto");
    assert.equal(parsed.province, "ON");
    assert.equal(parsed.postalCode, "M5J 2L6");
  });

  /**
   * Multi-line street, suite, and locality parse the same way as the comma form.
   */
  it("parses a multi-line Canadian address", function () {
    var parsed = addressParse.parseAddress("123 Main St\nSuite 400\nToronto, ON M5J 2L6");
    assert.equal(parsed.street, "123 Main St");
    assert.equal(parsed.unit, "Suite 400");
    assert.equal(parsed.city, "Toronto");
    assert.equal(parsed.postalCode, "M5J 2L6");
  });

  /**
   * A Canada line sets country CA.
   */
  it("sets country from a Canada line", function () {
    var parsed = addressParse.parseAddress("123 Main St, Toronto, ON M5J 2L6\nCanada");
    assert.equal(parsed.country, "CA");
  });

  /**
   * USA and United States both set country US.
   */
  it("sets country from USA and United States lines", function () {
    assert.equal(addressParse.parseAddress("456 Elm Ave, Austin, TX 78701\nUSA").country, "US");
    assert.equal(addressParse.parseAddress("456 Elm Ave, Austin, TX 78701\nUnited States").country, "US");
  });

  /**
   * Absent country leaves country blank so the form keeps its current selection.
   */
  it("leaves country blank when no country line is present", function () {
    var parsed = addressParse.parseAddress("123 Main St, Toronto, ON M5J 2L6");
    assert.equal(parsed.country, "");
    var applied = addressParse.applyParsedFields({ country: "CA" }, parsed, { paste: true });
    assert.equal(applied.country, "CA");
  });

  /**
   * International best-effort fills postal code, city, and country, and does not force province.
   */
  it("parses an international address without forcing province", function () {
    var parsed = addressParse.parseAddress("10 Downing Street\nLondon SW1A 2AA\nUnited Kingdom");
    assert.equal(parsed.street, "10 Downing Street");
    assert.equal(parsed.city, "London");
    assert.equal(parsed.postalCode, "SW1A 2AA");
    assert.equal(parsed.country, "GB");
    assert.equal(parsed.province, "");
  });

  /**
   * Empty input fills nothing and is not flagged.
   */
  it("returns empty fields for empty input", function () {
    var parsed = addressParse.parseAddress("");
    assert.equal(parsed.street, "");
    assert.equal(parsed.city, "");
    assert.equal(parsed.remainder, "");
    assert.equal(parsed.flagged, false);
  });

  /**
   * A lone personal name fills the existing name field.
   */
  it("parses a name-only paragraph", function () {
    var parsed = addressParse.parseAddress("Jane Doe");
    assert.equal(parsed.name, "Jane Doe");
    assert.equal(parsed.street, "");
    assert.equal(parsed.flagged, false);
  });

  /**
   * A lone postal code fills postalCode only.
   */
  it("parses a postal-code-only paragraph", function () {
    var parsed = addressParse.parseAddress("M5J 2L6");
    assert.equal(parsed.postalCode, "M5J 2L6");
    assert.equal(parsed.street, "");
    assert.equal(parsed.city, "");
    assert.equal(parsed.flagged, false);
  });

  /**
   * Garbage fills nothing and flags the remainder.
   */
  it("flags garbage input and fills nothing", function () {
    var parsed = addressParse.parseAddress("asdf qwer zxcv");
    assert.equal(parsed.street, "");
    assert.equal(parsed.city, "");
    assert.equal(parsed.name, "");
    assert.equal(parsed.postalCode, "");
    assert.equal(parsed.remainder, "asdf qwer zxcv");
    assert.equal(parsed.flagged, true);
  });

  /**
   * Re-paste overwrites a field that was edited after the previous parse.
   */
  it("overwrites fields on re-paste", function () {
    var first = addressParse.parseAddress("123 Main St, Suite 400, Toronto, ON M5J 2L6");
    var current = addressParse.applyParsedFields({
      name: "", company: "", street: "", unit: "", city: "", province: "", postalCode: "", country: "CA",
    }, first, { paste: true });
    current.city = "Ottawa";
    var second = addressParse.parseAddress("456 Elm Ave, Austin, TX 78701");
    var pasted = addressParse.applyParsedFields(current, second, { paste: true, handEdited: { city: true } });
    assert.equal(pasted.city, "Austin");
    assert.equal(pasted.province, "TX");
    assert.equal(pasted.street, "456 Elm Ave");
  });

  /**
   * A blur parse leaves a field the user edited by hand after the previous parse.
   */
  it("preserves a hand-edited field on blur parse", function () {
    var parsed = addressParse.parseAddress("123 Main St, Suite 400, Toronto, ON M5J 2L6");
    var current = addressParse.applyParsedFields({
      name: "", company: "", street: "", unit: "", city: "", province: "", postalCode: "", country: "CA",
    }, parsed, { paste: true });
    current.city = "Ottawa";
    var blurred = addressParse.applyParsedFields(current, parsed, { paste: false, handEdited: { city: true } });
    assert.equal(blurred.city, "Ottawa");
    assert.equal(blurred.street, "123 Main St");
    assert.equal(blurred.postalCode, "M5J 2L6");
  });
});
