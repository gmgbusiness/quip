/**
 * Light-only appearance helpers for Quip.
 * The app always paints light tokens. Stored quip-theme values are ignored and cleared.
 * Browser: window.QuipTheme. Node tests: module.exports.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.QuipTheme = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  /** localStorage key for the retired per-browser appearance preference. */
  var STORAGE_KEY = "quip-theme";
  /** Issue 20 light surface, used for theme-color. */
  var LIGHT_SURFACE = "#F2F4F3";

  /**
   * Resolves localStorage from the call or the browser global.
   */
  function resolveStorage(storage) {
    if (storage) {
      return storage;
    }
    if (typeof localStorage !== "undefined") {
      return localStorage;
    }
    return null;
  }

  /**
   * Clears any stored quip-theme value. Missing storage is ignored.
   */
  function clearStoredTheme(storage) {
    var store = resolveStorage(storage);
    try {
      if (store && typeof store.removeItem === "function") {
        store.removeItem(STORAGE_KEY);
      }
    } catch (err) {
      // Storage may be unavailable; the painted theme still stays light.
    }
  }

  /**
   * Forces light colour-scheme and theme-color on the document root.
   * OS prefers-color-scheme and any leftover data-theme value are ignored.
   */
  function forceLight(env) {
    var options = env || {};
    var doc = options.document || (typeof document !== "undefined" ? document : null);
    if (!doc || !doc.documentElement) {
      return "light";
    }
    doc.documentElement.setAttribute("data-theme", "light");
    doc.documentElement.style.colorScheme = "light";
    var meta = doc.querySelector ? doc.querySelector('meta[name="theme-color"]') : null;
    if (meta) {
      meta.setAttribute("content", LIGHT_SURFACE);
    }
    return "light";
  }

  /**
   * Clears the retired preference and paints light. Used on boot after the head script.
   */
  function applyStoredTheme(env) {
    var options = env || {};
    clearStoredTheme(options.storage);
    return forceLight(options);
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    LIGHT_SURFACE: LIGHT_SURFACE,
    clearStoredTheme: clearStoredTheme,
    forceLight: forceLight,
    applyStoredTheme: applyStoredTheme,
  };
});
