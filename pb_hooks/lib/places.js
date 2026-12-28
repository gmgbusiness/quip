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
 * Maps Google address components onto Quip destination fields.
 */
function parseAddress(result) {
  var components = result.address_components || [];
  var out = {
    formatted: result.formatted_address || "",
    street: "",
    city: "",
    province: "",
    postalCode: "",
    country: "",
    unit: "",
  };
  var streetNumber = "";
  var route = "";
  components.forEach(function (component) {
    var types = component.types || [];
    if (types.indexOf("street_number") !== -1) {
      streetNumber = component.long_name;
    }
    if (types.indexOf("route") !== -1) {
      route = component.long_name;
    }
    if (types.indexOf("locality") !== -1) {
      out.city = component.long_name;
    }
    if (types.indexOf("administrative_area_level_1") !== -1) {
      out.province = component.short_name;
    }
    if (types.indexOf("postal_code") !== -1) {
      out.postalCode = component.long_name;
    }
    if (types.indexOf("country") !== -1) {
      out.country = component.short_name;
    }
    if (types.indexOf("subpremise") !== -1) {
      out.unit = component.long_name;
    }
  });
  out.street = (streetNumber + " " + route).trim();
  return out;
}

module.exports = {
  autocomplete: autocomplete,
  details: details,
  parseAddress: parseAddress,
  placesErrorMessage: placesErrorMessage,
};
