/**
 * Returns true when Google Places status means the lookup itself failed.
 * ZERO_RESULTS is a successful empty search, not a degrade.
 */
function googleFailed(status) {
  var value = String(status || "");
  return value !== "" && value !== "OK" && value !== "ZERO_RESULTS";
}

/**
 * Calls Google Places Autocomplete with a session token. Essentials only.
 * A non-OK Google status is returned as a visible degrade, not an empty match list.
 */
function autocomplete(apiKey, input, sessionToken) {
  var url = "https://maps.googleapis.com/maps/api/place/autocomplete/json" +
    "?input=" + encodeURIComponent(input) +
    "&key=" + encodeURIComponent(apiKey) +
    "&sessiontoken=" + encodeURIComponent(sessionToken || "");
  var res = $http.send({ url: url, method: "GET", timeout: 20 });
  var json = res.json || {};
  if (googleFailed(json.status) || res.statusCode >= 400) {
    return {
      degraded: true,
      message: "Google Places lookup failed. Enter the address by hand.",
      predictions: [],
    };
  }
  var predictions = json.predictions || [];
  return {
    degraded: false,
    predictions: predictions.map(function (item) {
      return { placeId: item.place_id, description: item.description };
    }),
  };
}

/**
 * Loads Place Details using Essentials address fields only.
 * A non-OK Google status is returned as a visible degrade.
 */
function details(apiKey, placeId, sessionToken) {
  var url = "https://maps.googleapis.com/maps/api/place/details/json" +
    "?place_id=" + encodeURIComponent(placeId) +
    "&fields=address_component,formatted_address" +
    "&key=" + encodeURIComponent(apiKey) +
    "&sessiontoken=" + encodeURIComponent(sessionToken || "");
  var res = $http.send({ url: url, method: "GET", timeout: 20 });
  var json = res.json || {};
  if (googleFailed(json.status) || res.statusCode >= 400) {
    return {
      degraded: true,
      message: "Google Places lookup failed. Enter the address by hand.",
    };
  }
  var parsed = parseAddress(json.result || {});
  parsed.degraded = false;
  return parsed;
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
  googleFailed: googleFailed,
};
