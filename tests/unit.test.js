const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const twofa = require("../pb_hooks/lib/twofa.js");
const customs = require("../pb_hooks/lib/customs.js");
const keys = require("../pb_hooks/lib/keys.js");
const mapper = require("../pb_hooks/lib/freightcom-map.js");
const logline = require("../pb_hooks/lib/logline.js");
const store = require("../pb_hooks/lib/store.js");
const freightcom = require("../pb_hooks/lib/freightcom.js");
const fixtures = require("../pb_hooks/lib/fixtures.js");
const places = require("../pb_hooks/lib/places.js");
const apilog = require("../pb_hooks/lib/apilog.js");
const addressParse = require("../pb_public/js/address-parse.js");
const formValidate = require("../pb_public/js/form-validate.js");
const bookedPanel = require("../pb_public/js/booked-panel.js");
const boxes = require("../pb_public/js/boxes.js");
const theme = require("../pb_public/js/theme.js");
const loggate = require("../pb_hooks/lib/loggate.js");
const visitors = require("../pb_hooks/lib/visitors.js");
const fs = require("node:fs");
const path = require("node:path");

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
 * Fresh boxes start at zero. Default-box parse helpers are gone.
 */
describe("fresh box defaults", function () {
  /**
   * A new box is 0/0/0/0 with Quantity 1.
   */
  it("starts measurements at zero and quantity at one", function () {
    assert.deepEqual(boxes.emptyBox(), {
      weightKg: 0,
      lengthCm: 0,
      widthCm: 0,
      heightCm: 0,
      quantity: 1,
    });
  });
  /**
   * Zero and blank measurements fail the Get rates field check.
   */
  it("rejects zero measurements and quantity below one", function () {
    assert.equal(boxes.measurementError(0), "Enter a measurement greater than zero.");
    assert.equal(boxes.measurementError(""), "Enter a measurement greater than zero.");
    assert.equal(boxes.measurementError(4.5), "");
    assert.equal(boxes.quantityError(0), "Enter a quantity of at least 1.");
    assert.equal(boxes.quantityError(1), "");
  });
  /**
   * Store no longer exports default-box parsers or fallbacks.
   */
  it("removes default-box helpers from the store", function () {
    assert.equal(store.parseDefaultBox, undefined);
    assert.equal(store.safeDefaultBox, undefined);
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

  /**
   * Example 1: one line, no commas, company prefix identified by the museum keyword, accented city, trailing Canada.
   */
  it("parses Example 1 as company, street, Montréal, QC, postal, and Canada", function () {
    var input = "montreal museum of arts 1380 Sherbrooke St W Montréal QC H3G 1J5 Canada";
    var parsed = addressParse.parseAddress(input);
    assert.equal(parsed.name, "");
    assert.equal(parsed.company, "montreal museum of arts");
    assert.equal(parsed.street, "1380 Sherbrooke St W");
    assert.equal(parsed.unit, "");
    assert.equal(parsed.city, "Montréal");
    assert.equal(parsed.province, "QC");
    assert.equal(parsed.postalCode, "H3G 1J5");
    assert.equal(parsed.country, "CA");
    assert.equal(parsed.remainder, "");
    assert.equal(parsed.flagged, false);
  });

  /**
   * Example 2 shape: US street, city, state, ZIP, and country land in their fields.
   * Comma and multi-line forms are the ones the existing parser already accepted.
   */
  it("parses the Example 2 US shape from comma and multi-line forms", function () {
    var comma = addressParse.parseAddress("680 Folsom St, San Francisco, CA 94107, United States");
    var lines = addressParse.parseAddress("680 Folsom St\nSan Francisco, CA 94107\nUnited States");
    var usa = addressParse.parseAddress("680 Folsom St, San Francisco, CA 94107\nUSA");
    [comma, lines, usa].forEach(function (parsed) {
      assert.equal(parsed.street, "680 Folsom St");
      assert.equal(parsed.city, "San Francisco");
      assert.equal(parsed.province, "CA");
      assert.equal(parsed.postalCode, "94107");
      assert.equal(parsed.country, "US");
      assert.equal(parsed.name, "");
      assert.equal(parsed.company, "");
      assert.equal(parsed.flagged, false);
    });
  });

  /**
   * Example 3: name, company, phone, and email land in their fields in either name/company order.
   */
  it("parses Example 3 contact lines with either name/company order", function () {
    var johnnyFirst = addressParse.parseAddress("Johnny\nSuper Megacorp\n680 Folsom St\nSan Francisco, CA 94107\nUnited States\nJohnny@supermegacorp.com\n4183656940");
    var companyFirst = addressParse.parseAddress("Super Megacorp\nJohnny\n680 Folsom St\nSan Francisco, CA 94107\nUnited States\nJohnny@supermegacorp.com\n4183656940");
    [johnnyFirst, companyFirst].forEach(function (parsed) {
      assert.equal(parsed.name, "Johnny");
      assert.equal(parsed.company, "Super Megacorp");
      assert.equal(parsed.phone, "4183656940");
      assert.equal(parsed.email, "Johnny@supermegacorp.com");
      assert.equal(parsed.street, "680 Folsom St");
      assert.equal(parsed.city, "San Francisco");
      assert.equal(parsed.province, "CA");
      assert.equal(parsed.postalCode, "94107");
      assert.equal(parsed.country, "US");
      assert.equal(parsed.remainder, "");
      assert.equal(parsed.flagged, false);
    });
  });

  /**
   * Contact lines before the address block still fill email and phone.
   */
  it("parses Example 3 when contact lines sit before the address block", function () {
    var parsed = addressParse.parseAddress("Johnny\nJohnny@supermegacorp.com\n4183656940\nSuper Megacorp\n680 Folsom St\nSan Francisco, CA 94107\nUnited States");
    assert.equal(parsed.name, "Johnny");
    assert.equal(parsed.company, "Super Megacorp");
    assert.equal(parsed.phone, "4183656940");
    assert.equal(parsed.email, "Johnny@supermegacorp.com");
    assert.equal(parsed.street, "680 Folsom St");
    assert.equal(parsed.flagged, false);
  });

  /**
   * Separated phone forms keep the typed punctuation. Email casing is preserved.
   */
  it("keeps typed phone punctuation and email casing", function () {
    var parsed = addressParse.parseAddress("Johnny\nSuper Megacorp\n680 Folsom St\nSan Francisco, CA 94107\nUnited States\nJohnny@supermegacorp.com\n418-365-6940");
    assert.equal(parsed.phone, "418-365-6940");
    assert.equal(parsed.email, "Johnny@supermegacorp.com");
  });

  /**
   * A one-line US address with a trailing country is a silent-collapse regression, not a canonical Example 2 paste.
   */
  it("parses a one-line US address instead of dumping it into street", function () {
    var parsed = addressParse.parseAddress("680 Folsom St San Francisco CA 94107 United States");
    assert.equal(parsed.street, "680 Folsom St");
    assert.equal(parsed.city, "San Francisco");
    assert.equal(parsed.province, "CA");
    assert.equal(parsed.postalCode, "94107");
    assert.equal(parsed.country, "US");
    assert.equal(parsed.unit, "");
    assert.equal(parsed.flagged, false);
  });

  /**
   * A long street-like dump that still holds a postal code must not report clean success.
   */
  it("flags a long unparsed dump instead of a silent street success", function () {
    var input = "unparsed prefix words 1380 Sherbrooke St W leftover locality H3G 1J5 still attached here";
    var parsed = addressParse.parseAddress(input);
    var collapsed = parsed.street === input && !parsed.city && !parsed.postalCode && !parsed.country && !parsed.flagged;
    assert.equal(collapsed, false);
    if (!parsed.city && !parsed.postalCode && !parsed.country) {
      assert.equal(parsed.flagged, true);
      assert.notEqual(parsed.street, input);
    }
  });

  /**
   * After a clean or partial parse, the paste field keeps the full text and only toggles error state.
   */
  it("retains paste-field text after successful and partial parses", function () {
    var clean = addressParse.parseAddress("montreal museum of arts 1380 Sherbrooke St W Montréal QC H3G 1J5 Canada");
    var partial = addressParse.parseAddress("123 Main St, Toronto, ON M5J 2L6\nleftover fragment");
    var cleanState = addressParse.paragraphFieldAfterParse(clean);
    var partialState = addressParse.paragraphFieldAfterParse(partial);
    assert.equal(clean.flagged, false);
    assert.equal(cleanState.retainValue, true);
    assert.equal(cleanState.error, false);
    assert.equal(partial.flagged, true);
    assert.equal(partialState.retainValue, true);
    assert.equal(partialState.error, true);
    assert.match(partialState.errorText, /could not be parsed/);
  });

  /**
   * The paragraph field helper in app.js no longer clears the paste value or replaces it with remainder.
   */
  it("does not clear or remainder-replace the paste field in app.js", function () {
    var js = fs.readFileSync(path.join(__dirname, "../pb_public/js/app.js"), "utf8");
    var start = js.indexOf("function flagParagraphField");
    var end = js.indexOf("function runParagraphParse");
    var body = js.slice(start, end);
    assert.ok(start !== -1 && end > start);
    assert.doesNotMatch(body, /field\.value\s*=/);
    assert.match(body, /paragraphFieldAfterParse/);
    assert.match(js, /"to-phone": "phone"/);
    assert.match(js, /phone: "phone"/);
  });

  /**
   * A blur parse leaves a hand-edited phone or email. A fresh paste overwrites them.
   */
  it("protects hand-edited phone and email on blur and overwrites them on paste", function () {
    var parsed = addressParse.parseAddress("Johnny\nSuper Megacorp\n680 Folsom St\nSan Francisco, CA 94107\nUnited States\nJohnny@supermegacorp.com\n4183656940");
    var current = addressParse.applyParsedFields({
      name: "", company: "", phone: "", email: "", street: "", unit: "", city: "", province: "", postalCode: "", country: "US",
    }, parsed, { paste: true });
    current.phone = "000";
    current.email = "kept@example.com";
    var blurred = addressParse.applyParsedFields(current, parsed, { paste: false, handEdited: { phone: true, email: true } });
    var pasted = addressParse.applyParsedFields(current, parsed, { paste: true, handEdited: { phone: true, email: true } });
    assert.equal(blurred.phone, "000");
    assert.equal(blurred.email, "kept@example.com");
    assert.equal(pasted.phone, "4183656940");
    assert.equal(pasted.email, "Johnny@supermegacorp.com");
  });

  /**
   * Asserts the issue 34 failing example fields, including as-typed .comm email.
   */
  function assertIssue34Example(parsed) {
    assert.equal(parsed.name, "Johnny Appleseed");
    assert.equal(parsed.company, "T&T Supermarkets");
    assert.equal(parsed.email, "johnny@ttsupermarkets.comm");
    assert.equal(parsed.phone, "4184759384");
    assert.equal(parsed.street, "26 Edward St");
    assert.equal(parsed.unit, "");
    assert.equal(parsed.city, "Toronto");
    assert.equal(parsed.province, "ON");
    assert.equal(parsed.postalCode, "M5G 1C9");
    assert.equal(parsed.country, "CA");
    assert.equal(parsed.remainder, "");
    assert.equal(parsed.flagged, false);
  }

  /**
   * Issue 34 failing one-line paste: embedded email and phone, name then company keyword phrase.
   */
  it("parses the issue 34 one-line paste with embedded email and phone", function () {
    var input = "Johnny Appleseed T&T Supermarkets johnny@ttsupermarkets.comm 4184759384 26 Edward St Toronto ON M5G 1C9 Canada";
    assertIssue34Example(addressParse.parseAddress(input));
  });

  /**
   * Museum regression: company is claimed by the museum keyword, and the issue 31 split stays unchanged.
   */
  it("keeps the museum example company split after keyword identification", function () {
    var parsed = addressParse.parseAddress("montreal museum of arts 1380 Sherbrooke St W Montréal QC H3G 1J5 Canada");
    assert.equal(parsed.name, "");
    assert.equal(parsed.company, "montreal museum of arts");
    assert.equal(parsed.street, "1380 Sherbrooke St W");
    assert.equal(parsed.city, "Montréal");
    assert.equal(parsed.province, "QC");
    assert.equal(parsed.postalCode, "H3G 1J5");
    assert.equal(parsed.country, "CA");
    assert.equal(parsed.remainder, "");
    assert.equal(parsed.flagged, false);
  });

  /**
   * Embedded email and phone at the start of a one-line paste still fill contact fields.
   */
  it("extracts email and phone at the start of a one-line paste", function () {
    assertIssue34Example(addressParse.parseAddress(
      "johnny@ttsupermarkets.comm 4184759384 Johnny Appleseed T&T Supermarkets 26 Edward St Toronto ON M5G 1C9 Canada"
    ));
  });

  /**
   * Embedded email and phone after the address block still fill contact fields.
   */
  it("extracts email and phone at the end of a one-line paste", function () {
    assertIssue34Example(addressParse.parseAddress(
      "Johnny Appleseed T&T Supermarkets 26 Edward St Toronto ON M5G 1C9 Canada johnny@ttsupermarkets.comm 4184759384"
    ));
  });

  /**
   * Comma-separated issue 34 paste keeps the same field split.
   */
  it("parses the issue 34 paste from a comma-separated form", function () {
    assertIssue34Example(addressParse.parseAddress(
      "Johnny Appleseed, T&T Supermarkets, johnny@ttsupermarkets.comm, 4184759384, 26 Edward St, Toronto, ON M5G 1C9, Canada"
    ));
  });

  /**
   * Multi-line issue 34 paste splits the combined name and company line.
   */
  it("parses the issue 34 paste from a multi-line form", function () {
    assertIssue34Example(addressParse.parseAddress(
      "Johnny Appleseed T&T Supermarkets\njohnny@ttsupermarkets.comm\n4184759384\n26 Edward St\nToronto ON M5G 1C9\nCanada"
    ));
  });

  /**
   * Civic numbers, Canadian postal codes, and US ZIPs are not claimed as phone numbers.
   */
  it("does not eat civic numbers, postal codes, or ZIPs as phone", function () {
    var canada = addressParse.parseAddress("26 Edward St Toronto ON M5G 1C9 Canada");
    var us = addressParse.parseAddress("680 Folsom St San Francisco CA 94107 United States");
    var zip4 = addressParse.parseAddress("456 Elm Ave, Austin, TX 78701-1234");
    assert.equal(canada.phone, "");
    assert.equal(canada.street, "26 Edward St");
    assert.equal(canada.postalCode, "M5G 1C9");
    assert.equal(us.phone, "");
    assert.equal(us.street, "680 Folsom St");
    assert.equal(us.postalCode, "94107");
    assert.equal(zip4.phone, "");
    assert.equal(zip4.postalCode, "78701-1234");
  });

  /**
   * As-typed domains, including .comm and mixed-case hosts, stay exactly as pasted.
   */
  it("preserves as-typed email domains and mixed casing", function () {
    var comm = addressParse.parseAddress("Johnny Appleseed\nJohnny@TTsupermarkets.COMM\n26 Edward St\nToronto ON M5G 1C9\nCanada");
    var other = addressParse.parseAddress("Desk@Example.Local 26 Edward St Toronto ON M5G 1C9 Canada");
    assert.equal(comm.email, "Johnny@TTsupermarkets.COMM");
    assert.equal(other.email, "Desk@Example.Local");
  });

  /**
   * Separated phone forms embedded in one line keep the typed punctuation.
   */
  it("keeps typed punctuation on an embedded separated phone", function () {
    var parsed = addressParse.parseAddress(
      "Johnny Appleseed T&T Supermarkets johnny@ttsupermarkets.comm 418-475-9384 26 Edward St Toronto ON M5G 1C9 Canada"
    );
    assert.equal(parsed.phone, "418-475-9384");
    assert.equal(parsed.email, "johnny@ttsupermarkets.comm");
    assert.equal(parsed.street, "26 Edward St");
    assert.equal(parsed.postalCode, "M5G 1C9");
  });

  /**
   * An ambiguous prefix with no company identification lands in Recipient name. Company stays empty.
   */
  it("files an ambiguous prefix into Recipient name and leaves Company empty", function () {
    var parsed = addressParse.parseAddress("Night Desk 26 Edward St Toronto ON M5G 1C9 Canada");
    assert.equal(parsed.name, "Night Desk");
    assert.equal(parsed.company, "");
    assert.equal(parsed.street, "26 Edward St");
    assert.equal(parsed.city, "Toronto");
    assert.equal(parsed.flagged, false);
  });

  /**
   * A prefix that still holds @ after extraction is remainder, not a clean name or company filing.
   */
  it("flags a prefix that still contains @ instead of filing it clean", function () {
    var parsed = addressParse.parseAddress("Johnny leftover@bad 26 Edward St Toronto ON M5G 1C9 Canada");
    assert.equal(parsed.name, "");
    assert.equal(parsed.company, "");
    assert.equal(parsed.street, "26 Edward St");
    assert.equal(parsed.remainder, "Johnny leftover@bad");
    assert.equal(parsed.flagged, true);
    assert.equal(addressParse.paragraphFieldAfterParse(parsed).error, true);
  });

  /**
   * A prefix that still holds a long digit run after extraction is remainder, not a clean filing.
   */
  it("flags a prefix that still contains a long digit run", function () {
    var parsed = addressParse.parseAddress("Dock 1234567 26 Edward St Toronto ON M5G 1C9 Canada");
    assert.equal(parsed.name, "");
    assert.equal(parsed.company, "");
    assert.equal(parsed.street, "26 Edward St");
    assert.match(parsed.remainder, /1234567/);
    assert.equal(parsed.flagged, true);
  });
});

/**
 * Sample domestic quote used by fixture and live-call unit tests.
 */
function sampleQuote(overrides) {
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
  return Object.assign(quote, overrides || {});
}

/**
 * Installs a $http.send stub that fails the test if a live Freightcom call is attempted.
 */
function forbidNetwork() {
  global.$http = {
    send: function () {
      throw new Error("live Freightcom network call");
    },
  };
}

/**
 * Records live $http.send calls and returns a successful Freightcom-shaped body.
 */
function recordNetwork(calls) {
  global.$http = {
    send: function (req) {
      calls.push(req);
      return {
        statusCode: 200,
        json: { request_id: "live-rate-1", id: "live-ship-1", payment_methods: [] },
        body: "{}",
      };
    },
  };
}

/**
 * faketoken matching is exact after trim, and case-sensitive.
 */
describe("isFakeToken", function () {
  /**
   * The exact stored value faketoken turns fixture mode on.
   */
  it("accepts the exact faketoken value", function () {
    assert.equal(fixtures.isFakeToken("faketoken"), true);
  });
  /**
   * Surrounding whitespace is trimmed before the exact match.
   */
  it("trims surrounding whitespace", function () {
    assert.equal(fixtures.isFakeToken("  faketoken  "), true);
    assert.equal(fixtures.isFakeToken("\tfaketoken\n"), true);
  });
  /**
   * Different case is rejected because the match is case-sensitive.
   */
  it("rejects a different case", function () {
    assert.equal(fixtures.isFakeToken("FakeToken"), false);
    assert.equal(fixtures.isFakeToken("FAKETOKEN"), false);
  });
  /**
   * Empty and other keys are not the fake testing token.
   */
  it("rejects empty and other keys", function () {
    assert.equal(fixtures.isFakeToken(""), false);
    assert.equal(fixtures.isFakeToken(null), false);
    assert.equal(fixtures.isFakeToken("real-key"), false);
    assert.equal(fixtures.isFakeToken("faketoken-extra"), false);
  });
});

/**
 * Fixture rates are five distinct Freightcom-shaped services.
 */
describe("fixture rate payload", function () {
  /**
   * Completes a fixture rate poll and returns the done payload.
   */
  function completedFixtureRates() {
    var started = fixtures.startRate(sampleQuote());
    fixtures.pollRate(started.request_id);
    return fixtures.pollRate(started.request_id);
  }

  /**
   * The fixture quote returns five rates.
   */
  it("returns five rates", function () {
    var payload = completedFixtureRates();
    assert.equal(payload.rates.length, 5);
  });
  /**
   * Each fixture rate has a distinct service_id.
   */
  it("uses distinct service ids", function () {
    var ids = completedFixtureRates().rates.map(function (rate) {
      return rate.service_id;
    });
    assert.equal(new Set(ids).size, 5);
  });
  /**
   * Each rate carries the Freightcom shape fields Quip already maps.
   */
  it("includes Freightcom shape fields", function () {
    completedFixtureRates().rates.forEach(function (rate) {
      assert.equal(typeof rate.service_id, "string");
      assert.equal(typeof rate.service_name, "string");
      assert.equal(typeof rate.carrier_name, "string");
      assert.equal(typeof rate.transit_time_days, "number");
      assert.ok(rate.total);
      assert.equal(typeof rate.total.value, "string");
      assert.equal(rate.total.currency, "CAD");
    });
  });
  /**
   * Totals stay integer cent strings, not dollar amounts.
   */
  it("keeps totals as cent strings", function () {
    completedFixtureRates().rates.forEach(function (rate) {
      assert.match(rate.total.value, /^[0-9]+$/);
    });
  });
  /**
   * Transit days, names, carriers, and totals are all distinct across the five rates.
   */
  it("keeps transit days and the other rate fields distinct", function () {
    var rates = completedFixtureRates().rates;
    function unique(field) {
      return new Set(rates.map(function (rate) {
        return field(rate);
      })).size;
    }
    assert.equal(unique(function (rate) { return rate.service_name; }), 5);
    assert.equal(unique(function (rate) { return rate.carrier_name; }), 5);
    assert.equal(unique(function (rate) { return rate.transit_time_days; }), 5);
    assert.equal(unique(function (rate) { return rate.total.value; }), 5);
  });
});

/**
 * Fake mode uses fixtures for every Freightcom operation and never calls the network.
 */
describe("fake mode Freightcom branches", function () {
  /**
   * Each case starts from a clean diagnostic log and a network stub that must not run.
   */
  function beforeFake() {
    apilog.resetForTests();
    forbidNetwork();
    delete process.env.QUIP_FREIGHTCOM_FIXTURES;
    freightcom.setLoginTemporarilyDisabledForTests(true);
  }

  /**
   * faketoken rate start and poll stay on fixtures in the production environment too.
   */
  it("starts and polls fixture rates with faketoken and no network call", function () {
    beforeFake();
    var started = freightcom.startRate("production", "faketoken", sampleQuote());
    assert.equal(started.fixture, true);
    var first = freightcom.pollRate("production", " faketoken ", started.request_id);
    assert.equal(first.status.done, false);
    var done = freightcom.pollRate("test", "faketoken", started.request_id);
    assert.equal(done.status.done, true);
    assert.equal(done.rates.length, 5);
    assert.equal(done.fixture, true);
    var entries = apilog.readEntries();
    assert.ok(entries.length >= 2);
    entries.forEach(function (entry) {
      assert.equal(entry.env, "fixture");
    });
  });

  /**
   * Payment methods, shipment start, and shipment poll stay on fixtures with faketoken.
   */
  it("books with fixture payment methods, shipment start, and poll", function () {
    beforeFake();
    var methods = freightcom.paymentMethods("test", "faketoken");
    assert.equal(methods[0].id, "fixture-card");
    var quote = sampleQuote({
      boxes: [
        { weightKg: 4.5, lengthCm: 40, widthCm: 30, heightCm: 25, quantity: 1 },
        { weightKg: 2, lengthCm: 20, widthCm: 20, heightCm: 20, quantity: 1 },
      ],
    });
    var started = freightcom.startShipment("production", "faketoken", quote, {
      paymentMethodId: "fixture-card",
      pickup: "drop",
      attemptId: "unit-book-1",
    }, { serviceId: "purolator.ground", name: "Purolator Ground", price: "18.42" });
    assert.equal(started.fixture, true);
    var pending = freightcom.pollShipment("production", "faketoken", started.id);
    assert.equal(pending.status, "pending");
    var booked = freightcom.pollShipment("test", "faketoken", started.id);
    assert.equal(booked.status, "booked");
    assert.equal(booked.documents.labels.length, 2);
  });

  /**
   * QUIP_FREIGHTCOM_FIXTURES=1 still produces five fixture rates when no key is stored.
   */
  it("uses fixtures when the environment flag is on and no key is stored", function () {
    beforeFake();
    process.env.QUIP_FREIGHTCOM_FIXTURES = "1";
    try {
      assert.equal(fixtures.fixturesEnabled(""), true);
      var started = freightcom.startRate("test", "", sampleQuote());
      freightcom.pollRate("test", "", started.request_id);
      var done = freightcom.pollRate("test", "", started.request_id);
      assert.equal(done.rates.length, 5);
    } finally {
      delete process.env.QUIP_FREIGHTCOM_FIXTURES;
    }
  });

  /**
   * When login is restored, a non-fake key takes the live path.
   */
  it("uses the live path for a non-fake key when login is restored", function () {
    beforeFake();
    freightcom.setLoginTemporarilyDisabledForTests(false);
    var calls = [];
    recordNetwork(calls);
    try {
      var started = freightcom.startRate("test", "real-live-key", sampleQuote());
      assert.equal(started.fixture, false);
      assert.equal(started.request_id, "live-rate-1");
      assert.equal(calls.length, 1);
      assert.equal(calls[0].headers.Authorization, "real-live-key");
      freightcom.pollRate("test", "real-live-key", "live-rate-1");
      freightcom.paymentMethods("test", "real-live-key");
      freightcom.startShipment("test", "real-live-key", sampleQuote(), {
        paymentMethodId: "pay",
        pickup: "drop",
        attemptId: "live-book-1",
      }, { serviceId: "svc", name: "Svc", price: "10.00" });
      freightcom.pollShipment("test", "real-live-key", "live-ship-1");
      assert.equal(calls.length, 5);
      calls.forEach(function (call) {
        assert.equal(call.headers.Authorization, "real-live-key");
        assert.equal(String(call.url).indexOf("faketoken"), -1);
      });
    } finally {
      freightcom.setLoginTemporarilyDisabledForTests(true);
    }
  });
});

/**
 * While login is commented out, a real Freightcom key cannot send.
 */
describe("live-call block while login is off", function () {
  /**
   * A non-fake key errors before $http.send while login is off.
   */
  it("errors before any send when a non-fake key is stored", function () {
    apilog.resetForTests();
    delete process.env.QUIP_FREIGHTCOM_FIXTURES;
    freightcom.setLoginTemporarilyDisabledForTests(true);
    var calls = [];
    recordNetwork(calls);
    assert.throws(function () {
      freightcom.requireFreightcomReady("real-live-key");
    }, /Live shipping calls are disabled until login returns/);
    assert.throws(function () {
      freightcom.startRate("test", "real-live-key", sampleQuote());
    }, /Live shipping calls are disabled until login returns/);
    assert.throws(function () {
      freightcom.pollRate("production", "real-live-key", "rate-1");
    }, /Live shipping calls are disabled until login returns/);
    assert.throws(function () {
      freightcom.paymentMethods("test", "real-live-key");
    }, /Live shipping calls are disabled until login returns/);
    assert.throws(function () {
      freightcom.startShipment("test", "real-live-key", sampleQuote(), { pickup: "drop" }, { serviceId: "svc" });
    }, /Live shipping calls are disabled until login returns/);
    assert.throws(function () {
      freightcom.pollShipment("test", "real-live-key", "ship-1");
    }, /Live shipping calls are disabled until login returns/);
    assert.equal(calls.length, 0);
  });
});

/**
 * Browser form helpers for postal errors and country search.
 */
describe("form validation helpers", function () {
  /**
   * An empty Canadian postal code asks for the H2Y 2M4 example.
   */
  it("asks for a Canadian postal code when empty", function () {
    assert.equal(formValidate.postalError("", "CA"), "Enter a postal code like H2Y 2M4.");
  });
  /**
   * A spaced Canadian postal code is accepted.
   */
  it("accepts a spaced Canadian postal code", function () {
    assert.equal(formValidate.postalError("H2Y 2M4", "CA"), "");
  });
  /**
   * Country search matches a name or a two-letter code.
   */
  it("filters countries by name or code", function () {
    var pairs = [["CA", "Canada"], ["US", "United States"], ["GB", "United Kingdom"]];
    assert.deepEqual(formValidate.filterCountries(pairs, "can"), [["CA", "Canada"]]);
    assert.deepEqual(formValidate.filterCountries(pairs, "us"), [["US", "United States"]]);
    assert.equal(formValidate.countryByQuery(pairs, "Canada")[0], "CA");
  });
});

/**
 * Booked-page helpers for pickup text, copies rule, and label-row names.
 */
describe("booked panel helpers", function () {
  /**
   * Pickup toolbar text uses an en dash between ready and closing times.
   */
  it("formats pickup hours with an en dash", function () {
    assert.equal(bookedPanel.pickupFieldValue({ pickup: "pickup", readyTime: "14h", closingTime: "17h" }), "14h–17h");
  });
  /**
   * Drop-off booking uses the Drop-off label instead of pickup hours.
   */
  it("labels a drop-off booking", function () {
    assert.equal(bookedPanel.pickupFieldValue({ pickup: "drop" }), "Drop-off");
  });
  /**
   * Header supporting text joins reference, carrier, and pickup without inventing fields.
   */
  it("builds the booked supporting line from payload fields", function () {
    assert.equal(
      bookedPanel.supportLine("FC-FIXTURE-0042", "Canpar Ground", { pickup: "pickup", readyTime: "14h", closingTime: "17h" }),
      "FC-FIXTURE-0042 · Canpar Ground · Pickup 14h–17h"
    );
  });
  /**
   * All boxes selected keeps the copies-per-label rule.
   */
  it("uses copies when every box is selected", function () {
    assert.equal(bookedPanel.allSelected([true, true, true]), true);
    assert.equal(bookedPanel.printCopyCount([true, true, true], "3"), 3);
    assert.equal(bookedPanel.copiesRuleText([true, true, true]), "Copies apply to each label.");
    assert.equal(bookedPanel.labelSummary([true, true, true]), "3 boxes · all selected");
  });
  /**
   * A subset prints one copy of each selected box and ignores the copies field.
   */
  it("prints one copy each when a subset is selected", function () {
    assert.equal(bookedPanel.allSelected([true, false, true]), false);
    assert.equal(bookedPanel.printCopyCount([true, false, true], "4"), 1);
    assert.deepEqual(bookedPanel.selectedIndexes([true, false, true]), [0, 2]);
    assert.equal(bookedPanel.copiesRuleText([true, false, true]), "A subset prints one copy of each selected box.");
    assert.equal(bookedPanel.labelSummary([true, false, true]), "3 boxes · 2 selected");
  });
  /**
   * An empty print selection is reported so Print can still block it.
   */
  it("reports an empty print selection", function () {
    assert.equal(bookedPanel.selectedCount([false, false]), 0);
    assert.equal(bookedPanel.copiesRuleText([false, false]), "Select at least one box to print.");
  });
  /**
   * Row names include box number plus print and preview state.
   */
  it("names a label row with print and preview state", function () {
    assert.equal(bookedPanel.labelStatus(true), "Previewing");
    assert.equal(bookedPanel.labelStatus(false), "Ready");
    assert.equal(
      bookedPanel.labelRowName(0, true, true),
      "Box 1, Label 1, Previewing, selected for print"
    );
    assert.equal(
      bookedPanel.labelRowName(1, false, false),
      "Box 2, Label 2, Ready, not selected for print"
    );
  });
});

/**
 * In-memory localStorage stand-in for light-only theme tests.
 */
function memoryStorage(initial) {
  var data = Object.assign({}, initial || {});
  return {
    /**
     * Reads one stored key.
     */
    getItem: function (key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    /**
     * Writes one stored key.
     */
    setItem: function (key, value) {
      data[key] = String(value);
    },
    /**
     * Removes one stored key.
     */
    removeItem: function (key) {
      delete data[key];
    },
  };
}

/**
 * Minimal document stand-in for forceLight and theme-color updates.
 */
function fakeThemeDocument() {
  var attrs = {};
  var meta = {
    content: "#F2F4F3",
    /**
     * Records the theme-color meta value.
     */
    setAttribute: function (name, value) {
      if (name === "content") {
        this.content = value;
      }
    },
  };
  return {
    documentElement: {
      style: { colorScheme: "" },
      /**
       * Records data-theme on the fake root.
       */
      setAttribute: function (name, value) {
        attrs[name] = value;
      },
      /**
       * Reads a recorded root attribute.
       */
      getAttribute: function (name) {
        return attrs[name];
      },
    },
    /**
     * Returns the fake theme-color meta tag.
     */
    querySelector: function (selector) {
      return selector === 'meta[name="theme-color"]' ? meta : null;
    },
    meta: meta,
  };
}

/**
 * Light-only theme helpers: stored preference is cleared and chrome stays light.
 */
describe("light-only theme helpers", function () {
  /**
   * A stored Dark value is removed and does not change the painted mode.
   */
  it("clears a stored Dark preference", function () {
    var storage = memoryStorage({ "quip-theme": "dark" });
    theme.clearStoredTheme(storage);
    assert.equal(storage.getItem("quip-theme"), null);
  });
  /**
   * forceLight writes data-theme, color-scheme, and the light theme-color.
   */
  it("forces light chrome regardless of a leftover preference", function () {
    var doc = fakeThemeDocument();
    assert.equal(theme.forceLight({ document: doc }), "light");
    assert.equal(doc.documentElement.getAttribute("data-theme"), "light");
    assert.equal(doc.documentElement.style.colorScheme, "light");
    assert.equal(doc.meta.content, "#F2F4F3");
  });
  /**
   * Boot clears storage and paints light even when Dark was stored.
   */
  it("applies light and clears storage on boot", function () {
    var storage = memoryStorage({ "quip-theme": "dark" });
    var doc = fakeThemeDocument();
    assert.equal(theme.applyStoredTheme({ storage: storage, document: doc }), "light");
    assert.equal(storage.getItem("quip-theme"), null);
    assert.equal(doc.documentElement.style.colorScheme, "light");
    assert.equal(doc.meta.content, "#F2F4F3");
  });
  /**
   * Retired Dark, System, and OS helpers are gone from the theme module.
   */
  it("drops the Dark Light System preference API", function () {
    assert.equal(theme.storedTheme, undefined);
    assert.equal(theme.effectiveTheme, undefined);
    assert.equal(theme.applyTheme, undefined);
    assert.equal(theme.osPrefersDark, undefined);
    assert.equal(theme.syncThemeChrome, undefined);
  });
});

/**
 * No-flash boot script and CSS token structure for light-only appearance.
 */
describe("light-only boot and tokens", function () {
  /**
   * The inline head script clears quip-theme and forces light before stylesheets.
   */
  it("forces light in index.html before theme.css", function () {
    var html = fs.readFileSync(path.join(__dirname, "../pb_public/index.html"), "utf8");
    var scriptAt = html.indexOf('localStorage.removeItem("quip-theme")');
    var cssAt = html.indexOf('href="/css/theme.css"');
    assert.ok(scriptAt > 0);
    assert.ok(cssAt > scriptAt);
    assert.match(html, /colorScheme = "light"/);
    assert.match(html, /#F2F4F3/);
    assert.doesNotMatch(html, /prefers-color-scheme/);
    assert.doesNotMatch(html, /aria-label="Appearance"/);
    assert.doesNotMatch(html, /data-theme-choice=/);
    assert.doesNotMatch(html, /id="theme-group"/);
  });
  /**
   * Dark token aliases and OS-dark remaps are removed. Label paper stays white.
   */
  it("keeps light tokens only and leaves label paper white", function () {
    var css = fs.readFileSync(path.join(__dirname, "../pb_public/css/theme.css"), "utf8");
    assert.doesNotMatch(css, /--dark-surface:/);
    assert.doesNotMatch(css, /prefers-color-scheme:\s*dark/);
    assert.doesNotMatch(css, /:root\[data-theme="dark"\]/);
    assert.doesNotMatch(css, /:root\[data-theme="system"\]/);
    assert.match(css, /color-scheme: light;/);
    assert.match(css, /--surface: #F2F4F3;/);
    assert.match(css, /--label-paper: #FFFFFF;/);
    assert.equal((css.match(/--label-paper:/g) || []).length, 1);
    assert.match(css, /--bar-height: 64px;/);
  });
});

/**
 * Vertical rhythm tokens, markup groups, and supporting-text reserve.
 */
describe("vertical rhythm", function () {
  /**
   * Reads a public UI file as UTF-8 text.
   */
  function readPublic(rel) {
    return fs.readFileSync(path.join(__dirname, "../pb_public", rel), "utf8");
  }

  /**
   * Supporting-text reserve is one line, not two.
   */
  it("reserves one 20px supporting-text line", function () {
    var theme = readPublic("css/theme.css");
    assert.match(theme, /--field-supporting-reserve: 20px;/);
    assert.doesNotMatch(theme, /--field-supporting-reserve: 40px;/);
  });

  /**
   * Screens own the 24px group gap; headings and labels carry no vertical margins.
   */
  it("lets screen and group containers own vertical gaps", function () {
    var css = readPublic("css/app.css");
    var theme = readPublic("css/theme.css");
    assert.match(css, /\.screen \{[\s\S]*display: flex;[\s\S]*gap: var\(--space-5\);/);
    assert.match(css, /padding: var\(--space-5\) 0 var\(--space-6\);/);
    assert.match(css, /\.group \{[\s\S]*gap: var\(--space-2\);/);
    assert.match(css, /\.group-body,[\s\S]*gap: var\(--space-3\);/);
    assert.match(theme, /h1 \{[\s\S]*margin: 0;/);
    assert.match(theme, /\.group-label \{[\s\S]*margin: 0;/);
    assert.match(theme, /\.support \{[\s\S]*margin: 0;/);
  });

  /**
   * Fields, segmented controls, and chip sets no longer carry their own vertical margins.
   */
  it("removes field and segmented vertical margins", function () {
    var css = readPublic("css/app.css");
    assert.match(css, /md-outlined-text-field,\s*md-outlined-select \{[\s\S]*margin-bottom: 0;/);
    assert.match(css, /\.segmented \{[\s\S]*margin: 0;/);
    assert.match(css, /md-chip-set \{[\s\S]*margin: 0;/);
    assert.doesNotMatch(css, /margin-bottom: var\(--space-3\);/);
  });

  /**
   * Dimension and Quantity fields do not reserve supporting-text space.
   */
  it("does not reserve supporting text on dimension or Quantity fields", function () {
    var css = readPublic("css/app.css");
    assert.doesNotMatch(css, /\.dims md-outlined-text-field/);
    assert.doesNotMatch(css, /\.qty-field md-outlined-text-field/);
    assert.match(css, /\.row > md-outlined-text-field\.support-reserve/);
  });

  /**
   * List rows use 16px padding so actions can sit 12px below the divider.
   */
  it("pads list and log rows at 16px", function () {
    var css = readPublic("css/app.css");
    assert.match(css, /\.list-row \{[\s\S]*padding: var\(--space-4\) 0;/);
    assert.match(css, /\.log-entry \{[\s\S]*padding: var\(--space-4\) 0;/);
    assert.match(css, /\.key-stack \{[\s\S]*gap: var\(--space-2\);/);
  });

  /**
   * Location type is a labelled group, matching Service type.
   */
  it("labels Location type as a group", function () {
    var html = readPublic("index.html");
    assert.match(html, /<p class="group-label">Location type<\/p>/);
    assert.match(html, /id="loc-group"/);
    assert.doesNotMatch(html, /class="group-label">Appearance<\/p>/);
  });

  /**
   * Box rendering wraps dimensions and Quantity in one group container.
   */
  it("renders each box as one box-group", function () {
    var js = readPublic("js/app.js");
    assert.match(js, /group\.className = "box-group"/);
    assert.match(js, /function fieldHasSupportingText/);
    assert.match(js, /pairNeedsReserve && !fieldHasSupportingText\(field\)/);
  });
});

/**
 * Home routes from the logotype and the app-bar New shipment action.
 */
describe("home navigation", function () {
  /**
   * Reads a public UI file as UTF-8 text.
   */
  function readPublic(rel) {
    return fs.readFileSync(path.join(__dirname, "../pb_public", rel), "utf8");
  }

  /**
   * The Fraunces logotype is a real button with the specified accessible name.
   * The app bar has no tagline subtitle. The step label is gone from the app bar.
   */
  it("makes the logotype a labelled home button", function () {
    var html = readPublic("index.html");
    assert.match(html, /<button type="button" class="brand" id="brand-home" aria-label="Quip — New shipment">Quip<\/button>/);
    assert.doesNotMatch(html, /<span class="brand">Quip<\/span>/);
    assert.doesNotMatch(html, /class="tagline"/);
    assert.doesNotMatch(html, /Quick Shipping Rates for Ecommerce<\/p>/);
    assert.doesNotMatch(html, /id="step"/);
    assert.doesNotMatch(html, /id="env-indicator"/);
    assert.doesNotMatch(html, /id="brand-home"[^>]*data-nav=/);
    assert.match(html, /<title>Quip — Quick Shipping Rates for Ecommerce<\/title>/);
  });

  /**
   * App bars at every width carry New shipment then Settings. Log is not a top-level action.
   */
  it("adds a labelled New shipment app-bar action", function () {
    var html = readPublic("index.html");
    var actions = html.match(/<div class="bar-actions" id="bar-actions">[\s\S]*?<\/div>/);
    assert.ok(actions);
    assert.match(actions[0], /id="open-rate" data-nav="rate"/);
    assert.match(actions[0], />New shipment</);
    assert.ok(actions[0].indexOf('id="open-rate"') < actions[0].indexOf('id="open-settings"'));
    assert.doesNotMatch(actions[0], /id="open-log"/);
    assert.doesNotMatch(html, /id="nav-bar"/);
    assert.doesNotMatch(html, /Get a rate/);
  });

  /**
   * Logotype rendering stays Fraunces with a 48px target, pointer cursor, and no pill.
   */
  it("keeps logotype rendering and adds a 48px home target", function () {
    var css = readPublic("css/app.css");
    assert.match(css, /\.brand \{[\s\S]*font-family: "Fraunces Quip", "Fraunces", serif;/);
    assert.match(css, /\.brand \{[\s\S]*font-size: 28px;/);
    assert.match(css, /\.brand \{[\s\S]*font-weight: 600;/);
    assert.match(css, /\.brand \{[\s\S]*min-height: var\(--touch\);/);
    assert.match(css, /\.brand \{[\s\S]*cursor: pointer;/);
    assert.match(css, /\.brand \{[\s\S]*text-decoration: none;/);
    assert.doesNotMatch(css, /\.brand\[aria-current/);
    assert.match(css, /\.brand:focus-visible,/);
    assert.match(css, /\.bar-text:focus-visible,/);
  });

  /**
   * Both home controls call the existing rate return path; the logotype is a no-op on New shipment.
   */
  it("wires both home controls to New shipment", function () {
    var js = readPublic("js/app.js");
    assert.match(js, /function openRate\(\) \{\s*showScreen\("rate"\);/);
    assert.match(js, /function openRateFromBrand\(\) \{\s*if \(state\.screen === "rate"\) \{\s*return;/);
    assert.match(js, /getElementById\("open-rate"\)\.addEventListener\("click", openRate\)/);
    assert.match(js, /getElementById\("brand-home"\)\.addEventListener\("click", openRateFromBrand\)/);
    assert.doesNotMatch(js, /getElementById\("nav-rate"\)/);
  });
});

/**
 * Issue 27: environment label removal and Copies placement beside Print label.
 */
describe("final material pass", function () {
  /**
   * Reads a public UI file as UTF-8 text.
   */
  function readPublic(rel) {
    return fs.readFileSync(path.join(__dirname, "../pb_public", rel), "utf8");
  }

  /**
   * The app-bar environment label, its CSS, and applyEnvironmentStatus are gone.
   */
  it("removes the environment label beside the logotype", function () {
    var html = readPublic("index.html");
    var css = readPublic("css/app.css");
    var js = readPublic("js/app.js");
    assert.doesNotMatch(html, /env-indicator/);
    assert.doesNotMatch(html, /env-status/);
    assert.doesNotMatch(css, /\.env-status/);
    assert.doesNotMatch(js, /applyEnvironmentStatus/);
    assert.doesNotMatch(js, /env-indicator/);
    assert.match(html, /id="environment"/);
    assert.match(html, /id="banner-fixture"/);
  });

  /**
   * Copies sits in the toolbar immediately left of Print label, not in the footer.
   */
  it("places the Copies stepper immediately left of Print label", function () {
    var html = readPublic("index.html");
    var start = html.indexOf('class="booked-toolbar-actions"');
    var end = html.indexOf('class="booked-body"');
    assert.ok(start !== -1 && end > start);
    var actions = html.slice(start, end);
    assert.ok(actions.indexOf('id="bol"') < actions.indexOf('id="copies-minus"'));
    assert.ok(actions.indexOf('id="customs-doc"') < actions.indexOf('id="copies"'));
    assert.ok(actions.indexOf('id="copies-plus"') < actions.indexOf('id="print-label"'));
    assert.ok(actions.indexOf('id="print-label"') < actions.indexOf('id="print-label-compact"'));
    assert.doesNotMatch(html, /copies-row/);
    assert.match(html, /id="copies-rule"/);
    assert.match(html, /class="support copies-rule"/);
  });

  /**
   * Print copy counts stay: all selected uses copies, a subset prints one each.
   */
  it("keeps the existing copies print rules", function () {
    assert.equal(bookedPanel.printCopyCount([true, true], "3"), 3);
    assert.equal(bookedPanel.printCopyCount([true, false], "3"), 1);
    var js = readPublic("js/app.js");
    assert.match(js, /printCopyCount\(state\.selectedBoxes, fieldValue\("copies"\)\)/);
    assert.match(js, /Select at least one box to print/);
  });
});

/**
 * New shipment box headers, Remove box, Undo restore, and post-remove focus.
 */
describe("remove box", function () {
  /**
   * Reads a public UI file as UTF-8 text.
   */
  function readPublic(rel) {
    return fs.readFileSync(path.join(__dirname, "../pb_public", rel), "utf8");
  }

  /**
   * Builds a box with distinct measurements for remove and Undo checks.
   */
  function sampleBox(weightKg, quantity) {
    return {
      weightKg: weightKg,
      lengthCm: 40,
      widthCm: 30,
      heightCm: 25,
      quantity: quantity,
    };
  }

  /**
   * Visible numbering and accessible names stay aligned.
   */
  it("names each box and Remove box control from the same index", function () {
    assert.equal(boxes.boxLabel(0), "Box 1");
    assert.equal(boxes.boxLabel(1), "Box 2");
    assert.equal(boxes.removeAriaLabel(1), "Remove box 2");
    assert.equal(boxes.removedMessage(1), "Box 2 removed");
  });

  /**
   * Headers and Remove box appear only when two or more boxes exist.
   */
  it("shows headers only when two or more boxes exist", function () {
    assert.equal(boxes.showBoxHeaders(1), false);
    assert.equal(boxes.showBoxHeaders(2), true);
  });

  /**
   * Removing either of two boxes leaves the other box and refuses a second remove.
   */
  it("keeps the remaining box when either of two is removed", function () {
    var first = boxes.removeAt([sampleBox(4.5, 1), sampleBox(8, 3)], 0);
    assert.equal(first.boxes.length, 1);
    assert.equal(first.boxes[0].weightKg, 8);
    assert.equal(first.boxes[0].quantity, 3);
    assert.equal(boxes.removeAt(first.boxes, 0), null);
    var second = boxes.removeAt([sampleBox(4.5, 1), sampleBox(8, 3)], 1);
    assert.equal(second.boxes.length, 1);
    assert.equal(second.boxes[0].weightKg, 4.5);
    assert.equal(second.boxes[0].quantity, 1);
  });

  /**
   * Removing the middle of three keeps the first and third values, order, and quantity.
   */
  it("preserves first and third boxes when the middle box is removed", function () {
    var result = boxes.removeAt([
      sampleBox(1, 1),
      sampleBox(2, 2),
      sampleBox(3, 3),
    ], 1);
    assert.equal(result.removed.weightKg, 2);
    assert.equal(result.removed.quantity, 2);
    assert.deepEqual(result.boxes.map(function (box) { return box.weightKg; }), [1, 3]);
    assert.deepEqual(result.boxes.map(function (box) { return box.quantity; }), [1, 3]);
  });

  /**
   * Undo puts the removed box back at its original index with the same values.
   */
  it("restores exact values and position on Undo", function () {
    var removed = boxes.removeAt([
      sampleBox(1, 1),
      sampleBox(2, 2),
      sampleBox(3, 3),
    ], 1);
    var restored = boxes.restoreAt(removed.boxes, removed.removed, removed.index);
    assert.equal(restored.length, 3);
    assert.equal(restored[1].weightKg, 2);
    assert.equal(restored[1].quantity, 2);
    assert.equal(restored[0].weightKg, 1);
    assert.equal(restored[2].weightKg, 3);
  });

  /**
   * Focus lands on the replacement header, or Add box when the last box was
   * removed or one box remains.
   */
  it("places focus on the replacement header or Add box", function () {
    assert.deepEqual(boxes.focusAfterRemove(0, 2), { type: "header", index: 0 });
    assert.deepEqual(boxes.focusAfterRemove(1, 2), { type: "header", index: 1 });
    assert.deepEqual(boxes.focusAfterRemove(2, 2), { type: "add-box" });
    assert.deepEqual(boxes.focusAfterRemove(0, 1), { type: "add-box" });
    assert.deepEqual(boxes.focusAfterRemove(1, 1), { type: "add-box" });
  });

  /**
   * Two or more groups render a header row with Box N and a Remove box text button.
   */
  it("renders a header row with Remove box when several boxes exist", function () {
    var js = readPublic("js/app.js");
    var html = readPublic("index.html");
    assert.match(html, /src="\/js\/boxes.js"/);
    assert.match(html, /<md-outlined-button id="add-box" type="button">Add box<\/md-outlined-button>/);
    assert.match(js, /header\.className = "box-header"/);
    assert.match(js, /remove\.textContent = "Remove box"/);
    assert.match(js, /remove\.setAttribute\("aria-label", helpers\.removeAriaLabel\(index\)\)/);
    assert.match(js, /group\.appendChild\(header\)/);
    assert.match(js, /group\.appendChild\(wrap\)/);
    assert.match(js, /group\.appendChild\(qty\)/);
    assert.doesNotMatch(js, /Delete box/);
    assert.doesNotMatch(js, /Clear box/);
    assert.doesNotMatch(js, /confirm\(/);
  });

  /**
   * Header layout keeps a 48px row, 8px gap, and a text-button Remove box.
   */
  it("keeps the header row at 48px with an 8px gap", function () {
    var css = readPublic("css/app.css");
    assert.match(css, /\.box-header \{[\s\S]*min-height: var\(--touch\);/);
    assert.match(css, /\.box-header \{[\s\S]*gap: var\(--space-2\);/);
    assert.match(css, /\.box-header \{[\s\S]*align-items: center;/);
    assert.match(css, /\.box-header \.remove-box \{[\s\S]*min-height: var\(--touch\);/);
    var removeRule = css.match(/\.box-header \.remove-box \{[\s\S]*?\}/);
    assert.ok(removeRule);
    assert.doesNotMatch(removeRule[0], /--md-sys-color-error/);
  });

  /**
   * Removal uses a persistent Undo snackbar and does not auto-dismiss on a short timer.
   */
  it("keeps the Undo snackbar until it is acted on or dismissed", function () {
    var js = readPublic("js/app.js");
    assert.match(js, /actionLabel: "Undo"/);
    assert.match(js, /persist: true/);
    assert.match(js, /Undo available/);
    assert.match(js, /if \(!\(opts\.persist \|\| opts\.actionLabel\)\)/);
    assert.match(js, /function undoRemovedBox/);
    assert.match(js, /function keepSnackbarClearOfFocus/);
    assert.match(js, /heading\.tabIndex = -1/);
    assert.match(js, /focusAddBox\(\)/);
  });
});

/**
 * Issue 37: API log moves into Settings Diagnostics and compact bottom navigation goes away.
 */
describe("API log in Settings", function () {
  /**
   * Reads a public UI file as UTF-8 text.
   */
  function readPublic(rel) {
    return fs.readFileSync(path.join(__dirname, "../pb_public", rel), "utf8");
  }

  /**
   * Settings order is Ship-from, API keys, Diagnostics, Save. Appearance and Default box are gone.
   */
  it("places the Diagnostics group after API keys and before Save", function () {
    var html = readPublic("index.html");
    var settings = html.slice(html.indexOf('id="screen-settings"'), html.indexOf('id="screen-log"'));
    assert.doesNotMatch(settings, />Appearance</);
    assert.ok(settings.indexOf(">Ship-from addresses<") < settings.indexOf(">API keys<"));
    assert.ok(settings.indexOf(">API keys<") < settings.indexOf(">Diagnostics<"));
    assert.ok(settings.indexOf(">Diagnostics<") < settings.indexOf('id="save-settings"'));
    assert.doesNotMatch(settings, /Default box/);
    assert.doesNotMatch(settings, /id="def-weight"/);
    assert.match(settings, /id="open-api-log"/);
    assert.match(settings, />API log</);
    assert.match(settings, /Carrier and Places calls, newest first\. Keys redacted\./);
    assert.match(settings, /class="settings-signature" aria-hidden="true">GG</);
    assert.ok(settings.indexOf('id="save-settings"') < settings.indexOf('class="settings-signature"'));
    assert.match(settings, /class="settings-save-row"/);
  });

  /**
   * The Diagnostics row is one button. The chevron is decorative and hidden from AT.
   */
  it("makes the API log row one action with a decorative chevron", function () {
    var html = readPublic("index.html");
    var css = readPublic("css/app.css");
    var row = html.match(/<button type="button" class="diag-row" id="open-api-log">[\s\S]*?<\/button>/);
    assert.ok(row);
    assert.match(row[0], /<md-icon class="diag-chevron" aria-hidden="true">chevron_right<\/md-icon>/);
    assert.doesNotMatch(row[0], /<button[\s\S]*<button/);
    assert.doesNotMatch(row[0], /tabindex="0"/);
    assert.match(css, /\.diag-row \{[\s\S]*min-height: var\(--touch\);/);
    assert.match(css, /\.diag-row \.list-row-support \{[\s\S]*overflow-wrap: anywhere;/);
    assert.match(css, /\.diag-chevron \{[\s\S]*pointer-events: none;/);
    var diagRule = css.match(/\.diag-row \{[\s\S]*?\}/);
    assert.ok(diagRule);
    assert.doesNotMatch(diagRule[0], /border-bottom/);
  });

  /**
   * Log leaves the app bar and the compact bottom navigation is gone at every width.
   */
  it("drops Log from the app bar and removes the bottom navigation bar", function () {
    var html = readPublic("index.html");
    var css = readPublic("css/app.css");
    var js = readPublic("js/app.js");
    assert.doesNotMatch(html, /id="open-log"/);
    assert.doesNotMatch(html, /id="nav-bar"/);
    assert.doesNotMatch(html, /id="nav-log"/);
    assert.doesNotMatch(css, /\.nav-bar/);
    assert.doesNotMatch(js, /nav-bar/);
    assert.match(css, /\.bar-actions \{[\s\S]*display: flex;/);
    assert.match(html, /id="open-rate" data-nav="rate"/);
    assert.match(html, /id="open-settings" data-nav="settings"/);
  });

  /**
   * Log is a Settings child: Settings stays current, Back returns to Settings, edits stay.
   */
  it("keeps Settings selected on Log and returns Back to Settings", function () {
    var js = readPublic("js/app.js");
    assert.match(js, /if \(name === "log" \|\| name === "visitors" \|\| name === "settings"\) \{\s*return "settings";/);
    assert.match(js, /setHidden\("bar-back", name !== "customs" && name !== "rates" && name !== "booking" && name !== "log" && name !== "visitors"\)/);
    assert.match(js, /function returnFromLogToSettings\(\) \{\s*state\.restoreSettingsView = true;\s*showScreen\("settings"\);/);
    assert.match(js, /if \(state\.screen === "log"\) \{\s*returnFromLogToSettings\(\);/);
    assert.match(js, /if \(state\.screen === "log"\) \{\s*returnFromLogToSettings\(\);\s*return;/);
    assert.match(js, /getElementById\("open-api-log"\)\.addEventListener\("click", openLog\)/);
    assert.match(js, /state\.settingsScrollY = window\.scrollY \|\| 0;/);
    assert.doesNotMatch(js, /state\.screen === "settings" \|\| state\.screen === "log"/);
  });

  /**
   * Log filters, download, and the existing log screen markup stay in place.
   */
  it("leaves the API log screen filters and download unchanged", function () {
    var html = readPublic("index.html");
    var log = html.slice(html.indexOf('id="screen-log"'));
    assert.match(log, /data-log-kind=""/);
    assert.match(log, /data-log-kind="rate"/);
    assert.match(log, /data-log-kind="book"/);
    assert.match(log, /data-log-kind="poll"/);
    assert.match(log, /data-log-kind="places"/);
    assert.match(log, /data-log-kind="error"/);
    assert.match(log, /id="download-log"/);
    assert.match(log, /id="lock-log"/);
    assert.match(log, /id="log-list"/);
    assert.match(log, /API log is locked/);
    assert.match(html, /id="banner-fixture"/);
  });
});

/**
 * Issue 40: user-facing copy, log gate, GG, and zero-start boxes.
 */
describe("issue 40 batch", function () {
  /**
   * Reads a public UI file as UTF-8 text.
   */
  function readPublic(rel) {
    return fs.readFileSync(path.join(__dirname, "../pb_public", rel), "utf8");
  }

  /**
   * Builds a PocketBase-like app with one users record for gate tests.
   */
  function fakeApp(password, hasUser) {
    return {
      findRecordsByFilter: function () {
        if (!hasUser) {
          return [];
        }
        return [{
          validatePassword: function (value) {
            return value === password;
          },
        }];
      },
    };
  }

  /**
   * Builds a request-like object for cookie and header reads.
   */
  function fakeEvent(headers) {
    var map = headers || {};
    return {
      request: {
        header: {
          get: function (name) {
            return map[name] || "";
          },
        },
      },
      response: {
        header: function () {
          return {
            set: function () {},
          };
        },
      },
    };
  }

  /**
   * Rendered UI files contain no Freightcom in titles, labels, or visible strings.
   */
  it("removes Freightcom from rendered UI strings", function () {
    var html = readPublic("index.html");
    var js = readPublic("js/app.js");
    assert.doesNotMatch(html, /Freightcom/);
    assert.match(html, /Fixture responses — not live rates/);
    assert.match(html, /Shipping key is not set/);
    assert.match(html, /Shipping API key/);
    assert.match(html, /Carrier account/);
    assert.match(html, /Waiting for rates/);
    assert.match(html, /value="freightcom"/);
    assert.match(html, />Shipping provider</);
    assert.doesNotMatch(js, /Replace Freightcom key/);
    assert.doesNotMatch(js, /Clear Freightcom key/);
    assert.doesNotMatch(js, /Freightcom key is not set/);
    assert.doesNotMatch(js, /Freightcom rates timed out/);
    assert.match(js, /Replace shipping key/);
    assert.match(js, /Rates timed out/);
  });

  /**
   * Fresh boxes and Add box use emptyBox. Undo still restores captured values.
   */
  it("starts fresh boxes at zero and keeps Undo restore", function () {
    var js = readPublic("js/app.js");
    assert.match(js, /function defaultBox\(\) \{\s*return boxApi\(\)\.emptyBox/);
    assert.match(js, /state\.boxes\.push\(defaultBox\(\)\)/);
    assert.match(js, /function validateBoxes/);
    assert.match(js, /function undoRemovedBox/);
    assert.doesNotMatch(js, /numericBoxValue/);
    assert.doesNotMatch(js, /def-weight/);
    assert.doesNotMatch(js, /4\.5/);
  });

  /**
   * Creepster is self-hosted. Settings GG is decorative.
   */
  it("self-hosts the Creepster GG subset", function () {
    var theme = readPublic("css/theme.css");
    var css = readPublic("css/app.css");
    var html = readPublic("index.html");
    assert.match(theme, /Creepster GG/);
    assert.match(theme, /creepster-gg\.woff2/);
    assert.doesNotMatch(html, /fonts.googleapis.com\/css2\?family=Creepster/);
    assert.match(css, /\.settings-signature \{[\s\S]*Creepster GG/);
    assert.match(html, /aria-hidden="true">GG</);
    assert.equal(fs.existsSync(path.join(__dirname, "../pb_public/fonts/creepster-gg.woff2")), true);
  });

  /**
   * Issue 43 drops the tagline. The app bar is a single nowrap row again.
   */
  it("keeps a single-line app bar without a tagline", function () {
    var css = readPublic("css/app.css");
    var html = readPublic("index.html");
    assert.doesNotMatch(css, /\.tagline \{/);
    assert.doesNotMatch(css, /\.brand-block \{/);
    assert.doesNotMatch(html, /class="tagline"/);
    assert.match(css, /\.bar \{[\s\S]*flex-wrap: nowrap;/);
    assert.match(css, /\.bar \{[\s\S]*height: var\(--bar-height\);/);
  });

  /**
   * Unlock succeeds only for the users password and never stores that password.
   */
  it("unlocks the log with the users password", function () {
    loggate.resetForTests();
    var app = fakeApp("gate-secret", true);
    var event = fakeEvent({});
    var wrong = loggate.unlock(app, event, "nope");
    assert.equal(wrong.status, 401);
    var blank = loggate.unlock(app, event, "");
    assert.equal(blank.status, 400);
    var ok = loggate.unlock(app, event, "gate-secret");
    assert.equal(ok.status, 200);
    assert.equal(ok.body.ok, true);
    assert.equal(loggate.sessionValid(ok.token), true);
    loggate.destroySession(ok.token);
    assert.equal(loggate.sessionValid(ok.token), false);
  });

  /**
   * Missing users keep the log locked with the PocketBase setup message.
   */
  it("stays locked when no users record exists", function () {
    loggate.resetForTests();
    var result = loggate.unlock(fakeApp("gate-secret", false), fakeEvent({}), "gate-secret");
    assert.equal(result.status, 403);
    assert.match(result.body.message, /PocketBase user/);
  });

  /**
   * Five failures in the window return 429. The limit is 5 per 15 minutes.
   */
  it("rate-limits repeated unlock failures", function () {
    loggate.resetForTests();
    var app = fakeApp("gate-secret", true);
    var event = fakeEvent({});
    var i = 0;
    var last = null;
    for (i = 0; i < 5; i++) {
      last = loggate.unlock(app, event, "wrong");
    }
    assert.equal(last.status, 429);
    assert.equal(loggate.MAX_FAILURES, 5);
    assert.equal(loggate.FAIL_WINDOW_MS, 15 * 60 * 1000);
    assert.equal(loggate.SESSION_MS, 15 * 60 * 1000);
  });

  /**
   * Log read helpers reject a missing session token.
   */
  it("rejects log reads without a session", function () {
    loggate.resetForTests();
    assert.throws(function () {
      loggate.requireSession(fakeEvent({}));
    }, /locked/);
  });
});

/**
 * Issue 41: PocketBase visitor counting, hashed identity, gated Diagnostics row.
 */
describe("issue 41 visitors", function () {
  /**
   * Reads a public UI file as UTF-8 text.
   */
  function readPublic(rel) {
    return fs.readFileSync(path.join(__dirname, "../pb_public", rel), "utf8");
  }

  /**
   * Builds an in-memory PocketBase-like app for visit storage tests.
   */
  function memoryApp() {
    var seq = 1;
    var tables = {
      settings: [],
      visits: [],
      visitDays: [],
    };
    /**
     * Wraps a stored row so get/set match PocketBase records.
     */
    function wrap(collection, row) {
      return {
        id: row.id,
        collection: collection,
        data: row.data,
        get: function (name) {
          return row.data[name];
        },
        set: function (name, value) {
          row.data[name] = value;
        },
      };
    }
    var settingsRow = { id: "settings1", data: { visitorSalt: "" } };
    tables.settings.push(settingsRow);
    return {
      tables: tables,
      /**
       * Returns a dummy collection handle for the named table.
       */
      findCollectionByNameOrId: function (name) {
        if (!tables[name]) {
          throw new Error("missing collection " + name);
        }
        return { name: name };
      },
      /**
       * Creates an unsaved record in the named table.
       */
      createRecord: function (name) {
        var row = { id: "", data: {} };
        return wrap(name, row);
      },
      /**
       * Inserts or updates a wrapped record.
       */
      save: function (record) {
        var name = record.collection;
        if (!record.id) {
          record.id = name + "-" + seq;
          seq += 1;
          tables[name].push({ id: record.id, data: record.data });
        }
      },
      /**
       * Removes one stored record.
       */
      delete: function (record) {
        var name = record.collection;
        tables[name] = tables[name].filter(function (row) {
          return row.id !== record.id;
        });
      },
      /**
       * Filters stored rows. Visit tests only need unfiltered lists and day equality.
       */
      findRecordsByFilter: function (name, filter, sort, limit, offset, params) {
        var rows = (tables[name] || []).map(function (row) {
          return wrap(name, row);
        });
        if (params && params.day) {
          rows = rows.filter(function (record) {
            return record.get("day") === params.day;
          });
        }
        var start = offset || 0;
        var size = limit || rows.length;
        return rows.slice(start, start + size);
      },
    };
  }

  /**
   * Two loads with the same hash on one Toronto day add two visits and one unique.
   */
  it("counts two same-day loads as two visits and one unique", function () {
    visitors.resetForTests();
    var app = memoryApp();
    var noon = Date.UTC(2026, 11, 29, 17, 0, 0);
    visitors.recordVisit(app, "203.0.113.10", "Mozilla/5.0 QuipTest", noon);
    visitors.recordVisit(app, "203.0.113.10", "Mozilla/5.0 QuipTest", noon + 1000);
    var counts = visitors.summary(app, noon + 2000);
    assert.equal(counts.todayVisits, 2);
    assert.equal(counts.todayUnique, 1);
    assert.equal(counts.last7Unique, 1);
  });

  /**
   * A different user-agent on the same day adds one more unique visitor.
   */
  it("counts a different user-agent as another unique visitor", function () {
    visitors.resetForTests();
    var app = memoryApp();
    var noon = Date.UTC(2026, 11, 29, 17, 0, 0);
    visitors.recordVisit(app, "203.0.113.10", "Mozilla/5.0 QuipTest", noon);
    visitors.recordVisit(app, "203.0.113.10", "Mozilla/5.0 OtherBrowser", noon + 1000);
    var counts = visitors.summary(app, noon + 2000);
    assert.equal(counts.todayVisits, 2);
    assert.equal(counts.todayUnique, 2);
  });

  /**
   * Stored visit rows keep a timestamp and hash only.
   */
  it("stores a hash and never the raw IP or user-agent", function () {
    visitors.resetForTests();
    var app = memoryApp();
    var noon = Date.UTC(2026, 11, 29, 17, 0, 0);
    visitors.recordVisit(app, "203.0.113.10", "Mozilla/5.0 QuipTest", noon);
    assert.equal(app.tables.visits.length, 1);
    var row = app.tables.visits[0].data;
    assert.equal(typeof row.hash, "string");
    assert.equal(row.hash.length, 64);
    assert.equal(row.ip, undefined);
    assert.equal(row.userAgent, undefined);
    assert.equal(JSON.stringify(row).indexOf("203.0.113.10"), -1);
    assert.equal(JSON.stringify(row).indexOf("Mozilla/5.0 QuipTest"), -1);
    assert.equal(row.hash, visitors.visitHash(app.tables.settings[0].data.visitorSalt, "203.0.113.10", "Mozilla/5.0 QuipTest"));
  });

  /**
   * Obvious bot user-agents and a missing user-agent are excluded and not stored.
   */
  it("excludes obvious bot user-agents from stored visits", function () {
    visitors.resetForTests();
    var app = memoryApp();
    var noon = Date.UTC(2026, 11, 29, 17, 0, 0);
    assert.equal(visitors.isBotUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1)"), true);
    assert.equal(visitors.isBotUserAgent("curl/8.5.0"), true);
    assert.equal(visitors.isBotUserAgent(""), true);
    assert.equal(visitors.isBotUserAgent("Mozilla/5.0 QuipTest"), false);
    var bot = visitors.recordVisit(app, "203.0.113.10", "Googlebot/2.1", noon);
    var blank = visitors.recordVisit(app, "203.0.113.10", "", noon);
    assert.equal(bot.counted, false);
    assert.equal(blank.counted, false);
    assert.equal(app.tables.visits.length, 0);
    visitors.recordVisit(app, "203.0.113.10", "Mozilla/5.0 QuipTest", noon);
    assert.equal(visitors.summary(app, noon).todayVisits, 1);
  });

  /**
   * Calendar days follow America/Toronto, including the UTC date boundary.
   */
  it("assigns visits to the America/Toronto calendar day", function () {
    assert.equal(visitors.torontoDay(Date.UTC(2026, 11, 29, 4, 30, 0)), "2026-12-28");
    assert.equal(visitors.torontoDay(Date.UTC(2026, 11, 29, 5, 0, 0)), "2026-12-29");
    assert.equal(visitors.torontoDay(Date.UTC(2026, 6, 1, 3, 30, 0)), "2026-06-30");
    assert.equal(visitors.torontoDay(Date.UTC(2026, 6, 1, 4, 0, 0)), "2026-07-01");
  });

  /**
   * Raw rows older than 90 days are pruned. Daily aggregates stay.
   */
  it("prunes raw visit rows after 90 days and keeps daily aggregates", function () {
    visitors.resetForTests();
    var app = memoryApp();
    var old = Date.UTC(2026, 8, 1, 16, 0, 0);
    var later = old + visitors.RETENTION_MS + 24 * 60 * 60 * 1000;
    visitors.recordVisit(app, "203.0.113.10", "Mozilla/5.0 QuipTest", old);
    assert.equal(app.tables.visits.length, 1);
    var day = visitors.torontoDay(old);
    visitors.pruneOldVisits(app, later);
    assert.equal(app.tables.visits.length, 0);
    var kept = app.tables.visitDays.filter(function (row) {
      return row.data.day === day;
    });
    assert.equal(kept.length, 1);
    assert.equal(kept[0].data.visits, 1);
    assert.equal(kept[0].data.unique, 1);
    assert.equal(visitors.summary(app, later).totalVisits, 1);
  });

  /**
   * Settings Diagnostics places Visitors under API log with the locked supporting text.
   */
  it("adds a Visitors row under API log in Diagnostics", function () {
    var html = readPublic("index.html");
    var settings = html.slice(html.indexOf('id="screen-settings"'), html.indexOf('id="screen-log"'));
    assert.ok(settings.indexOf('id="open-api-log"') < settings.indexOf('id="open-visitors"'));
    assert.match(settings, />Visitors</);
    assert.match(settings, /id="visitors-support"/);
    assert.match(settings, /Count is locked. Unlock with the same password as the API log./);
    assert.match(html, /id="screen-visitors"/);
    assert.match(html, /same password as the API log/);
    assert.doesNotMatch(html, /visitor-cookie|quip_visit/);
  });

  /**
   * Boot records a visit without awaiting it. Settings loads counts and survives failure.
   */
  it("records visits on boot and loads gated counts with Settings", function () {
    var js = readPublic("js/app.js");
    var hooks = fs.readFileSync(path.join(__dirname, "../pb_hooks/main.pb.js"), "utf8");
    assert.match(js, /function recordVisit\(\) \{\s*fetch\("\/api\/quip\/visit"/);
    assert.match(js, /function afterVerified\(\) \{\s*recordVisit\(\);/);
    assert.match(js, /loadVisitorsRow\(\)/);
    assert.match(js, /Count unavailable/);
    assert.match(js, /Today " \+ todayUnique \+ " unique · " \+ todayVisits \+ " visits · last 7 days " \+ last7Unique \+ " unique. Approximate./);
    assert.match(js, /\/api\/quip\/log\/unlock/);
    assert.match(hooks, /POST", "\/api\/quip\/visit"/);
    assert.match(hooks, /GET", "\/api\/quip\/visitors"/);
    assert.match(hooks, /loggate.requireSession\(e\);\s*var visitors = require\(__hooks \+ "\/lib\/visitors.js"\)/);
    assert.doesNotMatch(js, /document.cookie.*visit/);
  });
});

/**
 * Issue 43: light mode only, no app-bar subtitle, Appearance removed, GG on the Save row.
 */
describe("issue 43 light mode only", function () {
  /**
   * Reads a public UI file as UTF-8 text.
   */
  function readPublic(rel) {
    return fs.readFileSync(path.join(__dirname, "../pb_public", rel), "utf8");
  }

  /**
   * Dead Appearance toggle code is gone from the browser app.
   */
  it("removes Appearance toggle wiring from app.js", function () {
    var js = readPublic("js/app.js");
    assert.doesNotMatch(js, /theme-group/);
    assert.doesNotMatch(js, /chooseAppearance/);
    assert.doesNotMatch(js, /syncAppearanceControl/);
    assert.doesNotMatch(js, /onOsColorSchemeChange/);
    assert.doesNotMatch(js, /prefers-color-scheme/);
    assert.match(js, /QuipTheme\.applyStoredTheme\(\)/);
  });

  /**
   * GG shares the Save row, stays decorative, and uses Creepster.
   */
  it("places GG on the Save row at the window edge", function () {
    var html = readPublic("index.html");
    var css = readPublic("css/app.css");
    var settings = html.slice(html.indexOf('id="screen-settings"'), html.indexOf('id="screen-log"'));
    assert.match(settings, /class="settings-save-row"/);
    assert.ok(settings.indexOf('id="save-settings"') < settings.indexOf(">GG<"));
    assert.match(settings, /aria-hidden="true">GG</);
    assert.match(css, /\.settings-save-row \{[\s\S]*width: 100vw;/);
    assert.match(css, /\.settings-signature \{[\s\S]*position: absolute;/);
    assert.match(css, /\.settings-signature \{[\s\S]*right: var\(--layout-margin\);/);
    assert.match(css, /\.settings-signature \{[\s\S]*Creepster GG/);
    assert.match(css, /@media \(max-width: 840px\) \{[\s\S]*\.settings-signature \{[\s\S]*clamp\(/);
  });

  /**
   * Label preview copy no longer mentions dark mode. Print paper stays white.
   */
  it("keeps the label preview paper white without dark-mode copy", function () {
    var html = readPublic("index.html");
    var css = readPublic("css/app.css");
    var themeCss = readPublic("css/theme.css");
    assert.match(html, /4×6 · paper white/);
    assert.doesNotMatch(html, /paper white in dark mode/);
    assert.match(themeCss, /--label-paper: #FFFFFF;/);
    assert.match(css, /background: var\(--label-paper\);/);
    assert.match(css, /@media print \{/);
  });

  /**
   * Visitors Diagnostics row from issue 41 stays in Settings.
   */
  it("keeps the Visitors Diagnostics row", function () {
    var html = readPublic("index.html");
    var settings = html.slice(html.indexOf('id="screen-settings"'), html.indexOf('id="screen-log"'));
    assert.match(settings, /id="open-visitors"/);
    assert.match(settings, />Visitors</);
    assert.ok(settings.indexOf(">Ship-from addresses<") < settings.indexOf(">API keys<"));
    assert.ok(settings.indexOf(">Diagnostics<") < settings.indexOf('id="save-settings"'));
  });
});

/**
 * Issue 47: both Paste address textareas keep four-row height, and compact
 * field layout does not depend on a host min-height that cannot restore a
 * collapsed Material outline.
 */
describe("paste address textarea height", function () {
  /**
   * Reads a public UI file as UTF-8 text.
   */
  function readPublic(rel) {
    return fs.readFileSync(path.join(__dirname, "../pb_public", rel), "utf8");
  }

  /**
   * Destination and ship-from both expose a rows=4 Paste address textarea.
   */
  it("keeps both Paste address fields as four-row textareas", function () {
    var html = readPublic("index.html");
    var js = readPublic("js/app.js");
    assert.match(html, /id="to-paste" type="textarea" rows="4"/);
    assert.match(js, /data-addr-paste type="textarea" rows="4"/);
  });

  /**
   * Textarea hosts use block layout. Single-line fields and selects stay flex.
   */
  it("sets textarea hosts to block without changing single-line flex fields", function () {
    var css = readPublic("css/app.css");
    assert.match(css, /md-outlined-text-field,\s*md-outlined-select \{[\s\S]*display: flex;/);
    assert.match(css, /md-outlined-text-field\[type="textarea"\] \{[\s\S]*display: block;[\s\S]*width: 100%;/);
  });

  /**
   * The client content-sizes Material textarea internals and keeps a 128px floor.
   */
  it("stabilizes Material textarea percentage heights from script", function () {
    var js = readPublic("js/app.js");
    assert.match(js, /function stabilizeTextareaField/);
    assert.match(js, /function stabilizeTextareaFields/);
    assert.match(js, /overflow\.style\.height = "auto"/);
    assert.match(js, /container\.style\.minHeight = "128px"/);
    assert.match(js, /stabilizeTextareaFields\(document\)/);
    assert.match(js, /stabilizeTextareaFields\(root\)/);
  });

  /**
   * Parse on paste and blur stays wired on both paragraph fields.
   */
  it("keeps paste and blur parse on both Paste address fields", function () {
    var js = readPublic("js/app.js");
    assert.match(js, /function bindDestParse/);
    assert.match(js, /function bindShipFromParse/);
    assert.match(js, /field\.addEventListener\("paste"/);
    assert.match(js, /field\.addEventListener\("focusout"/);
  });
});

/**
 * Issue 51: restore screen title h1 headers and the required-convention line
 * to the pre-removal wording, type scale, and rhythm.
 */
describe("issue 51 restore screen titles", function () {
  /**
   * Reads a public UI file as UTF-8 text.
   */
  function readPublic(rel) {
    return fs.readFileSync(path.join(__dirname, "../pb_public", rel), "utf8");
  }

  /**
   * All nine listed screens carry the former title h1, including commented sign-in markup.
   */
  it("restores every listed screen title h1", function () {
    var html = readPublic("index.html");
    assert.match(html, /<h1 class="md-typescale-headline-small">Sign in<\/h1>/);
    assert.match(html, /<h1 class="md-typescale-headline-small">Two-factor code<\/h1>/);
    assert.match(html, /<h1 class="md-typescale-headline-small">New shipment<\/h1>/);
    assert.match(html, /<h1 class="md-typescale-headline-small">Customs<\/h1>/);
    assert.match(html, /<h1 class="md-typescale-headline-small">Rates<\/h1>/);
    assert.match(html, /<h1 class="md-typescale-headline-small">Booking details<\/h1>/);
    assert.match(html, /<h1 class="md-typescale-headline-small">Settings<\/h1>/);
    assert.match(html, /<h1 class="md-typescale-headline-small">API log<\/h1>/);
    assert.match(html, /<h1 class="md-typescale-headline-small">Visitors<\/h1>/);
  });

  /**
   * New shipment, Customs, and Booking details show the required-convention line under the title.
   * The inline ship-from address form keeps the same line, matching pre-removal main.
   */
  it("restores the required-convention lines", function () {
    var html = readPublic("index.html");
    var js = readPublic("js/app.js");
    var rate = html.slice(html.indexOf('id="screen-rate"'), html.indexOf('id="screen-customs"'));
    var customs = html.slice(html.indexOf('id="screen-customs"'), html.indexOf('id="screen-rates"'));
    var booking = html.slice(html.indexOf('id="screen-booking"'), html.indexOf('id="screen-booked"'));
    assert.match(rate, /<h1 class="md-typescale-headline-small">New shipment<\/h1>\s*<p class="support">Required unless marked optional\.<\/p>/);
    assert.match(customs, /<h1 class="md-typescale-headline-small">Customs<\/h1>\s*<p class="support">Required unless marked optional\.<\/p>/);
    assert.match(booking, /<h1 class="md-typescale-headline-small">Booking details<\/h1>\s*<p class="support">Required unless marked optional\.<\/p>/);
    assert.equal((html.match(/Required unless marked optional\./g) || []).length, 3);
    assert.match(js, /'<p class="support">Required unless marked optional\.<\/p>'/);
  });

  /**
   * New shipment title and required line sit in screen-head, then Ship from, matching the issue mock-up.
   */
  it("places the New shipment title and required line above Ship from", function () {
    var html = readPublic("index.html");
    var rate = html.slice(html.indexOf('id="screen-rate"'), html.indexOf('id="screen-customs"'));
    assert.match(rate, /id="screen-rate"[^>]*>\s*<div class="screen-head">\s*<h1 class="md-typescale-headline-small">New shipment<\/h1>\s*<p class="support">Required unless marked optional\.<\/p>\s*<\/div>\s*<div class="group">\s*<p class="group-label">Ship from<\/p>/);
  });

  /**
   * Booked confirmation, locked headings, and group labels stay as they were.
   */
  it("keeps booked confirmation, locked headings, and group labels", function () {
    var html = readPublic("index.html");
    assert.match(html, /id="booked-title">Shipment booked</);
    assert.match(html, /<h1 class="md-typescale-headline-small booked-title-row">/);
    assert.match(html, /<h2 class="md-typescale-title-medium">API log is locked<\/h2>/);
    assert.match(html, /<h2 class="md-typescale-title-medium">Visitor count is locked<\/h2>/);
    assert.match(html, /<p class="group-label">Ship from<\/p>/);
    assert.match(html, /<p class="group-label">Ship-from addresses<\/p>/);
  });

  /**
   * Restored h1 titles name the screens. Replacement section aria-labels and issue 49 focus helpers stay gone.
   */
  it("does not duplicate accessible names or keep issue 49 focus helpers", function () {
    var html = readPublic("index.html");
    var js = readPublic("js/app.js");
    assert.doesNotMatch(html, /id="screen-login"[^>]*aria-label=/);
    assert.doesNotMatch(html, /id="screen-2fa"[^>]*aria-label=/);
    assert.doesNotMatch(html, /id="screen-rate"[^>]*aria-label=/);
    assert.doesNotMatch(html, /id="screen-customs"[^>]*aria-label=/);
    assert.doesNotMatch(html, /id="screen-rates"[^>]*aria-label=/);
    assert.doesNotMatch(html, /id="screen-booking"[^>]*aria-label=/);
    assert.doesNotMatch(html, /id="screen-settings"[^>]*aria-label=/);
    assert.doesNotMatch(html, /id="screen-log"[^>]*aria-label=/);
    assert.doesNotMatch(html, /id="screen-visitors"[^>]*aria-label=/);
    assert.doesNotMatch(html, /id="screen-rate"[^>]*tabindex="-1"/);
    assert.doesNotMatch(html, /id="screen-settings"[^>]*tabindex="-1"/);
    assert.doesNotMatch(js, /function screenFocusWasLost/);
    assert.doesNotMatch(js, /function focusVisibleScreen/);
  });

  /**
   * Screen-head gap and heading type scale match the pre-removal rhythm.
   */
  it("keeps pre-removal screen-head spacing and type scale", function () {
    var css = readPublic("css/app.css");
    var theme = readPublic("css/theme.css");
    assert.match(css, /\.screen-head \{[\s\S]*gap: var\(--space-2\);/);
    assert.match(css, /\.screen \{[\s\S]*gap: var\(--space-5\);/);
    assert.match(css, /padding: var\(--space-5\) 0 var\(--space-6\);/);
    assert.match(css, /\.screen-head h1,[\s\S]*margin: 0;/);
    assert.match(theme, /--type-headline: 24px;/);
    assert.match(theme, /--type-support: 12px;/);
    assert.match(theme, /h1 \{[\s\S]*margin: 0;/);
    assert.doesNotMatch(css, /\.screen-head:not\(:has\(:not\(\[hidden\]\)\)\)/);
    assert.doesNotMatch(css, /\.screen:focus \{\s*outline: none;/);
  });
});

/**
 * Issue 55: New shipment on the label page wipes destination data for reentry.
 */
describe("label page new shipment wipe", function () {
  /**
   * Reads a public UI file as UTF-8 text.
   */
  function readPublic(rel) {
    return fs.readFileSync(path.join(__dirname, "../pb_public", rel), "utf8");
  }

  /**
   * The booked New shipment button wipes destination, paste, boxes, rates, and booking.
   * Ship-from and Settings stay. The app-bar New shipment action still keeps the form.
   */
  it("wipes destination paste boxes rates and booking from the label page", function () {
    var js = readPublic("js/app.js");
    var html = readPublic("index.html");
    assert.match(html, /<md-outlined-button id="new-shipment" type="button">New shipment<\/md-outlined-button>/);
    assert.match(js, /document\.getElementById\("new-shipment"\)\.addEventListener\("click", newShipment\)/);
    assert.match(js, /function newShipment\(\) \{\s*wipingForm = true;\s*clearDestinationFields\(\);\s*clearPasteAddress\(\);\s*clearBoxes\(\);\s*clearRatesAndBooking\(\);\s*rememberFormWipe\(\);/);
    assert.match(js, /function clearDestinationFields\(\)/);
    assert.match(js, /"to-name"/);
    assert.match(js, /"to-company"/);
    assert.match(js, /"to-address"/);
    assert.match(js, /"to-city"/);
    assert.match(js, /"to-province"/);
    assert.match(js, /"to-postal"/);
    assert.match(js, /"to-phone"/);
    assert.match(js, /"to-email"/);
    assert.match(js, /setFieldValue\("to-country", "CA"\)/);
    assert.match(js, /function clearPasteAddress\(\) \{[\s\S]*setFieldValue\("to-paste", ""\)/);
    assert.match(js, /state\.destParse = \{ applied: false, handEdited: \{\}, applying: false \}/);
    assert.match(js, /function clearBoxes\(\) \{\s*state\.boxes = \[defaultBox\(\)\];/);
    assert.match(js, /function clearRatesAndBooking\(\) \{[\s\S]*forgetShipment\(\);/);
    assert.match(js, /setFieldValue\("copies", "1"\)/);
    assert.match(js, /function clearLabelPreview\(\)/);
    assert.match(js, /function focusFirstAddressField\(\) \{[\s\S]*getElementById\("to-name"\)/);
    assert.match(js, /showScreen\("rate"\);\s*focusFirstAddressField\(\);/);
    var destClear = js.match(/function clearDestinationFields\(\) \{[\s\S]*?\n\}/);
    var startNew = js.match(/function newShipment\(\) \{[\s\S]*?\n\}/);
    assert.ok(destClear);
    assert.ok(startNew);
    assert.doesNotMatch(destClear[0], /from-select/);
    assert.doesNotMatch(startNew[0], /fillAddressSelect/);
    assert.doesNotMatch(startNew[0], /fillSettingsForm/);
    assert.match(js, /function openRate\(\) \{\s*showScreen\("rate"\);/);
  });

  /**
   * Refresh and Back re-apply the wipe from sessionStorage. A leftover shipment
   * hash does not resume the label page after that wipe.
   */
  it("keeps wiped address data from returning on refresh or Back", function () {
    var js = readPublic("js/app.js");
    assert.match(js, /var FORM_WIPE_KEY = "quip.formWiped"/);
    assert.match(js, /sessionStorage\.setItem\(FORM_WIPE_KEY, "1"\)/);
    assert.match(js, /if \(resumeId && !formWasWiped\(\)\)/);
    assert.match(js, /if \(formWasWiped\(\)\) \{\s*applyWipedShipmentForm\(\);/);
    assert.match(js, /window\.addEventListener\("pageshow", onPageShow\)/);
    assert.match(js, /if \(!event\.persisted \|\| !formWasWiped\(\)\)/);
    assert.match(js, /function pollShipment\(id, attempt\) \{\s*if \(storedShipmentId\(\) !== id\)/);
    assert.match(js, /history\.replaceState\(null, "", window\.location\.pathname \+ window\.location\.search\)/);
  });

  /**
   * Every wipe helper carries a comment, matching the issue comment rule.
   */
  it("comments every wipe helper changed for the label page reset", function () {
    var js = readPublic("js/app.js");
    [
      "clearDestinationFields",
      "clearPasteAddress",
      "clearBoxes",
      "clearRatesAndBooking",
      "clearLabelPreview",
      "rememberFormWipe",
      "formWasWiped",
      "forgetFormWipe",
      "applyWipedShipmentForm",
      "focusFirstAddressField",
      "newShipment",
      "afterVerified",
      "pollShipment",
      "bindWipedFormInput",
      "bindWipedFormRestore",
      "bindUi",
      "renderBoxes",
    ].forEach(function (name) {
      var pattern = new RegExp("/\\*\\*[\\s\\S]*?\\*/\\s*function " + name + "\\(");
      assert.match(js, pattern);
    });
  });
});
