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
  /**
   * Six digits pass the dummy check.
   */
  it("accepts six digits", function () {
    assert.equal(twofa.verifyTwoFactor("123456"), true);
  });
  /**
   * Short or non-digit codes fail the dummy check.
   */
  it("rejects short or non-digit codes", function () {
    assert.equal(twofa.verifyTwoFactor("12345"), false);
    assert.equal(twofa.verifyTwoFactor("abcdef"), false);
  });
});

/**
 * Customs appears only when destination country is outside Canada.
 */
describe("customs country check", function () {
  /**
   * Canada does not open the customs form.
   */
  it("skips Canada", function () {
    assert.equal(customs.needsCustoms("CA"), false);
    assert.equal(customs.needsCustoms("ca"), false);
  });
  /**
   * A US destination requires customs.
   */
  it("requires customs for the United States", function () {
    assert.equal(customs.needsCustoms("US"), true);
  });
});

/**
 * Settings masks keys and never returns the full secret.
 */
describe("key masking", function () {
  /**
   * An empty key is shown as not set.
   */
  it("shows Not set for an empty key", function () {
    assert.deepEqual(keys.maskKey(""), { set: false, display: "Not set" });
  });
  /**
   * Only the last four characters of a stored key are shown.
   */
  it("shows only the last four characters", function () {
    assert.deepEqual(keys.maskKey("secret-a1b2"), { set: true, display: "Set ....a1b2" });
  });
});

/**
 * Freightcom mapping uses kg/cm, packaging chips, and cheapest-first rates.
 */
describe("Freightcom mapping", function () {
  /**
   * Pallet packages use the same kg/cm measurements as parcel.
   */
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
   * International quotes keep the collected emails and do not invent a placeholder.
   */
  it("keeps collected emails on an international quote", function () {
    var body = mapper.rateRequest({
      from: { street: "1 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Shipper", email: "shipper@example.com" },
      to: { street: "2 Main", city: "Buffalo", province: "NY", postalCode: "14201", country: "US", name: "Recv", email: "recv@example.com" },
      boxes: [{ weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, quantity: 1 }],
      service: "parcel",
      customs: { products: [{ description: "Shirt", hsCode: "6109.10", quantity: 1, unitValue: "8.50 USD", origin: "CA" }] },
    });
    assert.deepEqual(body.details.origin.email_addresses, ["shipper@example.com"]);
    assert.deepEqual(body.details.destination.email_addresses, ["recv@example.com"]);
    assert.equal(JSON.stringify(body).indexOf("shipping@quip.local"), -1);
  });
  /**
   * International quotes without both emails are rejected.
   */
  it("blocks an international quote when either email is missing", function () {
    assert.match(mapper.internationalEmailError({
      from: { email: "shipper@example.com" },
      to: { country: "US" },
    }), /email/);
    assert.equal(mapper.internationalEmailError({
      from: { email: "shipper@example.com" },
      to: { country: "CA", email: "" },
    }), "");
  });
  /**
   * Destination recipient name is the contact, not the city.
   */
  it("maps the destination recipient name instead of the city", function () {
    var dest = mapper.party({
      name: "Alex Recipient",
      company: "Recv Co",
      city: "Buffalo",
      street: "2 Main",
      province: "NY",
      postalCode: "14201",
      country: "US",
      phone: "555-0100",
      email: "recv@example.com",
    });
    assert.equal(dest.contact_name, "Alex Recipient");
    assert.equal(dest.name, "Recv Co");
    assert.notEqual(dest.name, "Buffalo");
  });
  /**
   * Quantity expands the logged box count and total weight.
   */
  it("counts quantity-expanded boxes and total weight", function () {
    var totals = mapper.packageTotals([
      { weightKg: 2, quantity: 3 },
      { weightKg: 4.5, quantity: 1 },
    ]);
    assert.equal(totals.boxes, 4);
    assert.equal(totals.weightKg, 10.5);
  });
  /**
   * Pickup window uses Freightcom pickup_details, not destination ready hours as the pickup source.
   * The Customer API has no ready_at on origin.
   */
  it("puts the pickup window on pickup_details", function () {
    var body = mapper.shipmentRequest({
      from: { street: "1 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Shipper" },
      to: { street: "2 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Recv" },
      boxes: [{ weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, quantity: 1 }],
      service: "parcel",
    }, {
      paymentMethodId: "pay",
      pickup: "pickup",
      readyTime: "14h",
      closingTime: "17h",
      attemptId: "attempt-1",
    }, { serviceId: "purolator.ground" });
    assert.deepEqual(body.pickup_details.ready_at, { hour: 14, minute: 0 });
    assert.deepEqual(body.pickup_details.ready_until, { hour: 17, minute: 0 });
    assert.equal(body.details.origin.ready_at, undefined);
    assert.deepEqual(body.details.destination.ready_at, { hour: 9, minute: 0 });
  });
  /**
   * expected_ship_date is today's America/Toronto calendar date.
   */
  it("uses the America/Toronto ship date", function () {
    var body = mapper.rateRequest({
      from: { street: "1 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Shipper" },
      to: { street: "2 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Recv" },
      boxes: [{ weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, quantity: 1 }],
      service: "parcel",
    });
    assert.deepEqual(body.details.expected_ship_date, logline.torontoDate());
  });
  /**
   * The same booking attempt id produces the same unique_id on retry.
   */
  it("keeps unique_id stable for one booking attempt", function () {
    var quote = {
      from: { street: "1 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Shipper" },
      to: { street: "2 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Recv" },
      boxes: [{ weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, quantity: 1 }],
      service: "parcel",
    };
    var booking = { paymentMethodId: "pay", pickup: "drop", attemptId: "retry-attempt" };
    var rate = { serviceId: "purolator.ground" };
    var first = mapper.shipmentRequest(quote, booking, rate);
    var second = mapper.shipmentRequest(quote, booking, rate);
    assert.equal(first.unique_id, "quip-retry-attempt");
    assert.equal(first.unique_id, second.unique_id);
  });
});

