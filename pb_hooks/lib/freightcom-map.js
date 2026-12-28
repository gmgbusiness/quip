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
 * Counts quantity-expanded packages and sums their weight in kg.
 */
function packageTotals(boxes) {
  var packages = expandPackages(boxes);
  var weightKg = 0;
  packages.forEach(function (item) {
    weightKg += Number(item.measurements.weight.value) || 0;
  });
  return { boxes: packages.length, weightKg: weightKg };
}

/**
 * Builds a Freightcom origin or destination object from a Quip address.
 * Recipient name, company, phone, and email come from the address, never from the city.
 */
function party(address, extras) {
  extras = extras || {};
  address = address || {};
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
  if (address.locationType === "limited") {
    body.tailgate_required = true;
  }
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
  // Freightcom Destination requires ready_at/ready_until as receiver hours, not pickup.
  if (extras.readyAt) {
    body.ready_at = extras.readyAt;
  }
  if (extras.readyUntil) {
    body.ready_until = extras.readyUntil;
  }
  return body;
}

/**
 * Builds customs_data products from the wireframe customs form.
 * CPSC, EU product IDs, and HTS validation fields are omitted on purpose.
 */
function customsProducts(products) {
  return (products || []).map(function (product) {
    var value = customs.parseUnitValue(product.unitValue);
    return {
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
  });
}

/**
 * Returns an error when an international quote is missing origin or destination email.
 * Freightcom 2.6.1 requires at least one email on both ends. No placeholder is substituted.
 */
function internationalEmailError(quote) {
  quote = quote || {};
  if (!customs.needsCustoms(quote.to && quote.to.country)) {
    return "";
  }
  var fromEmail = quote.from && String(quote.from.email || "").trim();
  var toEmail = quote.to && String(quote.to.email || "").trim();
  if (!fromEmail || !toEmail) {
    return "International shipments need an email on both the ship-from address and the destination.";
  }
  return "";
}

/**
 * Builds a POST /rate body from the Quip quote form.
 * expected_ship_date is today's date in America/Toronto, not the container UTC date.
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
      readyAt: { hour: 9, minute: 0 },
      readyUntil: { hour: 17, minute: 0 },
    }),
    expected_ship_date: logline.torontoDate(),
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
 * Builds a stable Freightcom unique_id from the browser booking attempt id.
 */
function uniqueIdFromAttempt(attemptId) {
  var id = String(attemptId || "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 120);
  if (!id) {
    throw new Error("Booking attempt id is required");
  }
  return "quip-" + id;
}

/**
 * Builds a POST /shipment body from a selected rate and booking form.
 * unique_id is derived from the client booking attempt id so a retry reuses it.
 */
function shipmentRequest(quote, booking, rate) {
  booking = booking || {};
  var rateBody = rateRequest(quote);
  var body = {
    unique_id: uniqueIdFromAttempt(booking.attemptId),
    payment_method_id: booking.paymentMethodId,
    service_id: rate.serviceId,
    details: rateBody.details,
  };
  if (booking.orderReference) {
    body.details.reference_codes = [booking.orderReference];
  }
  // Freightcom Customer API 2.12.0 does not put ready_at/ready_until on origin.
  // Courier pickup uses pickup_details; LTL uses dispatch_details. Destination
  // ready_at/ready_until stay as the required receiver hours.
  if (booking.pickup === "pickup") {
    var window = {
      date: logline.torontoDate(),
      ready_at: parseHour(booking.readyTime),
      ready_until: parseHour(booking.closingTime),
    };
    if (packagingType(quote.service) === "pallet") {
      body.dispatch_details = window;
    } else {
      body.pickup_details = window;
    }
  } else if (packagingType(quote.service) !== "pallet") {
    body.pickup_details = { pre_scheduled_pickup: true };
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
  packageTotals: packageTotals,
  party: party,
  customsProducts: customsProducts,
  internationalEmailError: internationalEmailError,
  rateRequest: rateRequest,
  uniqueIdFromAttempt: uniqueIdFromAttempt,
  shipmentRequest: shipmentRequest,
  parseHour: parseHour,
  normalizeRates: normalizeRates,
};
