var pdf = require("./pdf.js");
var mapper = require("./freightcom-map.js");

/**
 * Recorded Freightcom-shaped responses used when QUIP_FREIGHTCOM_FIXTURES=1.
 * These are not live Freightcom rates.
 */
var FIXTURE_RATES = {
  status: { done: true },
  rates: [
    {
      service_id: "purolator.ground",
      service_name: "Purolator Ground",
      carrier_name: "Purolator",
      transit_time_days: 2,
      total: { value: "1842", currency: "CAD" },
    },
    {
      service_id: "ups.standard",
      service_name: "UPS Standard",
      carrier_name: "UPS",
      transit_time_days: 2,
      total: { value: "1907", currency: "CAD" },
    },
    {
      service_id: "fedex.ground",
      service_name: "FedEx Ground",
      carrier_name: "FedEx",
      transit_time_days: 3,
      total: { value: "2155", currency: "CAD" },
    },
    {
      service_id: "canadapost.expedited",
      service_name: "Canada Post Expedited Parcel",
      carrier_name: "Canada Post",
      transit_time_days: 3,
      total: { value: "2390", currency: "CAD" },
    },
  ],
};

var pending = {};

/**
 * Returns true when fixture mode is enabled by environment.
 */
function fixturesEnabled() {
  try {
    return String($os.getenv("QUIP_FREIGHTCOM_FIXTURES") || "") === "1";
  } catch (err) {
    return false;
  }
}

/**
 * Starts a fixture rate request. Postal code TIMEOUT never completes.
 */
function startRate(quote) {
  var id = "fixture-rate-" + Date.now();
  var postal = String((quote.to && quote.to.postalCode) || "").replace(/\s+/g, "").toUpperCase();
  pending[id] = {
    kind: "rate",
    timeout: postal === "TIMEOUT",
    polls: 0,
    quote: quote,
  };
  return { request_id: id, fixture: true };
}

/**
 * Polls a fixture rate request.
 */
function pollRate(id) {
  var job = pending[id];
  if (!job) {
    return { status: { done: true }, rates: [] };
  }
  job.polls += 1;
  if (job.timeout) {
    return { status: { done: false }, rates: [], fixture: true };
  }
  if (job.polls < 2) {
    return { status: { done: false }, rates: [], fixture: true };
  }
  return Object.assign({ fixture: true, request_id: id }, FIXTURE_RATES);
}

/**
 * Starts a fixture booking. Postal code FAILBOOK fails.
 */
function startShipment(quote, booking, rate) {
  var postal = String((quote.to && quote.to.postalCode) || "").replace(/\s+/g, "").toUpperCase();
  if (postal === "FAILBOOK") {
    return { error: true, message: "Fixture booking failure", fixture: true };
  }
  var unique = mapper.bookingUniqueId(booking || {});
  if (pending[unique] && pending[unique].kind === "shipment") {
    return { id: pending[unique].id, fixture: true };
  }
  var id = "fixture-ship-" + Date.now();
  pending[id] = {
    kind: "shipment",
    polls: 0,
    quote: quote,
    booking: booking,
    rate: rate,
    id: id,
  };
  pending[unique] = pending[id];
  return { id: id, fixture: true };
}

/**
 * Polls a fixture shipment until labels are ready.
 */
function pollShipment(id) {
  var job = pending[id];
  if (!job) {
    return { error: true, message: "Unknown fixture shipment" };
  }
  job.polls += 1;
  if (job.polls < 2) {
    return { status: "pending", fixture: true, id: id };
  }
  var packages = mapper.expandPackages((job.quote && job.quote.boxes) || []);
  var labelCount = Math.max(1, packages.length);
  var labels = [];
  var labelDocs = [];
  for (var i = 0; i < labelCount; i++) {
    labels.push({ format: "pdf", size: "a6", url: "fixture://label-" + (i + 1), padded: false });
    labelDocs.push({
      name: "label-" + (i + 1) + ".pdf",
      pdfBase64: pdf.toBase64(pdf.fixtureLabelPdf([
        "FIXTURE LABEL — not from Freightcom",
        (job.rate && job.rate.name) || "Carrier",
        "FC-FIXTURE-0042",
        "Box " + (i + 1),
      ])),
    });
  }
  var bolPdf = pdf.fixtureLabelPdf(["FIXTURE BOL — not from Freightcom", "FC-FIXTURE-0042"]);
  var customsPdf = pdf.fixtureLabelPdf(["FIXTURE CUSTOMS INVOICE", "FC-FIXTURE-0042"]);
  var international = job.quote && job.quote.to && String(job.quote.to.country || "CA").toUpperCase() !== "CA";
  return {
    fixture: true,
    id: id,
    status: "booked",
    shipment: {
      id: id,
      unique_id: "FC-FIXTURE-0042",
      primary_tracking_number: "FIXTURETRACK001",
      labels: labels,
      customs_invoice_url: international ? "fixture://customs" : "",
      bol_url: job.quote && job.quote.service === "pallet" ? "fixture://bol" : "",
      rate: {
        service_id: job.rate && job.rate.serviceId,
        service_name: job.rate && job.rate.name,
        total: { value: String(Math.round(Number((job.rate && job.rate.price) || 0) * 100)), currency: "CAD" },
      },
    },
    documents: {
      labels: labelDocs,
      bol: job.quote && job.quote.service === "pallet" ? { name: "bol.pdf", pdfBase64: pdf.toBase64(bolPdf) } : null,
      customs: international ? { name: "customs.pdf", pdfBase64: pdf.toBase64(customsPdf) } : null,
    },
  };
}

/**
 * Fixture payment methods for the booking screen.
 */
function paymentMethods() {
  return [
    { id: "fixture-card", type: "credit-card", label: "Card on file .... 4242" },
    { id: "fixture-terms", type: "net-terms", label: "Net Terms" },
  ];
}

module.exports = {
  fixturesEnabled: fixturesEnabled,
  startRate: startRate,
  pollRate: pollRate,
  startShipment: startShipment,
  pollShipment: pollShipment,
  paymentMethods: paymentMethods,
  FIXTURE_RATES: FIXTURE_RATES,
};
