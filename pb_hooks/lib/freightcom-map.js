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
 * Canadian postal code after spaces are removed: A1A1A1 with Canada Post letter rules.
 */
var CA_POSTAL_COMPACT = /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/i;

/**
 * Canadian province and territory names and codes mapped to the two-letter code.
 */
var CA_REGIONS = {
  NL: "NL",
  PE: "PE",
  NS: "NS",
  NB: "NB",
  QC: "QC",
  PQ: "QC",
  ON: "ON",
  MB: "MB",
  SK: "SK",
  AB: "AB",
  BC: "BC",
  YT: "YT",
  NT: "NT",
  NU: "NU",
  NEWFOUNDLAND: "NL",
  "NEWFOUNDLAND AND LABRADOR": "NL",
  "PRINCE EDWARD ISLAND": "PE",
  "NOVA SCOTIA": "NS",
  "NEW BRUNSWICK": "NB",
  QUEBEC: "QC",
  ONTARIO: "ON",
  MANITOBA: "MB",
  SASKATCHEWAN: "SK",
  ALBERTA: "AB",
  "BRITISH COLUMBIA": "BC",
  YUKON: "YT",
  "YUKON TERRITORY": "YT",
  "NORTHWEST TERRITORIES": "NT",
  NUNAVUT: "NU",
};

/**
 * US state and DC names and codes mapped to the two-letter code.
 */
var US_REGIONS = {
  AL: "AL", AK: "AK", AZ: "AZ", AR: "AR", CA: "CA", CO: "CO", CT: "CT", DE: "DE",
  DC: "DC", FL: "FL", GA: "GA", HI: "HI", ID: "ID", IL: "IL", IN: "IN", IA: "IA",
  KS: "KS", KY: "KY", LA: "LA", ME: "ME", MD: "MD", MA: "MA", MI: "MI", MN: "MN",
  MS: "MS", MO: "MO", MT: "MT", NE: "NE", NV: "NV", NH: "NH", NJ: "NJ", NM: "NM",
  NY: "NY", NC: "NC", ND: "ND", OH: "OH", OK: "OK", OR: "OR", PA: "PA", RI: "RI",
  SC: "SC", SD: "SD", TN: "TN", TX: "TX", UT: "UT", VT: "VT", VA: "VA", WA: "WA",
  WV: "WV", WI: "WI", WY: "WY",
  ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA",
  COLORADO: "CO", CONNECTICUT: "CT", DELAWARE: "DE", "DISTRICT OF COLUMBIA": "DC",
  FLORIDA: "FL", GEORGIA: "GA", HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL",
  INDIANA: "IN", IOWA: "IA", KANSAS: "KS", KENTUCKY: "KY", LOUISIANA: "LA",
  MAINE: "ME", MARYLAND: "MD", MASSACHUSETTS: "MA", MICHIGAN: "MI", MINNESOTA: "MN",
  MISSISSIPPI: "MS", MISSOURI: "MO", MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV",
  "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY",
  "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", OHIO: "OH", OKLAHOMA: "OK",
  OREGON: "OR", PENNSYLVANIA: "PA", "RHODE ISLAND": "RI", "SOUTH CAROLINA": "SC",
  "SOUTH DAKOTA": "SD", TENNESSEE: "TN", TEXAS: "TX", UTAH: "UT", VERMONT: "VT",
  VIRGINIA: "VA", WASHINGTON: "WA", "WEST VIRGINIA": "WV", WISCONSIN: "WI",
  WYOMING: "WY",
};

/**
 * Trims leading and trailing whitespace from a payload string field.
 */
function trimField(value) {
  return String(value == null ? "" : value).trim();
}

/**
 * Folds a region token for table lookup: trim, uppercase, and drop accents.
 */
function foldRegion(value) {
  return trimField(value)
    .toUpperCase()
    .replace(/[ÀÁÂÃÄÅ]/g, "A")
    .replace(/[ÈÉÊË]/g, "E")
    .replace(/[ÌÍÎÏ]/g, "I")
    .replace(/[ÒÓÔÕÖ]/g, "O")
    .replace(/[ÙÚÛÜ]/g, "U")
    .replace(/Ç/g, "C")
    .replace(/\s+/g, " ");
}

