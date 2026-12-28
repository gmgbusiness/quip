var customs = require("./customs.js");
var logline = require("./logline.js");

/**
 * Maps Quip service chips to Freightcom packaging_type values.
 */
function packagingType(service) {
  if (service === "pak") {
    return "courier-pak";
  }
  if (service === "pallet") {
    return "pallet";
  }
  return "package";
}

/**
 * Expands boxes by quantity into Freightcom measurement objects in kg and cm.
 * Pallet/LTL uses the same kg/cm fields as parcel.
 */
function expandPackages(boxes) {
  var out = [];
  (boxes || []).forEach(function (box) {
    var qty = Math.max(1, parseInt(box.quantity, 10) || 1);
    for (var i = 0; i < qty; i++) {
      out.push({
        measurements: {
          weight: { unit: "kg", value: Number(box.weightKg) },
          cuboid: {
            unit: "cm",
            l: Number(box.lengthCm),
            w: Number(box.widthCm),
            h: Number(box.heightCm),
          },
        },
        description: box.description || "Shipment",
      });
    }
  });
  return out;
}

/**
 * Builds a Freightcom origin or destination object from a Quip address.
 */
function party(address, extras) {
  extras = extras || {};
  var emails = [];
  if (address.email) {
    emails.push(address.email);
  }
  if (extras.email && emails.indexOf(extras.email) === -1) {
    emails.push(extras.email);
  }
  var body = {
    name: address.company || address.name || address.label || "Shipper",
    address: {
      address_line_1: address.street || "",
      address_line_2: address.unit || "",
      city: address.city || "",
      region: address.province || "",
      country: String(address.country || "CA").toUpperCase(),
      postal_code: String(address.postalCode || "").replace(/\s+/g, ""),
    },
    residential: address.locationType === "residential",
    contact_name: address.name || "",
    email_addresses: emails,
  };
  if (address.phone) {
    body.phone_number = { number: address.phone };
  }
  if (extras.signatureRequired === true) {
    body.signature_requirement = "required";
  } else if (extras.signatureRequired === false) {
    body.signature_requirement = "not-required";
  }
  // Deliver to post office switch is sent; office picker is out of this build.
  if (extras.deliverToPostOffice) {
    body.deliver_to_post_office = true;
  }
  return body;
}

/**
 * Builds customs_data products from the wireframe customs form plus SKU.
 * CPSC, EU product IDs, HTS validation, steel/aluminum/copper content,
 * auto-parts certification, and CUSMA file upload are omitted on purpose.
 */
function customsProducts(products) {
  return (products || []).map(function (product) {
    var value = customs.parseUnitValue(product.unitValue);
    var mapped = {
      product_name: product.description,
      description: product.description,
      hs_code: product.hsCode,
      country_of_origin: String(product.origin || "CA").toUpperCase(),
      num_units: Number(product.quantity) || 1,
      unit_price: {
        currency: value.currency,
        value: String(Math.round(value.amount * 100)),
      },
      fda_regulated: product.fdaRegulated ? "yes" : "no",
      cusma_included: !!product.cusmaAttached,
    };
    if (product.sku) {
      mapped.sku_code = String(product.sku);
    }
    return mapped;
  });
}

/**
 * Returns true when both ends of an international shipment have an email.
 */
function internationalEmailsReady(quote) {
  if (!customs.needsCustoms(quote && quote.to && quote.to.country)) {
    return true;
  }
  var fromEmail = quote.from && quote.from.email;
  var toEmail = quote.to && quote.to.email;
  return !!(fromEmail && toEmail);
}

/**
 * Builds a POST /rate body from the Quip quote form.
 */
function rateRequest(quote) {
  var packages = expandPackages(quote.boxes);
  var type = packagingType(quote.service);
  var props = {};
  if (type === "pallet") {
    props.pallet_type = "ltl";
    props.pallets = packages;
  } else if (type === "courier-pak") {
    props.courierpaks = packages.map(function (item) {
      return { measurements: { weight: item.measurements.weight }, description: item.description };
    });
  } else {
    props.packages = packages;
  }
  var details = {
    origin: party(quote.from),
    destination: party(quote.to, {
      signatureRequired: !!quote.signatureRequired,
      deliverToPostOffice: !!quote.deliverToPostOffice,
    }),
    expected_ship_date: logline.torontoDateParts(new Date()),
    packaging_type: type,
    packaging_properties: props,
  };
  if (customs.needsCustoms(quote.to && quote.to.country) && quote.customs) {
    details.customs_data = { products: customsProducts(quote.customs.products) };
    details.shipment_classification = quote.customs.classification || "B2B";
  }
  return { details: details };
}

