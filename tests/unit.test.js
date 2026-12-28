const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const twofa = require("../pb_hooks/lib/twofa.js");
const customs = require("../pb_hooks/lib/customs.js");
const keys = require("../pb_hooks/lib/keys.js");
const mapper = require("../pb_hooks/lib/freightcom-map.js");
const logline = require("../pb_hooks/lib/logline.js");
const store = require("../pb_hooks/lib/store.js");

/**
 * Dummy 2FA accepts any six digits and rejects other strings.
 */
describe("dummy 2FA", function () {
  it("accepts six digits", function () {
    assert.equal(twofa.verifyTwoFactor("123456"), true);
  });
  it("rejects short or non-digit codes", function () {
    assert.equal(twofa.verifyTwoFactor("12345"), false);
    assert.equal(twofa.verifyTwoFactor("abcdef"), false);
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
  it("falls back to a disclosed placeholder email for international quotes", function () {
    var body = mapper.rateRequest({
      from: { street: "1 Main", city: "Montreal", province: "QC", postalCode: "H2Y2M4", country: "CA", name: "Shipper" },
      to: { street: "2 Main", city: "Buffalo", province: "NY", postalCode: "14201", country: "US", name: "Recv" },
      boxes: [{ weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, quantity: 1 }],
      service: "parcel",
      customs: { products: [{ description: "Shirt", hsCode: "6109.10", quantity: 1, unitValue: "8.50 USD", origin: "CA" }] },
    });
    assert.deepEqual(body.details.origin.email_addresses, ["shipping@quip.local"]);
  });
});

/**
 * Log lines follow the spec format and omit secrets.
 */
describe("log lines", function () {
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
  it("rejects a non-numeric measurement", function () {
    assert.equal(store.parseDefaultBox({ weightKg: "4.5\"", lengthCm: 40, widthCm: 30, heightCm: 25 }), null);
  });
});
