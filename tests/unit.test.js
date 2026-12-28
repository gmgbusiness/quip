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
