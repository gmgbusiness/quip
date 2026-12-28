/**
 * Calls Google Places Autocomplete with a session token. Essentials only.
 */
function autocomplete(apiKey, input, sessionToken) {
  var url = "https://maps.googleapis.com/maps/api/place/autocomplete/json" +
    "?input=" + encodeURIComponent(input) +
    "&key=" + encodeURIComponent(apiKey) +
    "&sessiontoken=" + encodeURIComponent(sessionToken || "");
  var res = $http.send({ url: url, method: "GET", timeout: 20 });
  var json = res.json || {};
  var predictions = json.predictions || [];
  return predictions.map(function (item) {
    return { placeId: item.place_id, description: item.description };
  });
}

/**
 * Loads Place Details using Essentials address fields only.
 */
function details(apiKey, placeId, sessionToken) {
  var url = "https://maps.googleapis.com/maps/api/place/details/json" +
    "?place_id=" + encodeURIComponent(placeId) +
    "&fields=address_component,formatted_address" +
    "&key=" + encodeURIComponent(apiKey) +
    "&sessiontoken=" + encodeURIComponent(sessionToken || "");
  var res = $http.send({ url: url, method: "GET", timeout: 20 });
  var result = (res.json && res.json.result) || {};
  return parseAddress(result);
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
};