/**
 * Log lines follow the spec format and omit secrets.
 */
describe("log lines", function () {
  /**
   * A QUOTE line includes the shipment fields and no API key.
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
   * Newlines in a field cannot forge a second log line.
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
  /**
   * Fixture quote and booked lines are marked fixture.
   */
  it("marks fixture quote and booked lines", function () {
    var quote = logline.quoteLine({
      from: "Warehouse",
      to: "H2Y2M4",
      country: "CA",
      boxes: 2,
      weightKg: 9,
      cheapest: "Purolator Ground",
      price: "18.42",
      currency: "CAD",
      env: "test",
      fixture: true,
    });
    var booked = logline.bookedLine({
      ref: "FC-FIXTURE-0042",
      carrier: "Purolator Ground",
      price: "18.42",
      currency: "CAD",
      tracking: "FIXTURETRACK001",
      env: "test",
      fixture: true,
    });
    assert.match(quote, /fixture=1/);
    assert.match(booked, /fixture=1/);
  });
});

/**
 * Quote log fields use the remembered quote, including expanded boxes.
 */
describe("quote log fields", function () {
  /**
   * Expanded box count and total weight are logged, and a second poll does not log again.
   */
  it("logs expanded box count and total weight once per request", function () {
    store.rememberQuote("rate-1", {
      from: { label: "Warehouse" },
      to: { postalCode: "H2Y 2M4", country: "CA" },
      boxes: [
        { weightKg: 2, quantity: 3 },
        { weightKg: 4.5, quantity: 1 },
      ],
    });
    var first = store.quoteLogFields("rate-1", { name: "Purolator Ground", price: "18.42", currency: "CAD" }, "test");
    var second = store.quoteLogFields("rate-1", { name: "Purolator Ground", price: "18.42", currency: "CAD" }, "test");
    assert.equal(first.boxes, 4);
    assert.equal(first.weightKg, 10.5);
    assert.equal(second, null);
  });
});

/**
 * Default box values are numbers only.
 */
describe("default box", function () {
  /**
   * Numeric measurements are accepted.
   */
  it("accepts numeric measurements", function () {
    assert.deepEqual(store.parseDefaultBox({ weightKg: 4.5, lengthCm: 40, widthCm: 30, heightCm: 25 }), {
      weightKg: 4.5,
      lengthCm: 40,
      widthCm: 30,
      heightCm: 25,
    });
  });
  /**
   * A non-numeric measurement is rejected.
   */
  it("rejects a non-numeric measurement", function () {
    assert.equal(store.parseDefaultBox({ weightKg: "4.5\"", lengthCm: 40, widthCm: 30, heightCm: 25 }), null);
  });
});

/**
 * Label PDF selection prefers a size that denotes 4x6.
 */
describe("label size", function () {
  /**
   * An explicit 4x6 PDF is chosen over A6, and ZPL is ignored.
   */
  it("prefers an explicit 4x6 PDF over A6", function () {
    var urls = freightcom.pdfLabelUrls({
      labels: [
        { format: "zpl", size: "4x6", url: "https://example.test/zpl" },
        { format: "pdf", size: "a6", url: "https://example.test/a6.pdf" },
        { format: "pdf", size: "4x6", url: "https://example.test/4x6.pdf" },
        { format: "pdf", size: "letter", url: "https://example.test/letter.pdf" },
      ],
    });
    assert.deepEqual(urls, ["https://example.test/4x6.pdf"]);
  });
});

/**
 * Places treats a non-OK Google status as a failed lookup.
 */
describe("places status", function () {
  /**
   * REQUEST_DENIED is a degrade; ZERO_RESULTS is an empty successful search.
   */
  it("treats a non-OK Google status as failed", function () {
    assert.equal(places.googleFailed("REQUEST_DENIED"), true);
    assert.equal(places.googleFailed("OVER_QUERY_LIMIT"), true);
    assert.equal(places.googleFailed("ZERO_RESULTS"), false);
    assert.equal(places.googleFailed("OK"), false);
  });
});
