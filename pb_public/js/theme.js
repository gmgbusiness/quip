/**
 * Appearance preference helpers for Quip.
 * Dark and Light override the operating system. System follows prefers-color-scheme.
 * Browser: window.QuipTheme. Node tests: module.exports.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.QuipTheme = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  /** localStorage key for the per-browser appearance preference. */
  var STORAGE_KEY = "quip-theme";
  /** Issue 20 light surface, used for theme-color in light mode. */
  var LIGHT_SURFACE = "#F2F4F3";
  /** Issue 20 dark surface, used for theme-color in dark mode. */
  var DARK_SURFACE = "#302B27";

  /**
   * Returns true when the value is one of the three stored appearance choices.
   */
  function isThemeChoice(value) {
    return value === "dark" || value === "light" || value === "system";
  }

  /**
   * Reads the stored appearance preference, defaulting to system.
   * Invalid or missing values fall back to System.
   */
  function storedTheme(storage) {
    var store = storage;
    if (!store && typeof localStorage !== "undefined") {
      store = localStorage;
    }
    var value = "";
    try {
      value = store ? store.getItem(STORAGE_KEY) : "";
    } catch (err) {
      value = "";
    }
    return isThemeChoice(value) ? value : "system";
  }

  /**
   * Returns true when the operating system currently prefers a dark colour scheme.
   */
  function osPrefersDark(media) {
    var query = media;
    if (!query && typeof matchMedia === "function") {
      query = matchMedia("(prefers-color-scheme: dark)");
    }
    return !!(query && query.matches);
  }

  /**
   * Resolves the painted mode from the stored preference and the OS setting.
   * Dark and Light ignore the OS. System follows it.
   */
  function effectiveTheme(preference, osDark) {
    if (preference === "dark" || preference === "light") {
      return preference;
    }
    return osDark ? "dark" : "light";
  }

  /**
   * Returns the issue 20 surface colour for the effective mode.
   */
  function surfaceFor(effective) {
    return effective === "dark" ? DARK_SURFACE : LIGHT_SURFACE;
  }

  /**
   * Updates color-scheme and theme-color so browser chrome matches the painted mode.
   */
  function syncThemeChrome(preference, env) {
    var options = env || {};
    var doc = options.document || (typeof document !== "undefined" ? document : null);
    if (!doc || !doc.documentElement) {
      return effectiveTheme(preference, false);
    }
    var osDark = options.osDark;
    if (osDark == null) {
      osDark = osPrefersDark(options.media);
    }
    var effective = effectiveTheme(preference, osDark);
    doc.documentElement.style.colorScheme = effective;
    var meta = doc.querySelector ? doc.querySelector('meta[name="theme-color"]') : null;
    if (meta) {
      meta.setAttribute("content", surfaceFor(effective));
    }
    return effective;
  }

  /**
   * Applies an appearance preference to the document root and persists it.
   * Invalid values fall back to System. Does not touch other Settings fields.
   */
  function applyTheme(value, env) {
    var options = env || {};
    var preference = isThemeChoice(value) ? value : "system";
    var doc = options.document || (typeof document !== "undefined" ? document : null);
    var store = options.storage;
    if (!store && typeof localStorage !== "undefined") {
      store = localStorage;
    }
    if (doc && doc.documentElement) {
      doc.documentElement.setAttribute("data-theme", preference);
    }
    try {
      if (store) {
        store.setItem(STORAGE_KEY, preference);
      }
    } catch (err) {
      // Storage may be unavailable; the painted theme still applies for this session.
    }
    syncThemeChrome(preference, options);
    return preference;
  }

  /**
   * Reads storage, paints the preference, and returns the choice that was applied.
   */
  function applyStoredTheme(env) {
    var options = env || {};
    return applyTheme(storedTheme(options.storage), options);
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    LIGHT_SURFACE: LIGHT_SURFACE,
    DARK_SURFACE: DARK_SURFACE,
    isThemeChoice: isThemeChoice,
    storedTheme: storedTheme,
    osPrefersDark: osPrefersDark,
    effectiveTheme: effectiveTheme,
    surfaceFor: surfaceFor,
    syncThemeChrome: syncThemeChrome,
    applyTheme: applyTheme,
    applyStoredTheme: applyStoredTheme,
  };
});
