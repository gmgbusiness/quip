var apilog = require("./apilog.js");

/**
 * Calls Google Places Autocomplete with a session token. Essentials only.
 * A non-OK Google status is returned as an error so the UI can degrade visibly.
 * The diagnostic log stores the URL with the key redacted.
 */
function autocomplete(apiKey, input, sessionToken) {
  var url = "https://maps.googleapis.com/maps/api/place/autocomplete/json" +
    "?input=" + encodeURIComponent(input) +
    "&key=" + encodeURIComponent(apiKey) +
    "&sessiontoken=" + encodeURIComponent(sessionToken || "");
  return placesGet(apiKey, url, "GET", "/maps/api/place/autocomplete/json", {
    input: input,
    sessiontoken: sessionToken || "",
  }, function (res, json) {
    var status = String(json.status || "");
    if (status && status !== "OK" && status !== "ZERO_RESULTS") {
      return {
        error: true,
        status: status,
        message: placesErrorMessage(status),
        predictions: [],
      };
    }
    var predictions = json.predictions || [];
    return {
      error: false,
      status: status || "OK",
      predictions: predictions.map(function (item) {
        return { placeId: item.place_id, description: item.description };
      }),
    };
  });
}

/**
 * Loads Place Details using Essentials address fields only.
 * The diagnostic log stores the URL with the key redacted.
 */
function details(apiKey, placeId, sessionToken) {
  var url = "https://maps.googleapis.com/maps/api/place/details/json" +
    "?place_id=" + encodeURIComponent(placeId) +
    "&fields=address_component,formatted_address" +
    "&key=" + encodeURIComponent(apiKey) +
    "&sessiontoken=" + encodeURIComponent(sessionToken || "");
  return placesGet(apiKey, url, "GET", "/maps/api/place/details/json", {
    place_id: placeId,
    fields: "address_component,formatted_address",
    sessiontoken: sessionToken || "",
  }, function (res, json) {
    var status = String(json.status || "");
    if (status && status !== "OK") {
      return {
        error: true,
        status: status,
        message: placesErrorMessage(status),
      };
    }
    var parsed = parseAddress(json.result || {});
    parsed.error = false;
    parsed.status = status || "OK";
    return parsed;
  });
}

/**
 * Sends one Places GET, logs the redacted request and the raw response, then maps it.
 * Transport errors are logged as raised and rethrown.
 */
function placesGet(apiKey, url, method, endpoint, request, mapResult) {
  var started = Date.now();
  var secrets = apiKey ? [apiKey] : [];
  var res;
  try {
    res = $http.send({ url: url, method: method, timeout: 20 });
  } catch (err) {
    apilog.recordCall({
      kind: "places",
      method: method,
      endpoint: endpoint,
      url: url,
      request: request,
      status: null,
      response: null,
      elapsedMs: Date.now() - started,
      error: String(err && err.message ? err.message : err),
      secrets: secrets,
    });
    throw err;
  }
  var json = {};
  try {
    json = res.json || {};
  } catch (parseErr) {
    json = {};
  }
  var mapped = mapResult(res, json);
  apilog.recordCall({
    kind: "places",
    method: method,
    endpoint: endpoint,
    url: url,
    request: request,
    status: res.statusCode,
    response: apilog.loggableBody(res.body, json, secrets),
    elapsedMs: Date.now() - started,
    error: mapped && mapped.error ? (mapped.message || mapped.status) : null,
    secrets: secrets,
  });
  return mapped;
}

/**
 * Turns a Google Places status into a visible degrade message.
 */
function placesErrorMessage(status) {
  if (status === "REQUEST_DENIED") {
    return "Google Places rejected the key. Check the key and that it is restricted by IP, not HTTP referrer.";
  }
  if (status === "OVER_QUERY_LIMIT") {
    return "Google Places quota is exhausted. Enter the address by hand, and set a quota cap in Google Cloud.";
  }
  return "Google Places is unavailable (" + status + "). Enter the address by hand.";
}

/**
 * Known two-letter Canadian province and US state codes.
 * Used only to strip a Places city value written as "City, XX".
 */
var REGION_CODES = {
  NL: true, PE: true, NS: true, NB: true, QC: true, ON: true, MB: true, SK: true,
  AB: true, BC: true, YT: true, NT: true, NU: true,
  AL: true, AK: true, AZ: true, AR: true, CA: true, CO: true, CT: true, DE: true,
  DC: true, FL: true, GA: true, HI: true, ID: true, IL: true, IN: true, IA: true,
  KS: true, KY: true, LA: true, ME: true, MD: true, MA: true, MI: true, MN: true,
  MS: true, MO: true, MT: true, NE: true, NV: true, NH: true, NJ: true, NM: true,
  NY: true, NC: true, ND: true, OH: true, OK: true, OR: true, PA: true, RI: true,
  SC: true, SD: true, TN: true, TX: true, UT: true, VT: true, VA: true, WA: true,
  WV: true, WI: true, WY: true,
};

/**
 * Trims a Places address field.
 */
function trimPlaceField(value) {
  return String(value == null ? "" : value).trim();
}

/**
 * Maps a Places city into the city field.
 * Google locality is usually "Montreal"; some results and autofill write "Montreal, QC".
 * The city field keeps the city only. A recovered two-letter suffix is returned for province.
 */
function cityFromPlaces(value) {
  var trimmed = trimPlaceField(value);
  var match = trimmed.match(/^(.*),\s*([A-Za-z]{2})\s*$/);
  if (!match) {
    return { city: trimmed, region: "" };
  }
  var head = trimPlaceField(match[1]);
  var code = match[2].toUpperCase();
  if (!head || !REGION_CODES[code]) {
    return { city: trimmed, region: "" };
  }
  return { city: head, region: code };
}

/**
 * Maps Google address components onto Quip destination fields.
 * City is mapped on its own: a trailing ", XX" province suffix is stripped here
 * so the city field never stores "Montreal, QC".
 */
function parseAddress(result) {
  var components = result.address_components || [];
  var out = {
    formatted: trimPlaceField(result.formatted_address),
    street: "",
    city: "",
    province: "",
    postalCode: "",
    country: "",
    unit: "",
  };
  var streetNumber = "";
  var route = "";
  var cityRegion = "";
  components.forEach(function (component) {
    var types = component.types || [];
    if (types.indexOf("street_number") !== -1) {
      streetNumber = trimPlaceField(component.long_name);
    }
    if (types.indexOf("route") !== -1) {
      route = trimPlaceField(component.long_name);
    }
    if (types.indexOf("locality") !== -1) {
      var mappedCity = cityFromPlaces(component.long_name);
      out.city = mappedCity.city;
      cityRegion = mappedCity.region;
    }
    if (types.indexOf("administrative_area_level_1") !== -1) {
      var province = trimPlaceField(component.short_name);
      out.province = province.length === 2 ? province.toUpperCase() : province;
    }
    if (types.indexOf("postal_code") !== -1) {
      out.postalCode = trimPlaceField(component.long_name);
    }
    if (types.indexOf("country") !== -1) {
      out.country = trimPlaceField(component.short_name).toUpperCase();
    }
    if (types.indexOf("subpremise") !== -1) {
      out.unit = trimPlaceField(component.long_name);
    }
  });
  if (!out.province && cityRegion) {
    out.province = cityRegion;
  }
  out.street = (streetNumber + " " + route).trim();
  return out;
}

module.exports = {
  autocomplete: autocomplete,
  details: details,
  parseAddress: parseAddress,
  cityFromPlaces: cityFromPlaces,
  placesErrorMessage: placesErrorMessage,
};
