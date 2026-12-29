/**
 * Field validation helpers for Quip forms.
 * Browser: window.QuipFormValidate. Node tests: module.exports.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.QuipFormValidate = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  /**
   * Returns true when the value is blank after trim.
   */
  function isBlank(value) {
    return !String(value == null ? "" : value).trim();
  }

  /**
   * Returns a postal-code error for the destination country, or empty when valid.
   * Canadian codes use the H2Y 2M4 example. US codes use a five-digit ZIP.
   */
  function postalError(value, country) {
    var text = String(value == null ? "" : value).trim();
    var code = String(country || "CA").trim().toUpperCase();
    if (!text) {
      if (code === "US") {
        return "Enter a ZIP code like 14201.";
      }
      return "Enter a postal code like H2Y 2M4.";
    }
    if (code === "CA" && !/^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ ]?\d[ABCEGHJ-NPRSTV-Z]\d$/i.test(text)) {
      return "Enter a postal code like H2Y 2M4.";
    }
    if (code === "US" && !/^\d{5}(-\d{4})?$/.test(text)) {
      return "Enter a ZIP code like 14201.";
    }
    return "";
  }

  /**
   * Filters ISO country pairs by name or two-letter code.
   */
  function filterCountries(pairs, query) {
    var needle = String(query == null ? "" : query).trim().toLowerCase();
    if (!needle) {
      return (pairs || []).slice();
    }
    return (pairs || []).filter(function (pair) {
      var code = String(pair[0] || "").toLowerCase();
      var name = String(pair[1] || "").toLowerCase();
      return code.indexOf(needle) !== -1 || name.indexOf(needle) !== -1;
    });
  }

  /**
   * Finds a country pair by code.
   */
  function countryByCode(pairs, code) {
    var want = String(code || "").trim().toUpperCase();
    var list = pairs || [];
    for (var i = 0; i < list.length; i++) {
      if (String(list[i][0]).toUpperCase() === want) {
        return list[i];
      }
    }
    return null;
  }

  /**
   * Finds a country pair by exact name or code.
   */
  function countryByQuery(pairs, query) {
    var needle = String(query == null ? "" : query).trim().toLowerCase();
    var list = pairs || [];
    for (var i = 0; i < list.length; i++) {
      if (String(list[i][0]).toLowerCase() === needle || String(list[i][1]).toLowerCase() === needle) {
        return list[i];
      }
    }
    return null;
  }

  return {
    isBlank: isBlank,
    postalError: postalError,
    filterCountries: filterCountries,
    countryByCode: countryByCode,
    countryByQuery: countryByQuery,
  };
});