/**
 * Returns true when the two-letter token is a Canadian province or US state code.
 */
function isRegionCode(value) {
  var code = foldRegion(value);
  return !!(CA_REGIONS[code] || US_REGIONS[code]);
}

/**
 * Maps a CA province or US state name or code to the two-letter code.
 * Other countries keep the trimmed region as entered.
 */
function regionCode(value, country) {
  var trimmed = trimField(value);
  if (!trimmed) {
    return "";
  }
  var countryCode = trimField(country || "CA").toUpperCase();
  var folded = foldRegion(trimmed);
  if (countryCode === "US") {
    return US_REGIONS[folded] || (folded.length === 2 ? folded : trimmed);
  }
  if (countryCode === "CA") {
    return CA_REGIONS[folded] || (folded.length === 2 ? folded : trimmed);
  }
  return trimmed;
}

/**
 * Strips a trailing ", XX" or ", Province" suffix that Places or autofill wrote into city.
 * Returns the city and any region code recovered from that suffix.
 */
function splitCityRegion(city) {
  var trimmed = trimField(city);
  var match = trimmed.match(/^(.*),\s*([^,]+)$/);
  if (!match) {
    return { city: trimmed, region: "" };
  }
  var head = trimField(match[1]);
  var tail = trimField(match[2]);
  if (!head || !tail) {
    return { city: trimmed, region: "" };
  }
  var folded = foldRegion(tail);
  var recovered = CA_REGIONS[folded] || US_REGIONS[folded] || "";
  if (!recovered && folded.length === 2 && isRegionCode(folded)) {
    recovered = folded;
  }
  if (!recovered) {
    return { city: trimmed, region: "" };
  }
  return { city: head, region: recovered };
}

/**
 * Normalises a postal code for the Freightcom payload.
 * Canadian codes become A1A 1A1 uppercase. US ZIP and ZIP+4 stay as entered after trim.
 */
function normalisePostalCode(value, country) {
  var trimmed = trimField(value);
  var countryCode = trimField(country || "CA").toUpperCase();
  if (countryCode === "CA") {
    var compact = trimmed.replace(/\s+/g, "").toUpperCase();
    if (CA_POSTAL_COMPACT.test(compact)) {
      return compact.slice(0, 3) + " " + compact.slice(3);
    }
    return compact || trimmed;
  }
  return trimmed;
}

/**
 * Normalises origin or destination address fields for rate, book, and pickup payloads.
 * Trims every string, strips a city province suffix, maps region to a two-letter code,
 * and formats the postal code. Origin and destination use this same function.
 */
function normalisePartyAddress(address) {
  address = address || {};
  var country = trimField(address.country || "CA").toUpperCase() || "CA";
  var split = splitCityRegion(address.city);
  var region = regionCode(address.province, country);
  if (!region && split.region) {
    region = split.region;
  }
  return {
    street: trimField(address.street),
    unit: trimField(address.unit),
    city: split.city,
    province: region,
    country: country,
    postalCode: normalisePostalCode(address.postalCode, country),
    name: trimField(address.name),
    company: trimField(address.company),
    label: trimField(address.label),
    phone: trimField(address.phone),
    email: trimField(address.email),
    locationType: address.locationType,
  };
}

/**
 * Builds a Freightcom origin or destination object from a Quip address.
 * Address fields are normalised here so rate, book, and pickup send the same clean shape.
 */
function party(address, extras) {
  extras = extras || {};
  address = normalisePartyAddress(address);
  var emails = [];
  if (address.email) {
    emails.push(address.email);
  }
  var extraEmail = trimField(extras.email);
  if (extraEmail && emails.indexOf(extraEmail) === -1) {
    emails.push(extraEmail);
  }
  var body = {
    name: address.company || address.name || address.label || "Shipper",
    address: {
      address_line_1: address.street || "",
      address_line_2: address.unit || "",
      city: address.city || "",
      region: address.province || "",
      country: address.country,
      postal_code: address.postalCode || "",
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
  normalisePartyAddress: normalisePartyAddress,
  regionCode: regionCode,
  splitCityRegion: splitCityRegion,
  normalisePostalCode: normalisePostalCode,
};