/**
 * Builds a stable Freightcom unique_id from the client booking attempt.
 * A retry with the same attempt ID reuses the same unique_id.
 */
function bookingUniqueId(booking) {
  var attempt = booking && booking.attemptId ? String(booking.attemptId) : "";
  var cleaned = attempt.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  if (cleaned) {
    return "quip-" + cleaned;
  }
  return "quip-" + Date.now() + "-" + Math.floor(Math.random() * 100000);
}

/**
 * Builds a POST /shipment body from a selected rate and booking form.
 */
function shipmentRequest(quote, booking, rate) {
  var rateBody = rateRequest(quote);
  var body = {
    unique_id: bookingUniqueId(booking),
    payment_method_id: booking.paymentMethodId,
    service_id: rate.serviceId,
    details: rateBody.details,
  };
  if (booking.orderReference) {
    body.details.reference_codes = [booking.orderReference];
  }
  // Pickup window belongs on pickup_details / dispatch_details, not destination.
  // Freightcom schema: destination.ready_at is receiver hours; pickup is a separate object.
  // developer.freightcom.com field pages did not render; this mapping follows the
  // Customer API shipment_request schema used by public Freightcom integrations.
  if (booking.pickup === "pickup") {
    var window = {
      date: rateBody.details.expected_ship_date,
      ready_at: parseHour(booking.readyTime),
      ready_until: parseHour(booking.closingTime),
    };
    if (quote.service === "pallet") {
      body.dispatch_details = window;
    } else {
      body.pickup_details = {
        pre_scheduled_pickup: false,
        date: window.date,
        ready_at: window.ready_at,
        ready_until: window.ready_until,
        pickup_location: (quote.from && (quote.from.label || quote.from.street)) || "Shipping desk",
        contact_name: (quote.from && quote.from.name) || "",
      };
      if (quote.from && quote.from.phone) {
        body.pickup_details.contact_phone_number = { number: quote.from.phone };
      }
    }
  }
  if (booking.insurance && booking.declaredValue) {
    body.details.packaging_properties.insurance = {
      type: "carrier",
      total_cost: { currency: "CAD", value: String(Math.round(Number(booking.declaredValue) * 100)) },
    };
  }
  if (customs.needsCustoms(quote.to && quote.to.country) && quote.customs) {
    var ddp = quote.customs.duties !== "ddu";
    body.customs_invoice = {
      source: "details",
      broker: { use_carrier: quote.customs.broker === "carrier" },
      details: {
        tax_recipient: { type: ddp ? "shipper" : "receiver" },
        products: customsProducts(quote.customs.products),
      },
    };
    if (ddp && booking.paymentMethodId) {
      body.customs_and_duties_payment_method_id = booking.paymentMethodId;
    }
  }
  return body;
}

/**
 * Parses "14h" or "14:00" into Freightcom ready hour/minute.
 */
function parseHour(value) {
  var text = String(value || "14");
  var match = text.match(/(\d{1,2})/);
  var hour = match ? parseInt(match[1], 10) : 14;
  return { hour: hour, minute: 0 };
}

/**
 * Normalizes Freightcom rate objects into Quip rate cards.
 */
function normalizeRates(payload) {
  var rates = (payload && payload.rates) || [];
  return rates.map(function (rate) {
    var total = rate.total || {};
    var cents = Number(total.value || 0);
    return {
      serviceId: rate.service_id,
      name: rate.service_name || rate.carrier_name || rate.service_id,
      carrier: rate.carrier_name || "",
      transitDays: rate.transit_time_days || rate.transit_time || "",
      price: (cents / 100).toFixed(2),
      currency: total.currency || "CAD",
    };
  }).sort(function (a, b) {
    return Number(a.price) - Number(b.price);
  });
}

module.exports = {
  packagingType: packagingType,
  expandPackages: expandPackages,
  party: party,
  customsProducts: customsProducts,
  internationalEmailsReady: internationalEmailsReady,
  rateRequest: rateRequest,
  shipmentRequest: shipmentRequest,
  bookingUniqueId: bookingUniqueId,
  parseHour: parseHour,
  normalizeRates: normalizeRates,
};
