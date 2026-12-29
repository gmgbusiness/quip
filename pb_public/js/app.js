/**
 * Quip browser app. Talks to PocketBase /api/quip routes.
 * Material Web 2.0 components: https://material-web.dev/
 */

var TOKEN_KEY = "quip.token";
var SHIPMENT_KEY = "quip.shipmentId";
var FORM_WIPE_KEY = "quip.formWiped";
var wipingForm = false;
var POLL_MS = 1000;
var MAX_POLLS = 20;
/**
 * Destination structured fields wiped by New shipment from the label page.
 * Country is restored to Canada after the wipe. Ship-from is not in this list.
 */
var DEST_FIELD_IDS = [
  "to-name",
  "to-company",
  "to-phone",
  "to-email",
  "to-address",
  "to-unit",
  "to-postal",
  "to-city",
  "to-province",
];

var state = {
  token: sessionStorage.getItem(TOKEN_KEY) || "",
  screen: "rate",
  settings: null,
  addresses: [],
  boxes: [],
  products: [],
  locationType: "commercial",
  service: "parcel",
  duties: "ddp",
  pickup: "pickup",
  quote: null,
  rates: [],
  selectedRate: null,
  paymentMethod: null,
  paymentMethods: [],
  paymentLoading: false,
  bookingAttemptId: "",
  bookingInFlight: false,
  shipment: null,
  shipmentPollTimer: 0,
  labelIndex: 0,
  selectedBoxes: [],
  placesToken: "",
  placesTimer: 0,
  fromPlacesToken: "",
  fromPlacesTimer: 0,
  editingAddressId: "",
  logKind: "",
  logEntries: [],
  logOpenId: "",
  logUnlocked: false,
  visitorsUnlocked: false,
  settingsScrollY: 0,
  restoreSettingsView: false,
  destParse: { applied: false, handEdited: {}, applying: false },
  fromParse: { applied: false, handEdited: {}, applying: false },
  rateSubmitted: false,
  customsSubmitted: false,
  bookingSubmitted: false,
  settingsSubmitted: false,
  snackbarTimer: 0,
  pendingBoxUndo: null,
  replaceKind: "",
  clearKind: "",
  countryActive: -1,
  ratesBusy: false,
};

/**
 * Returns the first matching element.
 */
function $(selector, root) {
  return (root || document).querySelector(selector);
}

/**
 * Returns all matching elements as an array.
 */
function $all(selector, root) {
  return Array.prototype.slice.call((root || document).querySelectorAll(selector));
}

/**
 * Known two-letter Canadian province and US state codes.
 * Used to strip a Places or autofill city written as "City, XX".
 */
var CITY_REGION_CODES = {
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
 * Maps a Places or autofill city into the city field.
 * "Montreal, QC" becomes city Montreal and region QC. A plain city is trimmed only.
 */
function cityFromPlacesOrAutofill(value) {
  var trimmed = String(value == null ? "" : value).trim();
  var match = trimmed.match(/^(.*),\s*([A-Za-z]{2})\s*$/);
  if (!match) {
    return { city: trimmed, region: "" };
  }
  var head = String(match[1] || "").trim();
  var code = match[2].toUpperCase();
  if (!head || !CITY_REGION_CODES[code]) {
    return { city: trimmed, region: "" };
  }
  return { city: head, region: code };
}

/**
 * Writes a cleaned Places or autofill city, and fills province when that field is empty.
 */
function applyCityFromPlacesOrAutofill(cityField, provinceField) {
  if (!cityField) {
    return;
  }
  var mapped = cityFromPlacesOrAutofill(cityField.value);
  if (String(cityField.value || "") !== mapped.city) {
    cityField.value = mapped.city;
  }
  if (mapped.region && provinceField && !String(provinceField.value || "").trim()) {
    provinceField.value = mapped.region;
  }
}

/**
 * Binds change and focusout so browser autofill cannot leave "City, XX" in the city field.
 */
function bindCityAutofillClean(cityField, provinceField) {
  if (!cityField) {
    return;
  }
  /**
   * Cleans the city field after autofill or after the user leaves it.
   */
  function clean() {
    applyCityFromPlacesOrAutofill(cityField, provinceField);
  }
  cityField.addEventListener("change", clean);
  cityField.addEventListener("focusout", clean);
}

/**
 * Reads a Material text field, select, or native input value.
 */
function fieldValue(id) {
  var el = typeof id === "string" ? document.getElementById(id) : id;
  if (!el) {
    return "";
  }
  return el.value == null ? "" : String(el.value);
}

/**
 * Writes a Material text field or select value.
 * Destination country writes the ISO code and refreshes the combobox label.
 */
function setFieldValue(id, value) {
  var el = typeof id === "string" ? document.getElementById(id) : id;
  if (el) {
    el.value = value == null ? "" : String(value);
  }
  if (id === "to-country") {
    syncCountryInput();
  }
}

/**
 * Shows or hides an element.
 * Booked live lines also refresh the footer so an empty strip does not remain.
 */
function setHidden(id, hidden) {
  var el = typeof id === "string" ? document.getElementById(id) : id;
  if (el) {
    el.hidden = !!hidden;
  }
  updateBookedFooter();
}

/**
 * Sets text content on an element.
 */
function setText(id, text) {
  var el = typeof id === "string" ? document.getElementById(id) : id;
  if (el) {
    el.textContent = text;
  }
}

/**
 * Puts a Material text field into the error state with supporting error text
 * and a trailing error icon. Clearing the message restores the previous icon.
 */
function setFieldError(id, message) {
  var el = typeof id === "string" ? document.getElementById(id) : id;
  if (!el) {
    return;
  }
  el.error = !!message;
  el.errorText = message || "";
  var existing = el.querySelector("[data-error-icon]");
  if (message) {
    if (!existing) {
      var icon = document.createElement("md-icon");
      icon.slot = "trailing-icon";
      icon.setAttribute("data-error-icon", "true");
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "error";
      el.appendChild(icon);
    }
    return;
  }
  if (existing) {
    existing.remove();
  }
  if (el.id === "to-country-input" && !el.querySelector("md-icon[slot='trailing-icon']")) {
    var search = document.createElement("md-icon");
    search.slot = "trailing-icon";
    search.setAttribute("aria-hidden", "true");
    search.textContent = "search";
    el.appendChild(search);
  }
}

/**
 * Clears error state on the named fields.
 */
function clearFieldErrors(ids) {
  ids.forEach(function (id) {
    setFieldError(id, "");
  });
}

/**
 * Returns the booked-page helper API loaded from booked-panel.js.
 */
function bookedPanel() {
  return window.QuipBookedPanel;
}

/**
 * Returns true when a pointer or keyboard event landed on a print checkbox.
 * composedPath is required because Material checkbox internals live in shadow DOM.
 */
function eventHitsCheckbox(event) {
  var path = typeof event.composedPath === "function" ? event.composedPath() : [];
  for (var i = 0; i < path.length; i++) {
    if (path[i] && path[i].tagName === "MD-CHECKBOX") {
      return true;
    }
  }
  return !!(event.target && event.target.closest && event.target.closest("md-checkbox"));
}

/**
 * Shows a screen-level error paragraph and announces it through the live region.
 * Booked errors also refresh the footer so the divider appears only with a message.
 */
function showError(id, message) {
  var el = document.getElementById(id);
  if (!el) {
    return;
  }
  el.hidden = !message;
  el.textContent = message || "";
  updateBookedFooter();
}

/**
 * Returns the box-list helper API, or a one-box stub when the script is missing.
 */
function boxApi() {
  return window.QuipBoxes || {
    /**
     * Fallback fresh box: measurements 0, Quantity 1.
     */
    emptyBox: function () {
      return { weightKg: 0, lengthCm: 0, widthCm: 0, heightCm: 0, quantity: 1 };
    },
    /**
     * Fallback measurement check: zero and blank values fail.
     */
    measurementError: function (value) {
      var number = Number(value);
      return !isFinite(number) || number <= 0 ? "Enter a measurement greater than zero." : "";
    },
    /**
     * Fallback quantity check: values below 1 fail.
     */
    quantityError: function (value) {
      var quantity = parseInt(value, 10);
      return !quantity || quantity < 1 ? "Enter a quantity of at least 1." : "";
    },
    /**
     * Fallback visible label when boxes.js is missing.
     */
    boxLabel: function (index) { return "Box " + (Number(index) + 1); },
    /**
     * Fallback accessible Remove box name when boxes.js is missing.
     */
    removeAriaLabel: function (index) { return "Remove box " + (Number(index) + 1); },
    /**
     * Fallback header rule: headers only when two or more boxes exist.
     */
    showBoxHeaders: function (count) { return Number(count) > 1; },
    /**
     * Fallback refuses removal so the form cannot drop below one box.
     */
    removeAt: function () { return null; },
    /**
     * Fallback leaves the current list unchanged.
     */
    restoreAt: function (boxes) { return boxes || []; },
    /**
     * Fallback sends focus to Add box.
     */
    focusAfterRemove: function () { return { type: "add-box" }; },
    /**
     * Fallback snackbar sentence for a removed box.
     */
    removedMessage: function (index) { return "Box " + (Number(index) + 1) + " removed"; },
  };
}

/**
 * Shows a snackbar. Saved and Copied still dismiss after four seconds.
 * A snackbar with an action stays until Undo, Dismiss, or Escape.
 */
function showSnackbar(message, options) {
  var el = document.getElementById("snackbar");
  var opts = options || {};
  if (!el) {
    return;
  }
  clearTimeout(state.snackbarTimer);
  el.classList.remove("snackbar-top");
  el.replaceChildren();
  if (!message) {
    el.hidden = true;
    state.pendingBoxUndo = opts.keepUndo ? state.pendingBoxUndo : null;
    return;
  }
  var text = document.createElement("span");
  text.className = "snackbar-text";
  text.textContent = message;
  el.appendChild(text);
  if (opts.announce && opts.announce !== message) {
    var announce = document.createElement("span");
    announce.className = "sr";
    announce.textContent = opts.announce;
    el.appendChild(announce);
  }
  if (opts.actionLabel && typeof opts.onAction === "function") {
    var action = document.createElement("md-text-button");
    action.type = "button";
    action.className = "snackbar-action";
    action.id = "snackbar-action";
    action.textContent = opts.actionLabel;
    /**
     * Runs the snackbar action, currently Undo after a box removal.
     */
    action.addEventListener("click", function () {
      opts.onAction();
    });
    el.appendChild(action);
  }
  if (opts.persist || opts.actionLabel) {
    var dismiss = document.createElement("md-icon-button");
    dismiss.type = "button";
    dismiss.className = "snackbar-dismiss";
    dismiss.id = "snackbar-dismiss";
    dismiss.setAttribute("aria-label", "Dismiss");
    var dismissIcon = document.createElement("md-icon");
    dismissIcon.textContent = "close";
    dismiss.appendChild(dismissIcon);
    /**
     * Dismisses a persistent snackbar without restoring the removed box.
     */
    dismiss.addEventListener("click", function () {
      hideSnackbar();
    });
    el.appendChild(dismiss);
  }
  el.hidden = false;
  if (!(opts.persist || opts.actionLabel)) {
    state.snackbarTimer = setTimeout(function () {
      hideSnackbar();
    }, 4000);
  }
}

/**
 * Hides the snackbar. Used by Escape, Dismiss, Undo, and the brief timeout.
 */
function hideSnackbar() {
  showSnackbar("");
}

/**
 * Moves a persistent snackbar above the focused control when the two overlap.
 */
function keepSnackbarClearOfFocus() {
  var snackbar = document.getElementById("snackbar");
  var focused = document.activeElement;
  if (!snackbar || snackbar.hidden) {
    return;
  }
  snackbar.classList.remove("snackbar-top");
  if (!focused || focused === document.body) {
    return;
  }
  if (typeof focused.scrollIntoView === "function") {
    focused.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  var snackRect = snackbar.getBoundingClientRect();
  var focusRect = focused.getBoundingClientRect();
  var overlap = !(
    snackRect.right < focusRect.left ||
    snackRect.left > focusRect.right ||
    snackRect.bottom < focusRect.top ||
    snackRect.top > focusRect.bottom
  );
  if (overlap) {
    snackbar.classList.add("snackbar-top");
  }
}

/**
 * Focuses the header label of one box group so removal does not land on Remove box.
 */
function focusBoxHeader(index) {
  var header = document.getElementById("box-heading-" + index);
  if (header && typeof header.focus === "function") {
    header.focus();
    return true;
  }
  return false;
}

/**
 * Focuses Add box when removal leaves one box or removes the last group.
 */
function focusAddBox() {
  var add = document.getElementById("add-box");
  if (add && typeof add.focus === "function") {
    add.focus();
  }
}

/**
 * Places focus after a removal: replacement header, otherwise Add box.
 * Never leaves focus on body and never lands on another Remove box control.
 */
function focusAfterBoxRemove(removedIndex, remainingCount) {
  var target = boxApi().focusAfterRemove(removedIndex, remainingCount);
  if (target.type === "header" && focusBoxHeader(target.index)) {
    keepSnackbarClearOfFocus();
    return;
  }
  focusAddBox();
  keepSnackbarClearOfFocus();
}

/**
 * Restores the box captured by the latest removal, including values and position.
 */
function undoRemovedBox() {
  var pending = state.pendingBoxUndo;
  if (!pending) {
    hideSnackbar();
    return;
  }
  state.boxes = boxApi().restoreAt(state.boxes, pending.box, pending.index);
  state.pendingBoxUndo = null;
  renderBoxes();
  hideSnackbar();
  if (boxApi().showBoxHeaders(state.boxes.length) && focusBoxHeader(pending.index)) {
    return;
  }
  focusAddBox();
}

/**
 * Removes one box group, shows Undo, and moves focus off the deleted control.
 */
function removeBoxAt(index) {
  var result = boxApi().removeAt(state.boxes, index);
  if (!result) {
    return;
  }
  state.boxes = result.boxes;
  state.pendingBoxUndo = {
    box: result.removed,
    index: result.index,
  };
  renderBoxes();
  var message = boxApi().removedMessage(result.index);
  showSnackbar(message, {
    actionLabel: "Undo",
    persist: true,
    announce: message + ". Undo available.",
    onAction: undoRemovedBox,
  });
  focusAfterBoxRemove(result.index, state.boxes.length);
}

/**
 * Moves focus to the first invalid field in a list of ids or elements.
 */
function focusFirstInvalid(ids) {
  for (var i = 0; i < ids.length; i++) {
    var el = typeof ids[i] === "string" ? document.getElementById(ids[i]) : ids[i];
    if (el && el.error) {
      el.focus();
      return el;
    }
  }
  return null;
}

/**
 * Shows or hides one labelled linear progress block.
 */
function setProgress(id, visible) {
  setHidden(id, !visible);
}

/**
 * Builds a readable API error, including PocketBase field validation messages.
 * PocketBase wraps those as "Something went wrong" and puts the field text in data.
 */
function apiErrorMessage(data) {
  var parts = [];
  if (data && data.data && typeof data.data === "object") {
    Object.keys(data.data).forEach(function (field) {
      var item = data.data[field];
      var message = item && item.message ? String(item.message) : "";
      if (message) {
        parts.push(field + ": " + message);
      }
    });
  }
  if (parts.length) {
    return parts.join("; ");
  }
  return (data && (data.message || data.error)) || "Request failed";
}

/**
 * Sends a JSON request to PocketBase, attaching the auth token when present.
 * Same-origin cookies carry the log unlock session. The password is never stored.
 */
function api(method, path, body) {
  var headers = { "Content-Type": "application/json" };
  if (state.token) {
    headers.Authorization = state.token;
  }
  return fetch(path, {
    method: method,
    headers: headers,
    credentials: "same-origin",
    body: body ? JSON.stringify(body) : undefined,
  }).then(function (res) {
    return res.json().catch(function () {
      return {};
    }).then(function (data) {
      if (!res.ok) {
        var err = new Error(apiErrorMessage(data));
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    });
  });
}

/**
 * Fetches a PDF blob with the auth token.
 */
function apiBlob(path) {
  var headers = {};
  if (state.token) {
    headers.Authorization = state.token;
  }
  return fetch(path, { headers: headers, credentials: "same-origin" }).then(function (res) {
    if (!res.ok) {
      throw new Error("Document is not available");
    }
    return res.blob();
  });
}

/**
 * Waits for Material Web custom elements before wiring the UI.
 */
function whenMaterialReady() {
  return customElements.whenDefined("md-filled-button");
}

/**
 * Returns the navigation destination for a screen. Flow screens keep New shipment.
 * Log and Visitors are reached from Settings, so Settings stays the current destination.
 */
function navDestination(name) {
  if (name === "log" || name === "visitors" || name === "settings") {
    return "settings";
  }
  return "rate";
}

/**
 * Marks the labelled app-bar actions as selected. Compact windows use the same actions.
 * aria-current is set on at most one action.
 */
function updateNavigation(name) {
  var dest = navDestination(name);
  $all("[data-nav]").forEach(function (item) {
    var selected = item.getAttribute("data-nav") === dest;
    if (selected) {
      item.setAttribute("aria-current", "page");
    } else {
      item.removeAttribute("aria-current");
    }
  });
}

/**
 * Switches the visible screen and updates the top bar and selected actions.
 * Returning from Log or Visitors to Settings can keep the previous Settings scroll position.
 * Leaving Log or Visitors drops the unlock so the next visit asks for the password again.
 * Step names live in each screen heading; the app bar no longer shows a step label.
 */
function showScreen(name) {
  var restoreSettings = name === "settings" && state.restoreSettingsView;
  if ((state.screen === "log" && name !== "log") || (state.screen === "visitors" && name !== "visitors")) {
    dropLogUnlock();
  }
  state.restoreSettingsView = false;
  state.screen = name;
  $all(".screen").forEach(function (section) {
    section.hidden = section.getAttribute("data-screen") !== name;
  });
  // TEMPORARY (issue 18): login screens are commented out, so the app bar stays available.
  var authed = name !== "login" && name !== "2fa";
  setHidden("bar-actions", !authed);
  setHidden("bar-back", name !== "customs" && name !== "rates" && name !== "booking" && name !== "log" && name !== "visitors");
  updateNavigation(name);
  if (restoreSettings) {
    window.scrollTo(0, state.settingsScrollY || 0);
  } else {
    window.scrollTo(0, 0);
  }
  updateAppBarScroll();
}

/**
 * Shows the fixture disclosure from public settings.
 * Environment stays in Settings, stored calls, and the diagnostic log.
 * Fixture mode, including a stored faketoken, shows the not-live-rates strip.
 */
function applyBanners() {
  var settings = state.settings || {};
  setHidden("banner-fixture", !settings.fixtures);
  var freightcomUsable = !!(settings.freightcomReady || settings.fixtures);
  setHidden("fc-missing", freightcomUsable);
  var getRates = document.getElementById("get-rates");
  if (getRates) {
    getRates.disabled = !freightcomUsable;
  }
  var hint = document.getElementById("to-address");
  if (hint) {
    hint.supportingText = settings.placesReady
      ? "Autocomplete by Google Places"
      : "Places key is not set. Enter the address by hand.";
  }
}

/**
 * Shifts the app bar from surface to surface-container when content scrolls under it.
 */
function updateAppBarScroll() {
  var bar = document.getElementById("app-bar");
  if (!bar) {
    return;
  }
  bar.classList.toggle("scrolled", window.scrollY > 0);
}

/**
 * Returns true when a field currently shows supporting text. Error text is
 * ignored here so a paired neighbour does not grow when an error appears.
 */
function fieldHasSupportingText(field) {
  return !!String(field.supportingText || field.getAttribute("supporting-text") || "").trim();
}

/**
 * Reserves one supporting-text line only on a paired field whose neighbour
 * already shows supporting text. Dimension, Quantity, and combo fields
 * reserve nothing. A blank supporting-text attribute is stripped so the
 * collapsed line cannot stretch the 56px outline. Paired outlines stay
 * top-aligned when an error grows a field.
 */
function reserveRowSupportingText(root) {
  $all(".dims md-outlined-text-field, .qty-field md-outlined-text-field, .combo md-outlined-text-field, .box-group md-outlined-text-field", root || document).forEach(function (field) {
    field.classList.remove("support-reserve");
  });
  $all(".row", root || document).forEach(function (group) {
    var fields = $all("md-outlined-text-field, md-outlined-select", group);
    fields.forEach(function (field) {
      var text = String(field.supportingText || field.getAttribute("supporting-text") || "").trim();
      if (!text && field.hasAttribute("supporting-text")) {
        field.removeAttribute("supporting-text");
        field.supportingText = "";
      }
    });
    var pairNeedsReserve = fields.some(fieldHasSupportingText);
    fields.forEach(function (field) {
      field.classList.toggle("support-reserve", pairNeedsReserve && !fieldHasSupportingText(field));
    });
  });
}

/**
 * Returns the country helper API, or an empty stub when the script is missing.
 */
function countryApi() {
  return window.QuipFormValidate || {
    filterCountries: function (pairs) { return pairs || []; },
    countryByCode: function () { return null; },
    countryByQuery: function () { return null; },
    postalError: function () { return ""; },
    isBlank: function (value) { return !String(value || "").trim(); },
  };
}

/**
 * Writes the selected country name into the combobox without changing the ISO code.
 */
function syncCountryInput() {
  var input = document.getElementById("to-country-input");
  var pair = countryApi().countryByCode(typeof QUIP_COUNTRIES === "undefined" ? [] : QUIP_COUNTRIES, fieldValue("to-country") || "CA");
  if (input) {
    input.value = pair ? pair[1] : fieldValue("to-country") || "Canada";
  }
}

/**
 * Sets the destination country code and closes the combobox list.
 */
function setCountryCode(code) {
  var hidden = document.getElementById("to-country");
  if (hidden) {
    hidden.value = code || "CA";
  }
  syncCountryInput();
  closeCountryList();
  markParseHandEdited(state.destParse, "country");
}

/**
 * Renders filtered country options into the combobox listbox.
 */
function renderCountryList(query) {
  var list = document.getElementById("country-list");
  var input = document.getElementById("to-country-input");
  if (!list) {
    return;
  }
  var matches = countryApi().filterCountries(typeof QUIP_COUNTRIES === "undefined" ? [] : QUIP_COUNTRIES, query);
  list.innerHTML = "";
  matches.forEach(function (pair, index) {
    var item = document.createElement("li");
    var button = document.createElement("button");
    button.type = "button";
    button.className = "combo-option";
    button.setAttribute("role", "option");
    button.setAttribute("data-code", pair[0]);
    button.setAttribute("aria-selected", pair[0] === fieldValue("to-country") ? "true" : "false");
    button.id = "country-opt-" + pair[0];
    button.textContent = pair[1] + " (" + pair[0] + ")";
    if (index === state.countryActive) {
      button.classList.add("active");
    }
    /**
     * Selects this country from the filtered list.
     */
    button.addEventListener("click", function () {
      setCountryCode(pair[0]);
    });
    item.appendChild(button);
    list.appendChild(item);
  });
  list.hidden = false;
  if (input) {
    input.setAttribute("aria-expanded", "true");
    if (matches[state.countryActive]) {
      input.setAttribute("aria-activedescendant", "country-opt-" + matches[state.countryActive][0]);
    }
  }
}

/**
 * Closes the country listbox.
 */
function closeCountryList() {
  var list = document.getElementById("country-list");
  var input = document.getElementById("to-country-input");
  if (list) {
    list.hidden = true;
  }
  if (input) {
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }
  state.countryActive = -1;
}

/**
 * Commits the typed country query when it matches a name or code.
 */
function commitCountryQuery() {
  var typed = fieldValue("to-country-input");
  var pair = countryApi().countryByQuery(typeof QUIP_COUNTRIES === "undefined" ? [] : QUIP_COUNTRIES, typed);
  if (pair) {
    setCountryCode(pair[0]);
    setFieldError("to-country-input", "");
    return true;
  }
  var current = countryApi().countryByCode(typeof QUIP_COUNTRIES === "undefined" ? [] : QUIP_COUNTRIES, fieldValue("to-country"));
  if (current && typed === current[1]) {
    closeCountryList();
    return true;
  }
  setFieldError("to-country-input", "Choose a country from the list.");
  syncCountryInput();
  closeCountryList();
  return false;
}

/**
 * Wires the searchable country combobox. Canada remains the default.
 */
function fillCountrySelect() {
  var input = document.getElementById("to-country-input");
  if (!input) {
    return Promise.resolve();
  }
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", "country-list");
  input.setAttribute("aria-expanded", "false");
  syncCountryInput();
  if (input._quipCountryBound) {
    return Promise.resolve();
  }
  input._quipCountryBound = true;
  /**
   * Filters countries as the shipper types a name or code.
   */
  input.addEventListener("input", function () {
    state.countryActive = 0;
    renderCountryList(fieldValue("to-country-input"));
  });
  /**
   * Opens the full country list when the combobox is focused.
   */
  input.addEventListener("focus", function () {
    state.countryActive = 0;
    renderCountryList("");
  });
  /**
   * Commits or restores the country when the combobox loses focus.
   */
  input.addEventListener("focusout", function () {
    window.setTimeout(function () {
      if (document.activeElement && document.getElementById("country-list") && document.getElementById("country-list").contains(document.activeElement)) {
        return;
      }
      commitCountryQuery();
    }, 120);
  });
  /**
   * Moves, selects, or closes the country list from the keyboard.
   */
  input.addEventListener("keydown", function (event) {
    var matches = countryApi().filterCountries(typeof QUIP_COUNTRIES === "undefined" ? [] : QUIP_COUNTRIES, fieldValue("to-country-input"));
    if (event.key === "ArrowDown") {
      event.preventDefault();
      state.countryActive = Math.min(matches.length - 1, state.countryActive + 1);
      if (state.countryActive < 0) {
        state.countryActive = 0;
      }
      renderCountryList(fieldValue("to-country-input"));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      state.countryActive = Math.max(0, state.countryActive - 1);
      renderCountryList(fieldValue("to-country-input"));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (matches[state.countryActive]) {
        setCountryCode(matches[state.countryActive][0]);
      } else {
        commitCountryQuery();
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      syncCountryInput();
      closeCountryList();
    }
  });
  return Promise.resolve();
}

/**
 * Returns a UUID for a Places session or a booking attempt.
 */
function newId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return "id-" + Date.now() + "-" + Math.floor(Math.random() * 1000000000);
}

/**
 * Fills a Material select with saved addresses.
 */
function fillAddressSelect(id, selectedId) {
  var select = document.getElementById(id);
  if (!select) {
    return;
  }
  select.innerHTML = "";
  state.addresses.forEach(function (address) {
    var option = document.createElement("md-select-option");
    option.value = address.id;
    if (address.id === selectedId || (!selectedId && address.isDefault)) {
      option.selected = true;
    }
    var headline = document.createElement("div");
    headline.slot = "headline";
    headline.textContent = address.label + (address.isDefault ? " (default)" : "");
    option.appendChild(headline);
    select.appendChild(option);
  });
  var pick = selectedId;
  if (!pick) {
    for (var i = 0; i < state.addresses.length; i++) {
      if (state.addresses[i].isDefault) {
        pick = state.addresses[i].id;
        break;
      }
    }
  }
  if (!pick && state.addresses[0]) {
    pick = state.addresses[0].id;
  }
  var ready = Promise.all($all("md-select-option", select).map(function (option) {
    return option.updateComplete || Promise.resolve();
  })).then(function () {
    return select.updateComplete || Promise.resolve();
  }).then(function () {
    if (pick && typeof select.select === "function") {
      select.select(pick);
    } else if (pick) {
      select.value = pick;
    }
    return select.updateComplete || Promise.resolve();
  });
  select._quipReady = ready;
  return ready;
}

/**
 * Returns the currently selected ship-from address.
 */
function selectedFromAddress(selectId) {
  var id = fieldValue(selectId || "from-select");
  for (var i = 0; i < state.addresses.length; i++) {
    if (state.addresses[i].id === id) {
      return state.addresses[i];
    }
  }
  return state.addresses[0] || null;
}

/**
 * Builds a fresh box row. Measurements start at 0 and Quantity starts at 1.
 * Stored default-box values are ignored. Undo restore uses the captured box, not this helper.
 */
function defaultBox() {
  return boxApi().emptyBox ? boxApi().emptyBox() : {
    weightKg: 0,
    lengthCm: 0,
    widthCm: 0,
    heightCm: 0,
    quantity: 1,
  };
}

/**
 * Renders kg/cm box rows. Pallet/LTL uses the same fields as parcel.
 * Each box is one .box-group so dimensions and Quantity share a 12px gap
 * and neighbouring boxes separate by the 24px group gap on #boxes.
 * Two or more boxes add a header row: Box N at left, Remove box at right.
 * DOM order is header, dimensions, Quantity. One box omits the header.
 * A measurement edit after a label-page wipe starts a new in-progress shipment.
 */
function renderBoxes() {
  var root = document.getElementById("boxes");
  var helpers = boxApi();
  var showHeaders = helpers.showBoxHeaders(state.boxes.length);
  root.innerHTML = "";
  state.boxes.forEach(function (box, index) {
    var group = document.createElement("div");
    group.className = "box-group";
    if (showHeaders) {
      var header = document.createElement("div");
      header.className = "box-header";
      var heading = document.createElement("p");
      heading.className = "group-label";
      heading.id = "box-heading-" + index;
      heading.tabIndex = -1;
      heading.textContent = helpers.boxLabel(index);
      var remove = document.createElement("md-text-button");
      remove.type = "button";
      remove.className = "remove-box";
      remove.textContent = "Remove box";
      remove.setAttribute("aria-label", helpers.removeAriaLabel(index));
      /**
       * Removes this box group in one tap. Undo restores it from the snackbar.
       */
      remove.addEventListener("click", function () {
        removeBoxAt(index);
      });
      header.appendChild(heading);
      header.appendChild(remove);
      group.appendChild(header);
    }
    var wrap = document.createElement("div");
    wrap.className = "dims";
    wrap.innerHTML =
      '<md-outlined-text-field data-box="' + index + '" data-field="weightKg" label="Weight kg" value="' + escapeAttr(box.weightKg) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field data-box="' + index + '" data-field="lengthCm" label="Length cm" value="' + escapeAttr(box.lengthCm) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field data-box="' + index + '" data-field="widthCm" label="Width cm" value="' + escapeAttr(box.widthCm) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field data-box="' + index + '" data-field="heightCm" label="Height cm" value="' + escapeAttr(box.heightCm) + '"></md-outlined-text-field>';
    var qty = document.createElement("div");
    qty.className = "qty-field";
    qty.innerHTML = '<md-outlined-text-field data-box="' + index + '" data-field="quantity" label="Quantity" value="' + escapeAttr(box.quantity) + '"></md-outlined-text-field>';
    group.appendChild(wrap);
    group.appendChild(qty);
    root.appendChild(group);
  });
  reserveRowSupportingText(root);
  $all("[data-box]").forEach(function (field) {
    /**
     * Copies a box measurement change into state.
     */
    field.addEventListener("input", function () {
      var i = parseInt(field.getAttribute("data-box"), 10);
      state.boxes[i][field.getAttribute("data-field")] = field.value;
      if (!wipingForm) {
        forgetFormWipe();
      }
    });
  });
}

/**
 * Renders customs product cards from the ASCII wireframe fields only.
 * Each card is a group: the product label sits 8px above a 12px field stack.
 */
function renderProducts() {
  var root = document.getElementById("products");
  root.innerHTML = "";
  state.products.forEach(function (product, index) {
    var card = document.createElement("md-filled-card");
    card.className = "product group";
    card.innerHTML =
      "<p class=\"group-label\">Product " + (index + 1) + "</p>" +
      '<div class="group-body">' +
      '<div class="row">' +
      '<md-outlined-text-field class="grow" data-product="' + index + '" data-field="description" label="Description" required no-asterisk value="' + escapeAttr(product.description) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field class="grow" data-product="' + index + '" data-field="hsCode" label="HS code" required no-asterisk value="' + escapeAttr(product.hsCode) + '"></md-outlined-text-field>' +
      "</div>" +
      '<div class="dims three">' +
      '<md-outlined-text-field data-product="' + index + '" data-field="quantity" label="Quantity" value="' + escapeAttr(product.quantity) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field data-product="' + index + '" data-field="unitValue" label="Unit value" required no-asterisk value="' + escapeAttr(product.unitValue) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field data-product="' + index + '" data-field="origin" label="Origin" value="' + escapeAttr(product.origin) + '"></md-outlined-text-field>' +
      "</div>" +
      '<md-outlined-text-field data-product="' + index + '" data-field="sku" label="SKU (optional)" value="' + escapeAttr(product.sku) + '"></md-outlined-text-field>' +
      '<label class="check-row"><md-checkbox data-product="' + index + '" data-field="fdaRegulated" touch-target="wrapper" aria-label="FDA-regulated"' + (product.fdaRegulated ? " checked" : "") + "></md-checkbox><span>FDA-regulated</span></label>" +
      '<label class="check-row"><md-checkbox data-product="' + index + '" data-field="cusmaAttached" touch-target="wrapper" aria-label="CUSMA certificate attached"' + (product.cusmaAttached ? " checked" : "") + "></md-checkbox><span>CUSMA certificate attached</span></label>" +
      "</div>";
    root.appendChild(card);
  });
  $all("[data-product]").forEach(function (field) {
    var eventName = field.tagName === "MD-CHECKBOX" ? "change" : "input";
    /**
     * Copies a customs product field change into state.
     */
    field.addEventListener(eventName, function () {
      var i = parseInt(field.getAttribute("data-product"), 10);
      var key = field.getAttribute("data-field");
      state.products[i][key] = field.tagName === "MD-CHECKBOX" ? field.checked : field.value;
    });
  });
  reserveRowSupportingText(root);
}

/**
 * Escapes a value for an HTML attribute.
 */
function escapeAttr(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Returns an empty customs product matching the wireframe.
 */
function emptyProduct() {
  return {
    description: "",
    hsCode: "",
    quantity: "1",
    unitValue: "",
    origin: "CA",
    sku: "",
    fdaRegulated: false,
    cusmaAttached: false,
  };
}

/**
 * Country list passed into the local parser so international country lines resolve.
 */
function parseCountryOptions() {
  return typeof QUIP_COUNTRIES === "undefined" ? [] : QUIP_COUNTRIES;
}

/**
 * Reads destination structured fields. The paragraph field is not included.
 */
function readDestParseFields() {
  return {
    name: fieldValue("to-name"),
    company: fieldValue("to-company"),
    phone: fieldValue("to-phone"),
    email: fieldValue("to-email"),
    street: fieldValue("to-address"),
    unit: fieldValue("to-unit"),
    city: fieldValue("to-city"),
    province: fieldValue("to-province"),
    postalCode: fieldValue("to-postal"),
    country: fieldValue("to-country") || "CA",
  };
}

/**
 * Writes destination structured fields after a local parse.
 */
function writeDestParseFields(fields) {
  setFieldValue("to-name", fields.name);
  setFieldValue("to-company", fields.company);
  setFieldValue("to-phone", fields.phone);
  setFieldValue("to-email", fields.email);
  setFieldValue("to-address", fields.street);
  setFieldValue("to-unit", fields.unit);
  setFieldValue("to-city", fields.city);
  setFieldValue("to-province", fields.province);
  setFieldValue("to-postal", fields.postalCode);
  if (fields.country) {
    setFieldValue("to-country", fields.country);
  }
}

/**
 * Reads ship-from structured fields from the inline form.
 */
function readFromParseFields(root) {
  /**
   * Reads one data-addr field from the ship-from form.
   */
  function addr(name) {
    var field = root.querySelector("[data-addr='" + name + "']");
    return field && field.value != null ? String(field.value) : "";
  }
  return {
    name: addr("name"),
    company: addr("company"),
    phone: addr("phone"),
    email: addr("email"),
    street: addr("street"),
    unit: addr("unit"),
    city: addr("city"),
    province: addr("province"),
    postalCode: addr("postalCode"),
    country: addr("country") || "CA",
  };
}

/**
 * Writes ship-from structured fields after a local parse.
 */
function writeFromParseFields(root, fields) {
  setAddrField(root, "name", fields.name);
  setAddrField(root, "company", fields.company);
  setAddrField(root, "phone", fields.phone);
  setAddrField(root, "email", fields.email);
  setAddrField(root, "street", fields.street);
  setAddrField(root, "unit", fields.unit);
  setAddrField(root, "city", fields.city);
  setAddrField(root, "province", fields.province);
  setAddrField(root, "postalCode", fields.postalCode);
  if (fields.country) {
    setAddrField(root, "country", fields.country);
  }
}

/**
 * Flags leftover paragraph text on the retained paste value, or clears the flag after a clean parse.
 * The field keeps the full pasted or typed text after both successful and partial parses.
 */
function flagParagraphField(field, parsed) {
  var parser = window.QuipAddressParse;
  var stateAfter;
  if (!field) {
    return;
  }
  stateAfter = parser && parser.paragraphFieldAfterParse
    ? parser.paragraphFieldAfterParse(parsed)
    : { error: !!(parsed && parsed.flagged), errorText: parsed && parsed.flagged ? "Some of this address could not be parsed." : "" };
  field.error = !!stateAfter.error;
  field.errorText = stateAfter.errorText || "";
}

/**
 * Parses the paragraph field into structured values without calling Places or Freightcom.
 * Paste re-parses every field. Blur leaves a field the user edited by hand after the last parse.
 */
function runParagraphParse(field, parseState, readFields, writeFields, paste) {
  var parser = window.QuipAddressParse;
  var parsed;
  var next;
  if (!parser || !field) {
    return;
  }
  parsed = parser.parseAddress(field.value, { countries: parseCountryOptions() });
  parseState.applying = true;
  next = parser.applyParsedFields(readFields(), parsed, {
    paste: !!paste,
    handEdited: paste ? {} : parseState.handEdited,
  });
  writeFields(next);
  parseState.applying = false;
  parseState.applied = true;
  if (paste) {
    parseState.handEdited = {};
  }
  flagParagraphField(field, parsed);
}

/**
 * Marks a structured field as hand-edited so a later blur parse will not overwrite it.
 */
function markParseHandEdited(parseState, fieldName) {
  if (!parseState || parseState.applying || !parseState.applied) {
    return;
  }
  parseState.handEdited[fieldName] = true;
}

/**
 * Binds paste, blur, and hand-edit tracking on the destination paragraph field.
 */
function bindDestParse() {
  var field = document.getElementById("to-paste");
  var map = {
    "to-name": "name",
    "to-company": "company",
    "to-phone": "phone",
    "to-email": "email",
    "to-address": "street",
    "to-unit": "unit",
    "to-city": "city",
    "to-province": "province",
    "to-postal": "postalCode",
    "to-country": "country",
  };
  if (!field) {
    return;
  }
  /**
   * Re-parses the destination paragraph after a paste.
   */
  field.addEventListener("paste", function () {
    window.setTimeout(function () {
      runParagraphParse(field, state.destParse, readDestParseFields, writeDestParseFields, true);
    }, 0);
  });
  /**
   * Parses the destination paragraph when the field loses focus.
   */
  field.addEventListener("focusout", function () {
    runParagraphParse(field, state.destParse, readDestParseFields, writeDestParseFields, false);
  });
  Object.keys(map).forEach(function (id) {
    var structured = document.getElementById(id);
    if (!structured) {
      return;
    }
    /**
     * Records a hand edit on a destination structured field.
     */
    structured.addEventListener("input", function () {
      markParseHandEdited(state.destParse, map[id]);
    });
    structured.addEventListener("change", function () {
      markParseHandEdited(state.destParse, map[id]);
    });
  });
}

/**
 * Binds paste, blur, and hand-edit tracking on a ship-from paragraph field.
 */
function bindShipFromParse(containerId) {
  var root = document.getElementById(containerId);
  var field = root && root.querySelector("[data-addr-paste]");
  var map = {
    name: "name",
    company: "company",
    phone: "phone",
    email: "email",
    street: "street",
    unit: "unit",
    city: "city",
    province: "province",
    postalCode: "postalCode",
    country: "country",
  };
  if (!field) {
    return;
  }
  /**
   * Re-parses the ship-from paragraph after a paste.
   */
  field.addEventListener("paste", function () {
    window.setTimeout(function () {
      runParagraphParse(field, state.fromParse, function () {
        return readFromParseFields(root);
      }, function (fields) {
        writeFromParseFields(root, fields);
      }, true);
    }, 0);
  });
  /**
   * Parses the ship-from paragraph when the field loses focus.
   */
  field.addEventListener("focusout", function () {
    runParagraphParse(field, state.fromParse, function () {
      return readFromParseFields(root);
    }, function (fields) {
      writeFromParseFields(root, fields);
    }, false);
  });
  Object.keys(map).forEach(function (name) {
    var structured = root.querySelector("[data-addr='" + name + "']");
    if (!structured) {
      return;
    }
    /**
     * Records a hand edit on a ship-from structured field.
     */
    structured.addEventListener("input", function () {
      markParseHandEdited(state.fromParse, map[name]);
    });
  });
}

/**
 * Builds the inline ship-from address form used on New shipment and Settings.
 * The card is a 12px field stack so it follows the same control rhythm as
 * the screen groups, with no field margin-bottom. After the form is in the
 * DOM, the Paste address textarea is content-sized so Material percentage
 * heights cannot collapse the outline.
 */
function renderAddressForm(containerId, address) {
  var root = document.getElementById(containerId);
  var current = address || {
    label: "",
    name: "",
    company: "",
    street: "",
    unit: "",
    city: "",
    province: "",
    postalCode: "",
    country: "CA",
    phone: "",
    email: "",
    locationType: "commercial",
    isDefault: false,
  };
  root.hidden = false;
  state.fromParse = { applied: false, handEdited: {}, applying: false };
  root.innerHTML =
    '<p class="support">Required unless marked optional.</p>' +
    '<md-outlined-text-field data-addr-paste type="textarea" rows="4" label="Paste address (optional)" supporting-text="Paste or type a full address. Parsed when you paste or leave this field."></md-outlined-text-field>' +
    '<md-outlined-text-field data-addr="label" label="Label" required no-asterisk value="' + escapeAttr(current.label) + '"></md-outlined-text-field>' +
    '<md-outlined-text-field data-addr="name" label="Contact name" required no-asterisk value="' + escapeAttr(current.name) + '" autocomplete="name"></md-outlined-text-field>' +
    '<md-outlined-text-field data-addr="company" label="Company (optional)" value="' + escapeAttr(current.company) + '" autocomplete="organization"></md-outlined-text-field>' +
    '<md-outlined-text-field data-addr="street" label="Street" required no-asterisk value="' + escapeAttr(current.street) + '" autocomplete="street-address" supporting-text="Autocomplete by Google Places"></md-outlined-text-field>' +
    '<ul class="places-list" data-from-places hidden></ul>' +
    '<p class="err" data-from-places-err hidden role="alert"></p>' +
    '<div class="row stack-compact">' +
    '<md-outlined-text-field class="grow" data-addr="postalCode" label="Postal code" required no-asterisk value="' + escapeAttr(current.postalCode) + '" autocomplete="postal-code"></md-outlined-text-field>' +
    '<md-outlined-text-field class="grow" data-addr="unit" label="Unit (optional)" value="' + escapeAttr(current.unit) + '" autocomplete="address-line2"></md-outlined-text-field>' +
    "</div>" +
    '<div class="row">' +
    '<md-outlined-text-field class="grow" data-addr="city" label="City" required no-asterisk value="' + escapeAttr(current.city) + '" autocomplete="address-level2"></md-outlined-text-field>' +
    '<md-outlined-text-field class="grow" data-addr="province" label="Province / state" required no-asterisk value="' + escapeAttr(current.province) + '" autocomplete="address-level1"></md-outlined-text-field>' +
    "</div>" +
    '<md-outlined-text-field data-addr="country" label="Country" required no-asterisk value="' + escapeAttr(current.country || "CA") + '" autocomplete="country" supporting-text="Use a two-letter country code such as CA."></md-outlined-text-field>' +
    '<md-outlined-select data-addr="locationType" label="Location type">' +
    '<md-select-option value="commercial"' + (current.locationType === "commercial" || !current.locationType ? " selected" : "") + '><div slot="headline">Commercial</div></md-select-option>' +
    '<md-select-option value="residential"' + (current.locationType === "residential" ? " selected" : "") + '><div slot="headline">Residential</div></md-select-option>' +
    '<md-select-option value="limited"' + (current.locationType === "limited" ? " selected" : "") + '><div slot="headline">Limited access</div></md-select-option>' +
    "</md-outlined-select>" +
    '<div class="row">' +
    '<md-outlined-text-field class="grow" data-addr="phone" label="Phone (optional)" value="' + escapeAttr(current.phone) + '" autocomplete="tel"></md-outlined-text-field>' +
    '<md-outlined-text-field class="grow" data-addr="email" label="Email" value="' + escapeAttr(current.email) + '" autocomplete="email" supporting-text="Required on the ship-from address for international shipments."></md-outlined-text-field>' +
    "</div>" +
    '<label class="check-row"><md-checkbox data-addr="isDefault" touch-target="wrapper" aria-label="Default address"' + (current.isDefault ? " checked" : "") + "></md-checkbox><span>Default address</span></label>" +
    '<p class="err" data-addr-err hidden role="alert"></p>' +
    '<div class="actions">' +
    '<md-text-button data-addr-cancel type="button">Cancel</md-text-button>' +
    '<md-filled-button data-addr-save type="button">Save address</md-filled-button>' +
    "</div>";
  /**
   * Hides the inline address form without saving.
   */
  root.querySelector("[data-addr-cancel]").addEventListener("click", function () {
    root.hidden = true;
    root.innerHTML = "";
    state.editingAddressId = "";
  });
  /**
   * Saves the inline address form.
   */
  root.querySelector("[data-addr-save]").addEventListener("click", function () {
    saveAddressForm(containerId);
  });
  var street = root.querySelector("[data-addr='street']");
  if (street) {
    street.supportingText = state.settings && state.settings.placesReady
      ? "Autocomplete by Google Places"
      : "Places key is not set. Enter the address by hand.";
    /**
     * Debounces Places search on the ship-from street field.
     */
    street.addEventListener("input", function () {
      onFromAddressInput(containerId);
    });
  }
  bindShipFromParse(containerId);
  bindCityAutofillClean(root.querySelector("[data-addr='city']"), root.querySelector("[data-addr='province']"));
  reserveRowSupportingText(root);
  /**
   * Content-sizes the ship-from Paste address textarea after the form upgrades.
   */
  stabilizeTextareaFields(root);
}

/**
 * Content-sizes one Material textarea so percentage-height internals cannot
 * collapse the outline to a thin strip. Host min-height alone does not restore
 * a collapsed .container; the shadow field has to size from its content.
 * rows="4" still sets the resting height. The 128px floor is four 24px lines
 * plus the outlined field padding.
 */
function stabilizeTextareaField(host) {
  /**
   * Writes content-size rules onto the upgraded outlined field shadow tree.
   */
  function apply() {
    var outlined;
    var overflow;
    var container;
    if (!host || host.getAttribute("type") !== "textarea" || !host.shadowRoot) {
      return;
    }
    outlined = host.shadowRoot.querySelector("md-outlined-field");
    if (!outlined || !outlined.shadowRoot) {
      return;
    }
    overflow = outlined.shadowRoot.querySelector(".container-overflow");
    container = outlined.shadowRoot.querySelector(".container");
    if (overflow) {
      overflow.style.height = "auto";
    }
    if (container) {
      container.style.height = "auto";
      container.style.minHeight = "128px";
      container.style.maxHeight = "none";
    }
  }
  if (!host) {
    return;
  }
  if (host.updateComplete && typeof host.updateComplete.then === "function") {
    host.updateComplete.then(apply);
  } else {
    apply();
  }
}

/**
 * Stabilizes every Paste address textarea under root, including fields that
 * the address form creates after boot.
 */
function stabilizeTextareaFields(root) {
  $all('md-outlined-text-field[type="textarea"]', root || document).forEach(stabilizeTextareaField);
}

/**
 * Collects the inline address form and saves it through the API.
 */
function saveAddressForm(containerId) {
  var root = document.getElementById(containerId);
  var body = {};
  $all("[data-addr]", root).forEach(function (field) {
    var key = field.getAttribute("data-addr");
    body[key] = field.tagName === "MD-CHECKBOX" ? field.checked : field.value;
  });
  body.locationType = body.locationType || "commercial";
  var firstInvalid = null;
  ["label", "name", "street", "city", "province", "postalCode", "country"].forEach(function (key) {
    var field = root.querySelector("[data-addr='" + key + "']");
    var blank = !String(body[key] || "").trim();
    var postal = key === "postalCode" ? countryApi().postalError(body.postalCode, body.country || "CA") : "";
    var message = "";
    if (blank && key === "postalCode") {
      message = postal;
    } else if (blank) {
      message = "Enter the " + (key === "postalCode" ? "postal code" : key) + ".";
    } else if (postal) {
      message = postal;
    }
    if (field) {
      setFieldError(field, message);
      if (message && !firstInvalid) {
        firstInvalid = field;
      }
    }
  });
  if (firstInvalid) {
    var errEl = root.querySelector("[data-addr-err]");
    if (errEl) {
      errEl.hidden = false;
      errEl.textContent = "Fix the highlighted address fields.";
    }
    firstInvalid.focus();
    return;
  }
  var method = state.editingAddressId ? "PATCH" : "POST";
  var path = state.editingAddressId ? "/api/quip/addresses/" + state.editingAddressId : "/api/quip/addresses";
  api(method, path, body).then(function () {
    root.hidden = true;
    root.innerHTML = "";
    state.editingAddressId = "";
    return loadAddresses();
  }).then(function () {
    renderAddressList();
    fillAddressSelect("from-select");
    fillAddressSelect("book-from");
  }).catch(function (err) {
    var errEl = root.querySelector("[data-addr-err]");
    if (errEl) {
      errEl.hidden = false;
      errEl.textContent = err.message;
    }
  });
}

/**
 * Renders saved ship-from addresses as list rows with an Edit action.
 */
function renderAddressList() {
  var root = document.getElementById("addr-list");
  root.innerHTML = "";
  state.addresses.forEach(function (address) {
    var row = document.createElement("div");
    row.className = "list-row";
    var text = document.createElement("div");
    var title = document.createElement("p");
    title.className = "list-row-title";
    title.textContent = address.label;
    var support = document.createElement("p");
    support.className = "list-row-support";
    support.textContent = address.isDefault ? "Default ship-from" : "Ship-from address";
    text.appendChild(title);
    text.appendChild(support);
    var edit = document.createElement("md-text-button");
    edit.type = "button";
    edit.textContent = "Edit";
    edit.setAttribute("aria-label", "Edit " + address.label);
    /**
     * Opens the Settings address form for this saved address.
     */
    edit.addEventListener("click", function () {
      state.editingAddressId = address.id;
      renderAddressForm("settings-form", address);
    });
    row.appendChild(text);
    row.appendChild(edit);
    root.appendChild(row);
  });
}

/**
 * Loads public settings for the open app.
 */
function loadSettings() {
  return api("GET", "/api/quip/settings").then(function (data) {
    state.settings = data;
    applyBanners();
    return data;
  });
}

/**
 * Loads saved ship-from addresses.
 */
function loadAddresses() {
  return api("GET", "/api/quip/addresses").then(function (data) {
    state.addresses = data.items || [];
    return Promise.all([
      fillAddressSelect("from-select"),
      fillAddressSelect("book-from"),
    ]).then(function () {
      return state.addresses;
    });
  });
}

/*
 * TEMPORARY (issue 18): sign-in is commented out so testing can proceed without login.
 * Restore by uncommenting this block. Do not delete it.
 *
 * Signs in with PocketBase password auth, then sends the user to dummy 2FA.
 *
function signIn() {
  clearFieldErrors(["email", "password"]);
  showError("login-err", "");
  var email = fieldValue("email");
  var password = fieldValue("password");
  if (!email) {
    setFieldError("email", "Enter your email.");
  }
  if (!password) {
    setFieldError("password", "Enter your password.");
  }
  if (!email || !password) {
    return;
  }
  api("POST", "/api/collections/users/auth-with-password", {
    identity: email,
    password: password,
  }).then(function (data) {
    state.token = data.token;
    sessionStorage.setItem(TOKEN_KEY, data.token);
    showScreen("2fa");
    focusOtp(0);
  }).catch(function () {
    setFieldError("email", "Wrong email or password.");
    setFieldError("password", "Wrong email or password.");
    showError("login-err", "Wrong email or password.");
  });
}
 */

/*
 * TEMPORARY (issue 18): two-factor helpers are commented out with login. Restore by uncommenting.
 *
 * Collects the six dummy 2FA digits.
 *
function otpCode() {
  return $all(".otp-box").map(function (box) {
    return String(box.value || "").replace(/\D/g, "").slice(0, 1);
  }).join("");
}

 * Focuses one OTP box.
 *
function focusOtp(index) {
  var boxes = $all(".otp-box");
  if (boxes[index]) {
    boxes[index].focus();
  }
}

 * Submits dummy 2FA. Any six digits proceed.
 *
function verifyTwoFactor() {
  var code = otpCode();
  if (!/^\d{6}$/.test(code)) {
    showError("otp-err", "Enter six digits to continue.");
    return;
  }
  api("POST", "/api/quip/2fa/verify", { code: code }).then(function () {
    return afterVerified();
  }).catch(function (err) {
    showError("otp-err", err.message || "Enter six digits to continue.");
  });
}
 */

/**
 * Records one page-load visit without blocking boot, rate, or booking.
 * The request sets no visitor cookie. Failure is ignored.
 */
function recordVisit() {
  fetch("/api/quip/visit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: "{}",
  }).catch(function () {
    // Counting failure leaves the app usable.
  });
}

/**
 * Loads app data and opens New shipment.
 * TEMPORARY (issue 18): boot calls this directly while login is commented out.
 * After a label-page wipe, refresh re-applies the empty destination form and
 * does not resume a leftover shipment hash.
 */
function afterVerified() {
  recordVisit();
  return loadSettings().then(loadAddresses).then(function () {
    if (!state.boxes.length) {
      state.boxes = [defaultBox()];
    }
    renderBoxes();
    return fillCountrySelect();
  }).then(function () {
    var resumeId = storedShipmentId();
    if (resumeId && !formWasWiped()) {
      showScreen("booked");
      renderBookedWaiting();
      return pollShipment(resumeId, 0);
    }
    if (formWasWiped()) {
      applyWipedShipmentForm();
    }
    showScreen("rate");
  });
}

/*
 * TEMPORARY (issue 18): logout is commented out so testing can proceed without sign-in.
 * Restore by uncommenting this block. Do not delete it.
 *
 * Clears the session and returns to login.
 *
function logOut() {
  api("POST", "/api/quip/logout").catch(function () {
    return null;
  }).then(function () {
    state.token = "";
    sessionStorage.removeItem(TOKEN_KEY);
    showScreen("login");
    setHidden("banner-fixture", true);
  });
}
 */

/**
 * Selects one segmented radio and updates check marks, tabindex, and state.
 */
function selectSegment(group, attr, value, onChange) {
  var buttons = $all("button[" + attr + "]", group);
  buttons.forEach(function (button) {
    var on = button.getAttribute(attr) === value;
    button.setAttribute("aria-checked", on ? "true" : "false");
    button.tabIndex = on ? 0 : -1;
    var check = button.querySelector(".check");
    if (on && !check) {
      var icon = document.createElement("md-icon");
      icon.className = "check";
      icon.textContent = "check";
      button.insertBefore(icon, button.firstChild);
    } else if (!on && check) {
      check.remove();
    }
  });
  onChange(value);
}

/**
 * Binds a segmented radio group for pointer and arrow-key selection.
 */
function bindSegmented(groupId, attr, onChange) {
  var group = document.getElementById(groupId);
  if (!group) {
    return;
  }
  var buttons = $all("button[" + attr + "]", group);
  buttons.forEach(function (button, index) {
    button.tabIndex = button.getAttribute("aria-checked") === "true" ? 0 : -1;
    /**
     * Selects this segment from a pointer click.
     */
    button.addEventListener("click", function () {
      selectSegment(group, attr, button.getAttribute(attr), onChange);
    });
    /**
     * Moves exclusive selection with arrow keys.
     */
    button.addEventListener("keydown", function (event) {
      var next = index;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        next = (index + 1) % buttons.length;
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        next = (index - 1 + buttons.length) % buttons.length;
      } else if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        selectSegment(group, attr, button.getAttribute(attr), onChange);
        return;
      } else {
        return;
      }
      event.preventDefault();
      selectSegment(group, attr, buttons[next].getAttribute(attr), onChange);
      buttons[next].focus();
    });
  });
}

/**
 * Collects the destination fields into a quote address.
 */
function destinationAddress() {
  return {
    name: fieldValue("to-name"),
    company: fieldValue("to-company"),
    phone: fieldValue("to-phone"),
    email: fieldValue("to-email"),
    street: fieldValue("to-address"),
    unit: fieldValue("to-unit"),
    city: fieldValue("to-city"),
    province: fieldValue("to-province"),
    postalCode: fieldValue("to-postal"),
    country: fieldValue("to-country") || "CA",
    locationType: state.locationType,
  };
}

/**
 * Builds the quote payload sent to Freightcom hooks.
 * Destination delivery is always to the entered address.
 */
function buildQuote() {
  return {
    from: selectedFromAddress("from-select"),
    to: destinationAddress(),
    boxes: state.boxes,
    service: state.service,
    signatureRequired: document.getElementById("sig").checked,
    customs: needsCustoms(fieldValue("to-country")) ? {
      products: state.products,
      duties: state.duties,
      classification: fieldValue("classification") || "B2B",
      broker: fieldValue("broker") || "freightcom",
    } : null,
  };
}

/**
 * Returns true when destination country is outside Canada.
 */
function needsCustoms(country) {
  var code = String(country || "CA").trim().toUpperCase();
  return code !== "" && code !== "CA";
}

/**
 * Validates one New shipment field and returns the error message, or empty.
 */
function rateFieldMessage(id) {
  var api = countryApi();
  if (id === "to-name" && api.isBlank(fieldValue("to-name"))) {
    return "Enter the recipient name.";
  }
  if (id === "to-address" && api.isBlank(fieldValue("to-address"))) {
    return "Enter the street address.";
  }
  if (id === "to-postal") {
    return api.postalError(fieldValue("to-postal"), fieldValue("to-country"));
  }
  if (id === "to-city" && api.isBlank(fieldValue("to-city"))) {
    return "Enter the city.";
  }
  if (id === "to-province" && api.isBlank(fieldValue("to-province"))) {
    return "Enter the province or state.";
  }
  if (id === "to-country-input" && !api.countryByCode(typeof QUIP_COUNTRIES === "undefined" ? [] : QUIP_COUNTRIES, fieldValue("to-country"))) {
    return "Choose a country from the list.";
  }
  if (id === "to-email" && needsCustoms(fieldValue("to-country")) && api.isBlank(fieldValue("to-email"))) {
    return "Enter an email. International shipments need an email on both ends.";
  }
  return "";
}

/**
 * Copies rendered box field values into state before validation or quoting.
 */
function syncBoxesFromDom() {
  $all("[data-box]").forEach(function (field) {
    var i = parseInt(field.getAttribute("data-box"), 10);
    if (!state.boxes[i]) {
      return;
    }
    state.boxes[i][field.getAttribute("data-field")] = field.value;
  });
}

/**
 * Puts field-level errors on zero or blank box measurements and quantity.
 * Returns true when every box can be quoted.
 */
function validateBoxes() {
  var helpers = boxApi();
  var ok = true;
  var firstInvalid = null;
  syncBoxesFromDom();
  $all("[data-box]").forEach(function (field) {
    var key = field.getAttribute("data-field");
    var message = key === "quantity" ? helpers.quantityError(field.value) : helpers.measurementError(field.value);
    field.error = !!message;
    field.errorText = message || "";
    if (message) {
      ok = false;
      if (!firstInvalid) {
        firstInvalid = field;
      }
    }
  });
  if (firstInvalid && typeof firstInvalid.focus === "function") {
    firstInvalid.focus();
  }
  return ok;
}

/**
 * Validates New shipment fields on the fields themselves.
 * Fixture mode, including faketoken, counts as shipping-ready even with no live key.
 * Zero box measurements block Get rates with field-level errors.
 */
function validateRateForm() {
  state.rateSubmitted = true;
  showError("rate-err", "");
  var ids = ["to-name", "to-address", "to-postal", "to-city", "to-province", "to-country-input", "to-email"];
  ids.forEach(function (id) {
    setFieldError(id, rateFieldMessage(id));
  });
  if (!state.settings || !(state.settings.freightcomReady || state.settings.fixtures)) {
    showError("fc-missing", "Shipping key is not set. Add it in Settings to get rates.");
    return false;
  }
  if (!selectedFromAddress("from-select")) {
    setFieldError("from-select", "Add a ship-from address first.");
    showError("rate-err", "Add a ship-from address first.");
    focusFirstInvalid(["from-select"].concat(ids));
    return false;
  }
  setFieldError("from-select", "");
  if (needsCustoms(fieldValue("to-country"))) {
    var from = selectedFromAddress("from-select");
    if (!from || !from.email) {
      showError("rate-err", "International shipments need an email on the ship-from address.");
    }
  }
  var invalid = ids.filter(function (id) {
    return !!rateFieldMessage(id);
  });
  if (invalid.length || (needsCustoms(fieldValue("to-country")) && selectedFromAddress("from-select") && !selectedFromAddress("from-select").email)) {
    showError("rate-err", document.getElementById("rate-err").textContent || "Fix the highlighted fields.");
    focusFirstInvalid(ids);
    return false;
  }
  if (!validateBoxes()) {
    showError("rate-err", "Fix the highlighted fields.");
    return false;
  }
  return true;
}

/**
 * Revalidates one New shipment field after blur. Typing does not show errors.
 */
function revalidateRateField(id) {
  setFieldError(id, rateFieldMessage(id));
}

/**
 * Starts Get rates, routing through customs when the destination is outside Canada.
 */
function startGetRates() {
  if (state.ratesBusy) {
    return;
  }
  if (!validateRateForm()) {
    return;
  }
  if (needsCustoms(fieldValue("to-country"))) {
    if (!state.products.length) {
      state.products = [emptyProduct()];
    }
    renderProducts();
    showScreen("customs");
    return;
  }
  requestRates();
}

/**
 * Copies customs product fields from the rendered Material controls into state.
 */
function collectProductsFromDom() {
  $all("#products .product").forEach(function (card, index) {
    if (!state.products[index]) {
      state.products[index] = emptyProduct();
    }
    $all("[data-product]", card).forEach(function (field) {
      var key = field.getAttribute("data-field");
      state.products[index][key] = field.tagName === "MD-CHECKBOX" ? field.checked : field.value;
    });
  });
}

/**
 * Validates customs products then requests rates.
 */
function submitCustoms() {
  state.customsSubmitted = true;
  collectProductsFromDom();
  var firstInvalid = null;
  $all("#products .product").forEach(function (card) {
    $all("[data-product]", card).forEach(function (field) {
      var key = field.getAttribute("data-field");
      var message = "";
      if ((key === "description" || key === "hsCode" || key === "unitValue") && countryApi().isBlank(field.value)) {
        message = key === "description" ? "Enter a product description." : key === "hsCode" ? "Enter an HS code." : "Enter a unit value.";
      }
      if (field.tagName !== "MD-CHECKBOX") {
        setFieldError(field, message);
        if (message && !firstInvalid) {
          firstInvalid = field;
        }
      }
    });
  });
  if (firstInvalid) {
    showError("customs-err", "Each product needs a description, HS code, and unit value.");
    firstInvalid.focus();
    return;
  }
  showError("customs-err", "");
  requestRates();
}

/**
 * Starts a rate request and polls until Freightcom finishes or the budget expires.
 */
function requestRates() {
  state.quote = buildQuote();
  state.rates = [];
  state.selectedRate = null;
  state.ratesBusy = true;
  var getRates = document.getElementById("get-rates");
  var customsRates = document.getElementById("customs-rates");
  if (getRates) {
    getRates.disabled = true;
  }
  if (customsRates) {
    customsRates.disabled = true;
  }
  showScreen("rates");
  setProgress("rate-progress", true);
  showError("rates-err", "");
  setText("rate-summary", rateSummary(state.quote));
  document.getElementById("rate-list").innerHTML = "";
  api("POST", "/api/quip/rates", state.quote).then(function (started) {
    var id = started.request_id || started.id;
    return pollRates(id, 0);
  }).catch(function (err) {
    state.ratesBusy = false;
    setProgress("rate-progress", false);
    if (getRates) {
      getRates.disabled = false;
    }
    if (customsRates) {
      customsRates.disabled = false;
    }
    showError("rates-err", err.message);
  });
}

/**
 * Polls GET /api/quip/rates/{id}. TIMEOUT fixture never completes.
 */
function pollRates(id, attempt) {
  var quote = state.quote || {};
  var to = quote.to || {};
  var query = "?from=" + encodeURIComponent((quote.from && quote.from.label) || "") +
    "&to=" + encodeURIComponent(String(to.postalCode || "").replace(/\s+/g, "")) +
    "&country=" + encodeURIComponent(to.country || "CA") +
    "&boxes=" + encodeURIComponent(String((quote.boxes || []).length)) +
    "&weightKg=" + encodeURIComponent(String((quote.boxes && quote.boxes[0] && quote.boxes[0].weightKg) || ""));
  return api("GET", "/api/quip/rates/" + id + query).then(function (payload) {
    if (payload.done) {
      state.ratesBusy = false;
      setProgress("rate-progress", false);
      var getRatesDone = document.getElementById("get-rates");
      var customsRatesDone = document.getElementById("customs-rates");
      if (getRatesDone) {
        getRatesDone.disabled = false;
      }
      if (customsRatesDone) {
        customsRatesDone.disabled = false;
      }
      state.rates = payload.rates || [];
      if (!state.rates.length) {
        showError("rates-err", "No rates returned.");
        return;
      }
      state.selectedRate = state.rates[0];
      renderRates();
      return;
    }
    if (attempt + 1 >= MAX_POLLS) {
      state.ratesBusy = false;
      setProgress("rate-progress", false);
      showError("rates-err", "Rates timed out. Try again.");
      return;
    }
    return wait(POLL_MS).then(function () {
      return pollRates(id, attempt + 1);
    });
  });
}

/**
 * Builds the rates summary line from the quote.
 */
function rateSummary(quote) {
  var box = (quote.boxes && quote.boxes[0]) || {};
  var to = quote.to || {};
  return (box.weightKg || "") + " kg " + (quote.service || "parcel") +
    " to " + (to.postalCode || "") + " " + (to.city || "") +
    " - " + (to.locationType || "commercial") +
    (quote.signatureRequired ? " - signature" : "");
}

/**
 * Builds the accessible name for one rate option.
 */
function rateAccessibleName(rate) {
  var price = "$" + rate.price + " " + (rate.currency || "CAD");
  var transit = "";
  if (rate.transitDays) {
    transit = ", " + rate.transitDays + " business day" + (Number(rate.transitDays) === 1 ? "" : "s");
  }
  return (rate.name || "Rate") + ", " + price + transit;
}

/**
 * Formats a rate price with currency.
 */
function formatRatePrice(rate) {
  return "$" + rate.price + " " + (rate.currency || "CAD");
}

/**
 * Renders radio rate cards. The cheapest rate is pre-selected.
 */
function renderRates() {
  var root = document.getElementById("rate-list");
  root.innerHTML = "";
  state.rates.forEach(function (rate, index) {
    var card = document.createElement("md-filled-card");
    card.className = "rate" + (index === 0 ? " on" : "");
    card.setAttribute("role", "radio");
    card.setAttribute("aria-checked", index === 0 ? "true" : "false");
    card.setAttribute("aria-label", rateAccessibleName(rate));
    card.tabIndex = index === 0 ? 0 : -1;
    var radio = document.createElement("md-radio");
    radio.name = "rate";
    radio.value = String(index);
    radio.checked = index === 0;
    radio.tabIndex = -1;
    radio.setAttribute("aria-hidden", "true");
    var name = document.createElement("span");
    name.className = "rate-name";
    name.textContent = rate.name;
    var price = document.createElement("span");
    price.className = "rate-price";
    price.textContent = formatRatePrice(rate);
    var eta = document.createElement("span");
    eta.className = "rate-eta";
    eta.textContent = rate.transitDays ? rate.transitDays + " business day" + (Number(rate.transitDays) === 1 ? "" : "s") : "";
    card.appendChild(radio);
    card.appendChild(name);
    card.appendChild(price);
    card.appendChild(eta);
    /**
     * Selects this rate card from a click on the card.
     */
    card.addEventListener("click", function () {
      selectRate(index);
      card.focus();
    });
    /**
     * Moves rate selection with arrow keys. Tab leaves the group once.
     */
    card.addEventListener("keydown", function (event) {
      var next = index;
      if (event.key === "ArrowDown" || event.key === "ArrowRight") {
        next = (index + 1) % state.rates.length;
      } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
        next = (index - 1 + state.rates.length) % state.rates.length;
      } else if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        selectRate(index);
        return;
      } else {
        return;
      }
      event.preventDefault();
      selectRate(next);
      var cards = $all(".rate");
      if (cards[next]) {
        cards[next].focus();
      }
    });
    root.appendChild(card);
  });
}

/**
 * Selects one rate card and updates radio, outline, and roving tabindex.
 */
function selectRate(index) {
  state.selectedRate = state.rates[index];
  $all(".rate").forEach(function (card, i) {
    card.classList.toggle("on", i === index);
    card.setAttribute("aria-checked", i === index ? "true" : "false");
    card.tabIndex = i === index ? 0 : -1;
    var radio = card.querySelector("md-radio");
    if (radio) {
      radio.checked = i === index;
    }
  });
}

/**
 * Opens booking details for the selected rate.
 */
function openBooking() {
  if (!state.selectedRate) {
    showError("rates-err", "Select a rate.");
    return;
  }
  if (!state.bookingAttemptId) {
    state.bookingAttemptId = newId();
  }
  fillAddressSelect("book-from", selectedFromAddress("from-select") && selectedFromAddress("from-select").id);
  setText("pay-total", formatRatePrice(state.selectedRate));
  showScreen("booking");
  showError("book-err", "");
  state.paymentLoading = true;
  state.paymentMethod = null;
  setConfirmEnabled(false);
  setProgress("pay-progress", true);
  setText("pay-method", "Loading payment methods…");
  setHidden("pay-select", true);
  api("GET", "/api/quip/payment-methods").then(function (data) {
    var items = data.items || [];
    state.paymentMethods = items;
    state.paymentLoading = false;
    setProgress("pay-progress", false);
    fillPaymentSelect(items);
    setConfirmEnabled(!!state.paymentMethod);
  }).catch(function (err) {
    state.paymentLoading = false;
    setProgress("pay-progress", false);
    setConfirmEnabled(false);
    showError("book-err", err.message);
  });
}

/**
 * Enables or disables Confirm booking.
 */
function setConfirmEnabled(enabled) {
  var button = document.getElementById("confirm");
  if (button) {
    button.disabled = !enabled;
  }
}

/**
 * Shows payment methods. One method is displayed; more than one can be chosen.
 */
function fillPaymentSelect(items) {
  var select = document.getElementById("pay-select");
  if (!items.length) {
    state.paymentMethod = null;
    setText("pay-method", "No payment method on file");
    setHidden("pay-select", true);
    return;
  }
  if (items.length === 1) {
    state.paymentMethod = items[0];
    setText("pay-method", items[0].label || "Payment method on file");
    setHidden("pay-select", true);
    return;
  }
  setHidden("pay-select", false);
  setText("pay-method", "Choose a payment method on file");
  select.innerHTML = "";
  items.forEach(function (method, index) {
    var option = document.createElement("md-select-option");
    option.value = method.id;
    if (index === 0) {
      option.selected = true;
    }
    var headline = document.createElement("div");
    headline.slot = "headline";
    headline.textContent = method.label || method.type || method.id;
    option.appendChild(headline);
    select.appendChild(option);
  });
  state.paymentMethod = items[0];
  Promise.all($all("md-select-option", select).map(function (option) {
    return option.updateComplete || Promise.resolve();
  })).then(function () {
    return select.updateComplete || Promise.resolve();
  }).then(function () {
    if (typeof select.select === "function") {
      select.select(items[0].id);
    }
  });
  /**
   * Updates the selected payment method when the booking select changes.
   */
  select.onchange = function () {
    var id = fieldValue("pay-select");
    state.paymentMethod = items.filter(function (method) {
      return method.id === id;
    })[0] || items[0];
  };
}

/**
 * Confirms booking and polls until the label is ready.
 */
function confirmBooking() {
  state.bookingSubmitted = true;
  showError("book-err", "");
  if (state.bookingInFlight) {
    return;
  }
  if (state.pickup === "pickup") {
    if (countryApi().isBlank(fieldValue("ready-time"))) {
      setFieldError("ready-time", "Enter a ready time such as 14h.");
    } else {
      setFieldError("ready-time", "");
    }
    if (countryApi().isBlank(fieldValue("closing-time"))) {
      setFieldError("closing-time", "Enter a closing time such as 17h.");
    } else {
      setFieldError("closing-time", "");
    }
    if (countryApi().isBlank(fieldValue("ready-time")) || countryApi().isBlank(fieldValue("closing-time"))) {
      focusFirstInvalid(["ready-time", "closing-time"]);
      return;
    }
  }
  if (state.paymentLoading) {
    showError("book-err", "Payment methods are still loading.");
    return;
  }
  if (!state.paymentMethod) {
    showError("book-err", "No payment method on file. Booking cannot continue.");
    return;
  }
  if (!state.bookingAttemptId) {
    state.bookingAttemptId = newId();
  }
  var booking = {
    paymentMethodId: state.paymentMethod.id,
    pickup: state.pickup,
    readyTime: fieldValue("ready-time"),
    closingTime: fieldValue("closing-time"),
    orderReference: fieldValue("order-ref"),
    declaredValue: fieldValue("declared-value"),
    insurance: document.getElementById("insurance").checked,
    attemptId: state.bookingAttemptId,
  };
  var from = selectedFromAddress("book-from");
  if (from) {
    state.quote.from = from;
  }
  state.bookingInFlight = true;
  setConfirmEnabled(false);
  api("POST", "/api/quip/book", {
    quote: state.quote,
    booking: booking,
    rate: state.selectedRate,
  }).then(function (started) {
    rememberShipment(started.id);
    showScreen("booked");
    setProgress("book-progress", true);
    renderBookedWaiting();
    return pollShipment(started.id, 0);
  }).catch(function (err) {
    state.bookingInFlight = false;
    setConfirmEnabled(true);
    showError("book-err", err.message || "Booking failed");
  });
}

/**
 * Persists the current shipment ID so a refresh can resume polling or reprint.
 */
function rememberShipment(id) {
  if (!id) {
    return;
  }
  sessionStorage.setItem(SHIPMENT_KEY, id);
  if (window.location.hash !== "#shipment=" + id) {
    window.location.hash = "shipment=" + id;
  }
}

/**
 * Clears the persisted shipment ID after New shipment.
 */
function forgetShipment() {
  sessionStorage.removeItem(SHIPMENT_KEY);
  if (window.location.hash.indexOf("#shipment=") === 0) {
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
}

/**
 * Returns the shipment ID stored in session or the URL hash.
 */
function storedShipmentId() {
  var hash = String(window.location.hash || "");
  if (hash.indexOf("#shipment=") === 0) {
    return hash.slice("#shipment=".length);
  }
  return sessionStorage.getItem(SHIPMENT_KEY) || "";
}

/**
 * Polls booking status until labels are stored.
 * Stops when New shipment has forgotten this ID so a late poll cannot restore
 * the label page, copies, or booking state.
 */
function pollShipment(id, attempt) {
  if (storedShipmentId() !== id) {
    return Promise.resolve();
  }
  rememberShipment(id);
  return api("GET", "/api/quip/shipments/" + id).then(function (payload) {
    if (storedShipmentId() !== id) {
      return;
    }
    if (payload.status === "booked") {
      state.shipment = payload;
      state.bookingInFlight = false;
      setProgress("book-progress", false);
      setHidden("booked-resume", true);
      renderBooked();
      return;
    }
    if (payload.status === "failed") {
      if (storedShipmentId() !== id) {
        return;
      }
      state.bookingInFlight = false;
      setProgress("book-progress", false);
      renderBookedWaiting();
      setHidden("booked-resume", true);
      showError("booked-err", "Booking failed");
      return;
    }
    if (attempt + 1 >= MAX_POLLS) {
      renderBookedWaiting();
      showError("booked-err", "");
    }
    var delay = attempt + 1 >= MAX_POLLS ? 3000 : POLL_MS;
    return wait(delay).then(function () {
      if (storedShipmentId() !== id) {
        return;
      }
      return pollShipment(id, attempt + 1);
    });
  }).catch(function (err) {
    if (storedShipmentId() !== id) {
      return;
    }
    if (err.status === 404) {
      forgetShipment();
      showError("booked-err", "That shipment is no longer available.");
      return;
    }
    showError("booked-err", err.message || "Booking failed");
    return wait(3000).then(function () {
      if (storedShipmentId() !== id) {
        return;
      }
      return pollShipment(id, attempt + 1);
    });
  });
}

/**
 * Shows the processing header and empty work panel while labels are not ready.
 * The centred confirmation card is not used.
 */
function renderBookedWaiting() {
  setHidden("booked-check", true);
  setText("booked-title", "Shipment booked");
  setText("booked-support", "Waiting for the label…");
  setText("booked-ref", "");
  setText("booked-carrier", "");
  setText("booked-pick-label", "Pickup");
  setText("booked-pick", "");
  setHidden("bol", true);
  setHidden("customs-doc", true);
  setPrintEnabled(false);
  state.selectedBoxes = [];
  var rows = document.getElementById("label-rows");
  if (rows) {
    rows.innerHTML = "";
  }
  setText("label-summary", "");
  setText("label-pos", "1 of 1");
  setHidden("booked-resume", false);
  setHidden("print-note", true);
}

/**
 * Enables or disables both Print label buttons while a booking is processing.
 */
function setPrintEnabled(enabled) {
  var expanded = document.getElementById("print-label");
  var compact = document.getElementById("print-label-compact");
  if (expanded) {
    expanded.disabled = !enabled;
  }
  if (compact) {
    compact.disabled = !enabled;
  }
}

/**
 * Hides the booked footer when no live processing, print, or error line is showing.
 * Copies left the footer, so an empty strip and divider must not remain.
 */
function updateBookedFooter() {
  var footer = document.getElementById("booked-footer");
  if (!footer) {
    return;
  }
  var note = document.getElementById("print-note");
  var resume = document.getElementById("booked-resume");
  var err = document.getElementById("booked-err");
  var visible = (note && !note.hidden) || (resume && !resume.hidden) || (err && !err.hidden);
  footer.hidden = !visible;
}

/**
 * Updates the copies-rule line under the label rows and the labels selection summary.
 */
function updateCopiesUi() {
  var panel = bookedPanel();
  setText("copies-rule", panel.copiesRuleText(state.selectedBoxes));
  setText("label-summary", state.selectedBoxes.length ? panel.labelSummary(state.selectedBoxes) : "");
}

/**
 * Syncs Previewing/Ready text, selected-row state, and accessible names with the preview.
 */
function syncLabelRows() {
  var panel = bookedPanel();
  $all(".label-row").forEach(function (row) {
    var index = parseInt(row.getAttribute("data-box-row"), 10);
    var previewing = index === state.labelIndex;
    var selected = !!state.selectedBoxes[index];
    row.classList.toggle("previewing", previewing);
    if (previewing) {
      row.setAttribute("aria-current", "true");
    } else {
      row.removeAttribute("aria-current");
    }
    row.setAttribute("aria-label", panel.labelRowName(index, selected, previewing));
    var status = row.querySelector(".label-status");
    if (status) {
      status.textContent = panel.labelStatus(previewing);
    }
    var checkbox = row.querySelector("md-checkbox");
    if (checkbox && checkbox.checked !== selected) {
      checkbox.checked = selected;
    }
  });
}

/**
 * Builds one print-selection row per box. Row activation previews; the checkbox does not.
 */
function renderLabelRows() {
  var root = document.getElementById("label-rows");
  var panel = bookedPanel();
  if (!root) {
    return;
  }
  root.innerHTML = "";
  state.selectedBoxes.forEach(function (selected, index) {
    var boxNumber = index + 1;
    var row = document.createElement("div");
    row.className = "label-row";
    row.setAttribute("role", "row");
    row.setAttribute("tabindex", "0");
    row.setAttribute("data-box-row", String(index));
    row.innerHTML =
      '<span role="cell" class="label-print-cell"></span>' +
      '<span role="cell">Box ' + boxNumber + "</span>" +
      '<span role="cell">Label ' + boxNumber + "</span>" +
      '<span role="cell" class="label-status">' + panel.labelStatus(index === state.labelIndex) + "</span>" +
      '<span role="cell" class="label-chevron" aria-hidden="true"><md-icon>chevron_right</md-icon></span>';
    var checkbox = document.createElement("md-checkbox");
    checkbox.checked = selected;
    checkbox.setAttribute("touch-target", "wrapper");
    checkbox.setAttribute("aria-label", "Print Box " + boxNumber);
    /**
     * Keeps checkbox activation from also previewing the row.
     */
    checkbox.addEventListener("click", function (event) {
      event.stopPropagation();
      /**
       * Reads the toggled checkbox after Material updates checked, without changing preview.
       */
      window.setTimeout(function () {
        var idx = parseInt(row.getAttribute("data-box-row"), 10);
        state.selectedBoxes[idx] = !!checkbox.checked;
        updateCopiesUi();
        syncLabelRows();
      }, 0);
    });
    /**
     * Toggles print selection without changing the previewed label.
     */
    checkbox.addEventListener("change", function (event) {
      event.stopPropagation();
      var idx = parseInt(row.getAttribute("data-box-row"), 10);
      state.selectedBoxes[idx] = !!event.currentTarget.checked;
      updateCopiesUi();
      syncLabelRows();
    });
    row.querySelector(".label-print-cell").appendChild(checkbox);
    /**
     * Previews this box label. Print selection stays on the checkbox.
     */
    row.addEventListener("click", function (event) {
      if (eventHitsCheckbox(event)) {
        return;
      }
      showLabel(index);
    });
    /**
     * Lets keyboard users preview the focused row with Enter or Space.
     */
    row.addEventListener("keydown", function (event) {
      if (eventHitsCheckbox(event)) {
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        showLabel(index);
      }
    });
    root.appendChild(row);
  });
  syncLabelRows();
}

/**
 * Renders the booked header, work panel, label rows, and white label preview.
 */
function renderBooked() {
  var shipment = state.shipment;
  var panel = bookedPanel();
  var booking = (shipment.payload && shipment.payload.booking) || {};
  setHidden("booked-check", false);
  setText("booked-title", "Shipment booked");
  setText("booked-support", panel.supportLine(shipment.reference, shipment.carrier, booking));
  setText("booked-ref", shipment.reference || "");
  setText("booked-carrier", shipment.carrier || "");
  setText("booked-pick-label", booking.pickup === "drop" ? "Drop-off" : "Pickup");
  setText("booked-pick", panel.pickupFieldValue(booking));
  var count = shipment.labelCount || 1;
  state.labelIndex = 0;
  state.selectedBoxes = [];
  for (var i = 0; i < count; i++) {
    state.selectedBoxes.push(true);
  }
  setHidden("bol", !shipment.hasBol);
  setHidden("customs-doc", !shipment.hasCustoms);
  setPrintEnabled(true);
  setHidden("booked-resume", true);
  showError("booked-err", "");
  updateCopiesUi();
  renderLabelRows();
  showLabel(0);
}

/**
 * Shows one 4x6 label in the white preview and marks that box as Previewing.
 * Clears the print onload handler so reloading the preview does not open the print dialog.
 * Previous/next and row activation share this path so the Previewing row stays in sync.
 */
function showLabel(index) {
  var count = (state.shipment && state.shipment.labelCount) || 1;
  state.labelIndex = Math.max(0, Math.min(index, count - 1));
  setText("label-pos", (state.labelIndex + 1) + " of " + count);
  syncLabelRows();
  var frame = document.getElementById("label-frame");
  frame.onload = null;
  apiBlob("/api/quip/shipments/" + state.shipment.id + "/documents/label?index=" + state.labelIndex).then(function (blob) {
    frame.src = URL.createObjectURL(blob);
    return renderLabelPreview(blob);
  }).catch(function (err) {
    showError("booked-err", err.message);
  });
}

/**
 * Draws the Freightcom PDF onto a white canvas so the preview stays paper-white.
 */
function renderLabelPreview(blob) {
  return blob.arrayBuffer().then(function (buffer) {
    return import("/js/pdfjs/pdf.min.js").then(function (pdfjs) {
      pdfjs.GlobalWorkerOptions.workerSrc = "/js/pdfjs/pdf.worker.min.js";
      return pdfjs.getDocument({ data: buffer }).promise;
    });
  }).then(function (pdf) {
    return pdf.getPage(1);
  }).then(function (page) {
    var canvas = document.getElementById("label-canvas");
    var viewport = page.getViewport({ scale: 1.5 });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    var context = canvas.getContext("2d");
    context.fillStyle = "#FFFFFF";
    context.fillRect(0, 0, canvas.width, canvas.height);
    return page.render({ canvasContext: context, viewport: viewport }).promise;
  });
}

/**
 * Prints selected labels. Subset prints one copy each; all selected uses copies.
 * A successful print shows the live print note in the booked footer.
 */
function printLabels() {
  var panel = bookedPanel();
  var selected = panel.selectedIndexes(state.selectedBoxes);
  if (!selected.length) {
    showError("booked-err", "Select at least one box to print.");
    return;
  }
  var allSelected = panel.allSelected(state.selectedBoxes);
  var copies = panel.printCopyCount(state.selectedBoxes, fieldValue("copies"));
  var note = document.getElementById("print-note");
  note.hidden = false;
  note.textContent = (allSelected
    ? "Printing " + copies + " cop" + (copies === 1 ? "y" : "ies") + " of each label."
    : "Printing one copy of each selected box.") + " The next label waits until the print dialog closes.";
  updateBookedFooter();
  var frame = document.getElementById("label-frame");
  var jobs = [];
  selected.forEach(function (index) {
    for (var c = 0; c < copies; c++) {
      jobs.push(index);
    }
  });
  printJobQueue(jobs, 0, frame);
}

/**
 * Prints one PDF page at a time through the browser.
 * The next page starts only after the print dialog closes.
 */
function printJobQueue(jobs, offset, frame) {
  if (offset >= jobs.length) {
    frame.onload = null;
    showLabel(state.labelIndex);
    return;
  }
  apiBlob("/api/quip/shipments/" + state.shipment.id + "/documents/label?index=" + jobs[offset]).then(function (blob) {
    var advanced = false;
    /**
     * Advances the print queue after the print dialog closes.
     */
    function advance() {
      if (advanced) {
        return;
      }
      advanced = true;
      window.removeEventListener("afterprint", advance);
      if (frame.contentWindow) {
        frame.contentWindow.removeEventListener("afterprint", advance);
      }
      printJobQueue(jobs, offset + 1, frame);
    }
    frame.onload = function () {
      try {
        var win = frame.contentWindow;
        if (win) {
          win.addEventListener("afterprint", advance);
        }
        window.addEventListener("afterprint", advance);
        frame.contentWindow.print();
      } catch (err) {
        window.open(frame.src);
        advance();
      }
    };
    frame.src = URL.createObjectURL(blob);
  });
}

/**
 * Opens a stored BOL or customs PDF.
 */
function openDocument(kind) {
  apiBlob("/api/quip/shipments/" + state.shipment.id + "/documents/" + kind).then(function (blob) {
    window.open(URL.createObjectURL(blob));
  }).catch(function (err) {
    showError("booked-err", err.message);
  });
}

/**
 * Clears destination structured fields and their errors for address reentry.
 * Country returns to Canada. Ship-from selection is left unchanged.
 * Parse applying is set so programmatic clears do not mark fields hand-edited.
 */
function clearDestinationFields() {
  state.destParse.applying = true;
  DEST_FIELD_IDS.forEach(function (id) {
    setFieldValue(id, "");
    setFieldError(id, "");
  });
  setFieldValue("to-country", "CA");
  setFieldError("to-country-input", "");
  setFieldError("to-email", "");
  showError("rate-err", "");
  showError("places-err", "");
  setHidden("places-list", true);
  closeCountryList();
  state.destParse.applying = false;
}

/**
 * Clears the destination paste textarea and parse residue flags.
 * A later blur must not refill wiped structured fields from leftover paste text.
 */
function clearPasteAddress() {
  setFieldValue("to-paste", "");
  var field = document.getElementById("to-paste");
  if (field) {
    field.error = false;
    field.errorText = "";
  }
  state.destParse = { applied: false, handEdited: {}, applying: false };
}

/**
 * Resets the box list to one empty box with the same starting measurements as a fresh form.
 * Dimensions and weight return to the empty-box zeros. Undo state is dropped.
 */
function clearBoxes() {
  state.boxes = [defaultBox()];
  state.pendingBoxUndo = null;
  renderBoxes();
}

/**
 * Clears selected rate, shipment id, label preview, copies, and booking fields.
 * Ship-from selection, Settings, API keys, and the diagnostic log are not touched.
 */
function clearRatesAndBooking() {
  state.quote = null;
  state.rates = [];
  state.selectedRate = null;
  state.shipment = null;
  state.products = [];
  state.bookingAttemptId = "";
  state.bookingInFlight = false;
  state.labelIndex = 0;
  state.selectedBoxes = [];
  state.paymentMethod = null;
  state.paymentMethods = [];
  state.paymentLoading = false;
  state.rateSubmitted = false;
  state.customsSubmitted = false;
  state.bookingSubmitted = false;
  state.ratesBusy = false;
  state.duties = "ddp";
  state.pickup = "pickup";
  forgetShipment();
  hideSnackbar();
  setFieldValue("copies", "1");
  setFieldValue("order-ref", "");
  setFieldValue("declared-value", "");
  setFieldValue("ready-time", "14h");
  setFieldValue("closing-time", "17h");
  var insurance = document.getElementById("insurance");
  if (insurance) {
    insurance.checked = true;
  }
  selectSegment(document.getElementById("duty-group"), "data-duty", "ddp", function (value) {
    state.duties = value;
  });
  selectSegment(document.getElementById("pick-group"), "data-pick", "pickup", function (value) {
    state.pickup = value;
    setHidden("times", value !== "pickup");
  });
  var rateList = document.getElementById("rate-list");
  if (rateList) {
    rateList.innerHTML = "";
  }
  var products = document.getElementById("products");
  if (products) {
    products.innerHTML = "";
  }
  clearLabelPreview();
  renderBookedWaiting();
  showError("rates-err", "");
  showError("book-err", "");
  showError("customs-err", "");
  showError("booked-err", "");
}

/**
 * Drops the previous label canvas and print frame so a later booking cannot flash a stale PDF.
 */
function clearLabelPreview() {
  var canvas = document.getElementById("label-canvas");
  var frame = document.getElementById("label-frame");
  if (canvas) {
    var context = canvas.getContext("2d");
    if (context) {
      context.clearRect(0, 0, canvas.width, canvas.height);
    }
    canvas.width = 0;
    canvas.height = 0;
  }
  if (frame) {
    frame.onload = null;
    frame.removeAttribute("src");
  }
}

/**
 * Records that the label-page New shipment wipe ran, so refresh and Back
 * cannot restore destination, paste, box, or booking data from this session.
 */
function rememberFormWipe() {
  try {
    sessionStorage.setItem(FORM_WIPE_KEY, "1");
  } catch (err) {
    // sessionStorage may be unavailable; the in-memory wipe still ran.
  }
}

/**
 * Returns whether this session still holds a label-page form wipe.
 */
function formWasWiped() {
  try {
    return sessionStorage.getItem(FORM_WIPE_KEY) === "1";
  } catch (err) {
    return false;
  }
}

/**
 * Drops the wipe flag after the user starts a new destination so a later
 * in-progress refresh is not treated as the post-label empty form.
 */
function forgetFormWipe() {
  try {
    sessionStorage.removeItem(FORM_WIPE_KEY);
  } catch (err) {
    // sessionStorage may be unavailable.
  }
}

/**
 * Re-applies the label-page wipe after refresh or Back so wiped address data
 * cannot return from bfcache or browser form restoration.
 * wipingForm blocks change handlers from dropping the session wipe flag.
 */
function applyWipedShipmentForm() {
  wipingForm = true;
  clearDestinationFields();
  clearPasteAddress();
  clearBoxes();
  clearRatesAndBooking();
  rememberFormWipe();
  wipingForm = false;
}

/**
 * Focuses the first required destination field after New shipment wipe.
 * Paste address stays optional, so Recipient name is the reentry start.
 */
function focusFirstAddressField() {
  var field = document.getElementById("to-name");
  if (field && typeof field.focus === "function") {
    field.focus();
  }
}

/**
 * Starts a new shipment from the booked label page.
 * Destination, paste, boxes, rates, and booking/label state are wiped.
 * Ship-from selection and Settings stay. The app-bar New shipment action
 * still returns to the in-progress form without this wipe.
 */
function newShipment() {
  wipingForm = true;
  clearDestinationFields();
  clearPasteAddress();
  clearBoxes();
  clearRatesAndBooking();
  rememberFormWipe();
  wipingForm = false;
  showScreen("rate");
  focusFirstAddressField();
}

/**
 * Pretty-prints a log payload for the expanded entry and the copy button.
 */
function formatLogJson(value) {
  if (value == null || value === "") {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch (err) {
    return String(value);
  }
}

/**
 * Builds the bug-report text for one diagnostic entry.
 */
function logEntryReport(entry) {
  return formatLogJson(entry);
}

/**
 * Shows the locked gate or the unlocked log body.
 */
function renderLogGate() {
  var unlocked = !!state.logUnlocked;
  setHidden("log-gate", unlocked);
  setHidden("log-unlocked", !unlocked);
  setHidden("log-support", !unlocked);
  setHidden("log-retention", !unlocked);
}

/**
 * Locked supporting text for the Settings Visitors row.
 * Settings cannot assume a log unlock is still active after leaving Log.
 */
function visitorsLockedText() {
  return "Count is locked. Unlock with the same password as the API log.";
}

/**
 * Formats the Diagnostics Visitors supporting text from a gated summary.
 */
function visitorsCountText(data) {
  var todayUnique = data && data.todayUnique != null ? data.todayUnique : 0;
  var todayVisits = data && data.todayVisits != null ? data.todayVisits : 0;
  var last7Unique = data && data.last7Unique != null ? data.last7Unique : 0;
  return "Today " + todayUnique + " unique · " + todayVisits + " visits · last 7 days " + last7Unique + " unique. Approximate.";
}

/**
 * Shows the locked Visitors gate or the unlocked counts.
 */
function renderVisitorsGate() {
  var unlocked = !!state.visitorsUnlocked;
  setHidden("visitors-gate", unlocked);
  setHidden("visitors-unlocked", !unlocked);
  setHidden("visitors-screen-support", !unlocked);
}

/**
 * Clears the Visitors password field so the typed value is not left on the screen.
 */
function clearVisitorsPassword() {
  setFieldValue("visitors-password", "");
  setFieldError("visitors-password", "");
  showError("visitors-gate-err", "");
}

/**
 * Loads visitor counts into Settings. Locked or failed reads never block Settings.
 */
function loadVisitorsRow() {
  setText("visitors-support", visitorsLockedText());
  return api("GET", "/api/quip/log/status").then(function (status) {
    if (!status || !status.unlocked) {
      setText("visitors-support", visitorsLockedText());
      return null;
    }
    return api("GET", "/api/quip/visitors").then(function (data) {
      setText("visitors-support", visitorsCountText(data));
      setText("visitors-counts", visitorsCountText(data));
    });
  }).catch(function (err) {
    if (err && err.status === 401) {
      setText("visitors-support", visitorsLockedText());
      return;
    }
    setText("visitors-support", "Count unavailable");
  });
}

/**
 * Loads gated visitor counts onto the Visitors screen.
 * A 401 returns the screen to the locked gate.
 */
function loadVisitorsScreen() {
  showError("visitors-err", "");
  return api("GET", "/api/quip/visitors").then(function (data) {
    setText("visitors-counts", visitorsCountText(data));
    setText("visitors-support", visitorsCountText(data));
  }).catch(function (err) {
    if (err && err.status === 401) {
      state.visitorsUnlocked = false;
      state.logUnlocked = false;
      renderVisitorsGate();
      return;
    }
    setText("visitors-counts", "Count unavailable");
    showError("visitors-err", "Count unavailable");
  });
}

/**
 * Loads gate status and either the locked Visitors form or the counts.
 */
function openVisitorsScreen() {
  clearVisitorsPassword();
  return api("GET", "/api/quip/log/status").then(function (status) {
    var ready = !!(status && status.userReady);
    setHidden("visitors-setup", ready);
    var unlock = document.getElementById("visitors-unlock");
    if (unlock) {
      unlock.disabled = !ready;
    }
    state.visitorsUnlocked = !!(status && status.unlocked && ready);
    state.logUnlocked = state.visitorsUnlocked;
    renderVisitorsGate();
    if (!ready) {
      setHidden("visitors-setup", false);
    }
    if (state.visitorsUnlocked) {
      return loadVisitorsScreen();
    }
    return null;
  }).catch(function (err) {
    state.visitorsUnlocked = false;
    renderVisitorsGate();
    showError("visitors-gate-err", err.message);
  });
}

/**
 * Submits the user password to the same log unlock endpoint. The password is not stored.
 */
function unlockVisitors() {
  var password = fieldValue("visitors-password");
  if (!String(password || "").trim()) {
    setFieldError("visitors-password", "Enter your user password.");
    return;
  }
  setFieldError("visitors-password", "");
  showError("visitors-gate-err", "");
  api("POST", "/api/quip/log/unlock", { password: password }).then(function () {
    clearVisitorsPassword();
    state.visitorsUnlocked = true;
    state.logUnlocked = true;
    renderVisitorsGate();
    return loadVisitorsScreen();
  }).catch(function (err) {
    clearVisitorsPassword();
    state.visitorsUnlocked = false;
    state.logUnlocked = false;
    renderVisitorsGate();
    if (err.status === 403) {
      setHidden("visitors-setup", false);
      setHidden("visitors-gate-copy", true);
    }
    setFieldError("visitors-password", err.message || "Wrong password.");
  });
}

/**
 * Toggles password visibility on the locked Visitors field.
 */
function toggleVisitorsPasswordVisibility() {
  var field = document.getElementById("visitors-password");
  var button = document.getElementById("visitors-password-toggle");
  if (!field || !button) {
    return;
  }
  var hidden = field.type !== "text";
  field.type = hidden ? "text" : "password";
  button.setAttribute("aria-label", hidden ? "Hide password" : "Show password");
  var icon = button.querySelector("md-icon");
  if (icon) {
    icon.textContent = hidden ? "visibility_off" : "visibility";
  }
}

/**
 * Clears the password field so the typed value is not left on the screen.
 */
function clearLogPassword() {
  setFieldValue("log-password", "");
  setFieldError("log-password", "");
  showError("log-gate-err", "");
}

/**
 * Ends the log session on the server and returns Log and Visitors to the locked gate.
 * Leaving Log or Visitors also calls this so unlock does not survive another screen.
 */
function dropLogUnlock() {
  state.logUnlocked = false;
  state.visitorsUnlocked = false;
  state.logEntries = [];
  clearLogPassword();
  clearVisitorsPassword();
  renderLogGate();
  renderVisitorsGate();
  setText("visitors-support", visitorsLockedText());
  api("POST", "/api/quip/log/lock", {}).catch(function () {
    // A failed lock still hides the log locally; the cookie expires on its own.
  });
}

/**
 * Loads gate status and either the locked form or the log entries.
 */
function openLogScreen() {
  clearLogPassword();
  return api("GET", "/api/quip/log/status").then(function (status) {
    var ready = !!(status && status.userReady);
    setHidden("log-setup", ready);
    var unlock = document.getElementById("log-unlock");
    if (unlock) {
      unlock.disabled = !ready;
    }
    state.logUnlocked = !!(status && status.unlocked && ready);
    renderLogGate();
    if (!ready) {
      setHidden("log-setup", false);
    }
    if (state.logUnlocked) {
      return loadApiLog();
    }
    return null;
  }).catch(function (err) {
    state.logUnlocked = false;
    renderLogGate();
    showError("log-gate-err", err.message);
  });
}

/**
 * Submits the user password to the server. The password is not stored in state.
 */
function unlockLog() {
  var password = fieldValue("log-password");
  if (!String(password || "").trim()) {
    setFieldError("log-password", "Enter your user password.");
    return;
  }
  setFieldError("log-password", "");
  showError("log-gate-err", "");
  api("POST", "/api/quip/log/unlock", { password: password }).then(function () {
    clearLogPassword();
    state.logUnlocked = true;
    renderLogGate();
    return loadApiLog();
  }).catch(function (err) {
    clearLogPassword();
    state.logUnlocked = false;
    renderLogGate();
    if (err.status === 403) {
      setHidden("log-setup", false);
      setHidden("log-gate-copy", true);
    }
    setFieldError("log-password", err.message || "Wrong password.");
  });
}

/**
 * Toggles password visibility on the locked log field.
 */
function toggleLogPasswordVisibility() {
  var field = document.getElementById("log-password");
  var button = document.getElementById("log-password-toggle");
  if (!field || !button) {
    return;
  }
  var hidden = field.type !== "text";
  field.type = hidden ? "text" : "password";
  button.setAttribute("aria-label", hidden ? "Hide password" : "Show password");
  var icon = button.querySelector("md-icon");
  if (icon) {
    icon.textContent = hidden ? "visibility_off" : "visibility";
  }
}

/**
 * Loads diagnostic log entries for the current filter.
 * A 401 returns the screen to the locked gate.
 */
function loadApiLog() {
  var query = state.logKind ? ("?kind=" + encodeURIComponent(state.logKind)) : "";
  showError("log-err", "");
  return api("GET", "/api/quip/api-log" + query).then(function (data) {
    state.logEntries = data.items || [];
    var retention = data.retention || {};
    setText(
      "log-retention",
      "Retention: last " + (retention.maxEntries || 500) + " entries, and at most " +
        Math.round((retention.maxBytes || 2097152) / (1024 * 1024)) + " MB."
    );
    renderApiLog();
  }).catch(function (err) {
    if (err.status === 401) {
      state.logUnlocked = false;
      renderLogGate();
      return;
    }
    showError("log-err", err.message);
  });
}

/**
 * Renders diagnostic entries as expandable list rows, newest first.
 */
function renderApiLog() {
  var root = document.getElementById("log-list");
  if (!root) {
    return;
  }
  root.innerHTML = "";
  setHidden("log-empty", state.logEntries.length > 0);
  state.logEntries.forEach(function (entry) {
    var row = document.createElement("div");
    row.className = "log-entry" + (entry.error || (entry.status && entry.status >= 400) ? " error" : "");
    var head = document.createElement("div");
    head.className = "log-entry-head";
    var text = document.createElement("div");
    text.className = "log-entry-text";
    var kind = document.createElement("div");
    kind.className = "log-kind";
    kind.textContent = (entry.kind || "call") + " · " + (entry.method || "") + " " + (entry.endpoint || "");
    var meta = document.createElement("div");
    meta.className = "log-meta";
    meta.textContent = (entry.ts || "") + " · env=" + (entry.env || "") +
      (entry.status != null ? " · " + entry.status : "") +
      (entry.elapsedMs != null ? " · " + entry.elapsedMs + " ms" : "") +
      (entry.ref ? " · " + entry.ref : "");
    text.appendChild(kind);
    text.appendChild(meta);
    var expand = document.createElement("md-text-button");
    expand.type = "button";
    expand.textContent = state.logOpenId === entry.id ? "Hide" : "Expand";
    expand.setAttribute("aria-expanded", state.logOpenId === entry.id ? "true" : "false");
    /**
     * Toggles the request and response for this diagnostic entry.
     */
    expand.addEventListener("click", function () {
      state.logOpenId = state.logOpenId === entry.id ? "" : entry.id;
      renderApiLog();
    });
    head.appendChild(text);
    head.appendChild(expand);
    row.appendChild(head);
    if (state.logOpenId === entry.id) {
      var detail = document.createElement("div");
      detail.className = "log-detail";
      var reqLabel = document.createElement("p");
      reqLabel.className = "group-label";
      reqLabel.textContent = "Request";
      var reqPre = document.createElement("pre");
      reqPre.textContent = formatLogJson({
        url: entry.url,
        method: entry.method,
        payload: entry.request,
      });
      var resLabel = document.createElement("p");
      resLabel.className = "group-label";
      resLabel.textContent = "Response";
      var resPre = document.createElement("pre");
      resPre.textContent = formatLogJson({
        status: entry.status,
        body: entry.response,
        error: entry.error,
        elapsedMs: entry.elapsedMs,
      });
      var copy = document.createElement("md-outlined-button");
      copy.type = "button";
      copy.textContent = "Copy";
      /**
       * Copies this entry so it can be pasted into a bug report.
       */
      copy.addEventListener("click", function () {
        copyLogEntry(entry);
      });
      detail.appendChild(reqLabel);
      detail.appendChild(reqPre);
      detail.appendChild(resLabel);
      detail.appendChild(resPre);
      detail.appendChild(copy);
      row.appendChild(detail);
    }
    root.appendChild(row);
  });
}

/**
 * Copies one diagnostic entry to the clipboard for a bug report.
 */
function copyLogEntry(entry) {
  var text = logEntryReport(entry);
  /**
   * Shows the copied confirmation after a successful clipboard write.
   */
  function copied() {
    showSnackbar("Copied");
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(copied).catch(function () {
      fallbackCopy(text);
      copied();
    });
    return;
  }
  fallbackCopy(text);
  copied();
}

/**
 * Copies text with a temporary textarea when the clipboard API is unavailable.
 */
function fallbackCopy(text) {
  var area = document.createElement("textarea");
  area.value = text;
  document.body.appendChild(area);
  area.select();
  try {
    document.execCommand("copy");
  } catch (err) {
    showError("log-err", "Could not copy the log entry.");
  }
  document.body.removeChild(area);
}

/**
 * Downloads the raw diagnostic JSONL file.
 */
function downloadApiLog() {
  var headers = {};
  if (state.token) {
    headers.Authorization = state.token;
  }
  fetch("/api/quip/api-log/download", { headers: headers, credentials: "same-origin" }).then(function (res) {
    if (res.status === 401) {
      state.logUnlocked = false;
      renderLogGate();
      throw new Error("API log is locked.");
    }
    if (!res.ok) {
      throw new Error("Could not download the log.");
    }
    return res.blob();
  }).then(function (blob) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "quip-api-log.jsonl";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }).catch(function (err) {
    showError("log-err", err.message || "Could not download the log.");
  });
}

/**
 * Formats a masked key for the Settings list row. Full keys never appear.
 */
function maskedKeyLabel(mask) {
  if (!mask || !mask.set) {
    return "Not set";
  }
  var display = String(mask.display || "");
  var last = display.replace(/^Set \.\.\.\./, "");
  return last ? "Masked ···" + last : "Masked";
}

/**
 * Fills Settings fields from public masked settings.
 * Visitor counts load with Settings and never block the form.
 */
function fillSettingsForm() {
  var settings = state.settings || {};
  setText("fc-key-display", maskedKeyLabel(settings.freightcomApiKey));
  setText("places-key-display", maskedKeyLabel(settings.googlePlacesKey));
  setFieldValue("environment", settings.environment || "test");
  setFieldValue("replace-key-entry", "");
  renderAddressList();
  loadVisitorsRow();
}

/**
 * Settings save has no Default box fields left to validate.
 */
function validateSettingsForm() {
  state.settingsSubmitted = true;
  return true;
}

/**
 * Saves Settings, including optional replacement keys.
 * The payload no longer includes defaultBox. The server clears any stored value.
 */
function saveSettings(extra) {
  if (!extra && !validateSettingsForm()) {
    return Promise.resolve();
  }
  var body = extra || {};
  body.environment = fieldValue("environment") || "test";
  return api("POST", "/api/quip/settings", body).then(function (data) {
    state.settings = data;
    applyBanners();
    fillSettingsForm();
    showSnackbar("Saved");
  }).catch(function (err) {
    showError("settings-err", err.message);
  });
}

/**
 * Opens the replace-key dialog for Freightcom or Places.
 */
function openReplaceDialog(kind) {
  state.replaceKind = kind;
  setText("replace-headline", kind === "places" ? "Replace Places key" : "Replace shipping key");
  setFieldValue("replace-key-entry", "");
  setFieldError("replace-key-entry", "");
  var dialog = document.getElementById("replace-dialog");
  if (dialog && typeof dialog.show === "function") {
    dialog.show();
  }
}

/**
 * Saves the replacement key from the dialog. The typed value is never shown again.
 */
function saveReplaceKey() {
  var value = fieldValue("replace-key-entry");
  if (countryApi().isBlank(value)) {
    setFieldError("replace-key-entry", "Enter the new key.");
    document.getElementById("replace-key-entry").focus();
    return;
  }
  var extra = {};
  if (state.replaceKind === "places") {
    extra.googlePlacesKey = value;
  } else {
    extra.freightcomApiKey = value;
  }
  var dialog = document.getElementById("replace-dialog");
  if (dialog && typeof dialog.close === "function") {
    dialog.close();
  }
  setFieldValue("replace-key-entry", "");
  saveSettings(extra);
}

/**
 * Opens the destructive clear confirmation for Freightcom or Places.
 */
function openClearDialog(kind) {
  state.clearKind = kind;
  var freightcom = kind !== "places";
  setText("clear-headline", freightcom ? "Clear shipping key?" : "Clear Places key?");
  setText("clear-copy", freightcom
    ? "Rates and booking stay disabled until a shipping key is saved again."
    : "Address entry stays plain text until a Places key is saved again.");
  setText("clear-confirm", freightcom ? "Clear shipping key" : "Clear Places key");
  var dialog = document.getElementById("clear-dialog");
  if (dialog && typeof dialog.show === "function") {
    dialog.show();
  }
}

/**
 * Clears the confirmed API key.
 */
function confirmClearKey() {
  var extra = state.clearKind === "places" ? { clearGooglePlacesKey: true } : { clearFreightcomApiKey: true };
  var dialog = document.getElementById("clear-dialog");
  if (dialog && typeof dialog.close === "function") {
    dialog.close();
  }
  saveSettings(extra);
}

/**
 * Debounced Places autocomplete on the destination address.
 */
function onAddressInput() {
  if (!state.settings || !state.settings.placesReady) {
    setHidden("places-list", true);
    return;
  }
  clearTimeout(state.placesTimer);
  state.placesTimer = setTimeout(searchPlaces, 250);
}

/**
 * Requests Places predictions through the server proxy.
 */
function searchPlaces() {
  var input = fieldValue("to-address");
  if (!input) {
    setHidden("places-list", true);
    return;
  }
  if (!state.placesToken) {
    state.placesToken = newId();
  }
  api("POST", "/api/quip/places/autocomplete", {
    input: input,
    sessionToken: state.placesToken,
  }).then(function (data) {
    if (data.degraded) {
      setHidden("places-list", true);
      showError("places-err", data.message || "Places key is not set. Enter the address by hand.");
      return;
    }
    showError("places-err", "");
    renderPlaces(data.predictions || []);
  }).catch(function (err) {
    setHidden("places-list", true);
    showError("places-err", err.message || "Google Places is unavailable. Enter the address by hand.");
  });
}

/**
 * Debounced Places autocomplete on the ship-from street field.
 */
function onFromAddressInput(containerId) {
  if (!state.settings || !state.settings.placesReady) {
    return;
  }
  clearTimeout(state.fromPlacesTimer);
  state.fromPlacesTimer = setTimeout(function () {
    searchFromPlaces(containerId);
  }, 250);
}

/**
 * Requests Places predictions for the ship-from address form.
 */
function searchFromPlaces(containerId) {
  var root = document.getElementById(containerId);
  if (!root) {
    return;
  }
  var street = root.querySelector("[data-addr='street']");
  var list = root.querySelector("[data-from-places]");
  var err = root.querySelector("[data-from-places-err]");
  var input = street ? String(street.value || "") : "";
  if (!input) {
    if (list) {
      list.hidden = true;
    }
    return;
  }
  if (!state.fromPlacesToken) {
    state.fromPlacesToken = newId();
  }
  api("POST", "/api/quip/places/autocomplete", {
    input: input,
    sessionToken: state.fromPlacesToken,
  }).then(function (data) {
    if (data.degraded) {
      if (list) {
        list.hidden = true;
      }
      if (err) {
        err.hidden = false;
        err.textContent = data.message || "Places key is not set. Enter the address by hand.";
      }
      return;
    }
    if (err) {
      err.hidden = true;
    }
    renderFromPlaces(containerId, data.predictions || []);
  }).catch(function (fail) {
    if (list) {
      list.hidden = true;
    }
    if (err) {
      err.hidden = false;
      err.textContent = fail.message || "Google Places is unavailable. Enter the address by hand.";
    }
  });
}

/**
 * Renders ship-from Places predictions into the address form.
 */
function renderFromPlaces(containerId, predictions) {
  var root = document.getElementById(containerId);
  var list = root && root.querySelector("[data-from-places]");
  if (!list) {
    return;
  }
  list.innerHTML = "";
  predictions.forEach(function (prediction) {
    var item = document.createElement("li");
    var button = document.createElement("button");
    button.type = "button";
    button.textContent = prediction.description || "";
    /**
     * Fills the ship-from form from the chosen Places prediction.
     */
    button.addEventListener("click", function () {
      chooseFromPlace(containerId, prediction.placeId || prediction.place_id);
    });
    item.appendChild(button);
    list.appendChild(item);
  });
  list.hidden = !predictions.length;
}

/**
 * Fills ship-from address fields from Place Details.
 */
function chooseFromPlace(containerId, placeId) {
  var root = document.getElementById(containerId);
  api("POST", "/api/quip/places/details", {
    placeId: placeId,
    sessionToken: state.fromPlacesToken,
  }).then(function (data) {
    state.fromPlacesToken = "";
    var list = root.querySelector("[data-from-places]");
    if (list) {
      list.hidden = true;
    }
    if (data.degraded) {
      var err = root.querySelector("[data-from-places-err]");
      if (err) {
        err.hidden = false;
        err.textContent = data.message || "Google Places is unavailable. Enter the address by hand.";
      }
      return;
    }
    setAddrField(root, "street", data.street || data.formatted || "");
    var fromCity = cityFromPlacesOrAutofill(data.city || "");
    setAddrField(root, "city", fromCity.city);
    setAddrField(root, "province", data.province || fromCity.region || "");
    setAddrField(root, "postalCode", data.postalCode || "");
    setAddrField(root, "country", data.country || "CA");
    if (data.unit) {
      setAddrField(root, "unit", data.unit);
    }
  });
}

/**
 * Writes one ship-from form field.
 */
function setAddrField(root, name, value) {
  var field = root.querySelector("[data-addr='" + name + "']");
  if (field) {
    field.value = value == null ? "" : String(value);
  }
}

/**
 * Renders Places prediction buttons.
 */
function renderPlaces(predictions) {
  var list = document.getElementById("places-list");
  list.innerHTML = "";
  predictions.forEach(function (prediction) {
    var item = document.createElement("li");
    var button = document.createElement("button");
    button.type = "button";
    button.textContent = prediction.description || prediction.text || "";
    /**
     * Fills destination fields from the chosen Places prediction.
     */
    button.addEventListener("click", function () {
      choosePlace(prediction.placeId || prediction.place_id);
    });
    item.appendChild(button);
    list.appendChild(item);
  });
  setHidden("places-list", !predictions.length);
}

/**
 * Fills destination fields from Place Details.
 */
function choosePlace(placeId) {
  api("POST", "/api/quip/places/details", {
    placeId: placeId,
    sessionToken: state.placesToken,
  }).then(function (data) {
    state.placesToken = "";
    setHidden("places-list", true);
    if (data.degraded) {
      showError("places-err", data.message || "Google Places is unavailable. Enter the address by hand.");
      return;
    }
    showError("places-err", "");
    setFieldValue("to-address", data.street || data.formatted || fieldValue("to-address"));
    var destCity = cityFromPlacesOrAutofill(data.city || "");
    setFieldValue("to-city", destCity.city);
    setFieldValue("to-province", data.province || destCity.region || "");
    setFieldValue("to-postal", data.postalCode || "");
    if (data.country) {
      setCountryCode(data.country);
    }
  });
}

/**
 * Resolves after the given milliseconds.
 */
function wait(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

/*
 * TEMPORARY (issue 18): session boot is commented out so a stale token cannot show login.
 * Restore by uncommenting this block. Do not delete it.
 *
 * Restores a stored session or sends the user to login.
 *
function bootSession() {
  if (!state.token) {
    showScreen("login");
    return Promise.resolve();
  }
  return api("GET", "/api/quip/session").then(function (session) {
    if (!session.authenticated) {
      state.token = "";
      sessionStorage.removeItem(TOKEN_KEY);
      showScreen("login");
      return;
    }
    if (!session.twoFactorVerified) {
      showScreen("2fa");
      return;
    }
    return afterVerified();
  }).catch(function () {
    showScreen("login");
  });
}
 */

/**
 * Opens New shipment without sign-in while login is commented out.
 * Stale sessionStorage tokens are cleared so they cannot break boot.
 */
function bootSession() {
  state.token = "";
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch (err) {
    // sessionStorage may be unavailable; boot still continues.
  }
  // Refresh does not restore Log. Drop any leftover unlock cookie.
  dropLogUnlock();
  return afterVerified();
}

/*
 * TEMPORARY (issue 18): OTP binding is commented out with two-factor. Restore by uncommenting.
 *
 * Binds OTP boxes so typing a digit advances focus.
 *
function bindOtp() {
  $all(".otp-box").forEach(function (box, index) {
    / **
     * Keeps one digit in the OTP box and advances focus.
     * /
    box.addEventListener("input", function () {
      box.value = String(box.value || "").replace(/\D/g, "").slice(0, 1);
      if (box.value && index < 5) {
        focusOtp(index + 1);
      }
    });
  });
}
 */

/**
 * Drops the wipe flag when the user starts a new destination, paste, or box entry.
 */
function bindWipedFormInput(field) {
  if (!field) {
    return;
  }
  /**
   * Treats the first edit after a label-page wipe as a new in-progress shipment.
   */
  function onEdit() {
    if (wipingForm) {
      return;
    }
    forgetFormWipe();
  }
  field.addEventListener("input", onEdit);
  field.addEventListener("change", onEdit);
}

/**
 * Re-applies a label-page wipe when Back restores this document from bfcache.
 * Refresh is handled in afterVerified through the session wipe flag.
 */
function bindWipedFormRestore() {
  /**
   * Clears resurrected destination values after a persisted Back navigation.
   */
  function onPageShow(event) {
    if (!event.persisted || !formWasWiped()) {
      return;
    }
    applyWipedShipmentForm();
    showScreen("rate");
  }
  window.addEventListener("pageshow", onPageShow);
}

/**
 * Wires every control after Material Web is defined.
 * Light-only boot clears any leftover quip-theme value.
 * After destination parse is bound, the Paste address textarea is
 * content-sized so Material percentage heights cannot collapse the outline.
 * Wipe guards keep a label-page New shipment from restoring address data.
 */
function bindUi() {
  /*
   * TEMPORARY (issue 18): login listeners are commented out so missing login controls cannot throw.
   * Restore by uncommenting. Do not delete.
   *
  document.getElementById("signin").addEventListener("click", signIn);
  document.getElementById("verify").addEventListener("click", verifyTwoFactor);
  / **
   * Returns from dummy 2FA to the password screen.
   * /
  document.getElementById("twofa-back").addEventListener("click", function () {
    showScreen("login");
  });
  document.getElementById("logout").addEventListener("click", logOut);
  */
  /**
   * Opens Settings from the app bar. Returning from Log or Visitors keeps unsaved Settings edits.
   */
  function openSettings() {
    if (state.screen === "log") {
      returnFromLogToSettings();
      return;
    }
    if (state.screen === "visitors") {
      returnFromVisitorsToSettings();
      return;
    }
    fillSettingsForm();
    showScreen("settings");
  }
  /**
   * Opens the diagnostic API log from the Settings Diagnostics row.
   * Remembers Settings scroll so Back can restore it. The log stays locked until unlock.
   */
  function openLog() {
    state.settingsScrollY = window.scrollY || 0;
    showScreen("log");
    hideSnackbar();
    openLogScreen();
  }
  /**
   * Opens Visitors from the Settings Diagnostics row.
   * Remembers Settings scroll so Back can restore it. Counts stay locked until unlock.
   */
  function openVisitors() {
    state.settingsScrollY = window.scrollY || 0;
    showScreen("visitors");
    hideSnackbar();
    openVisitorsScreen();
  }
  /**
   * Returns to New shipment from the app-bar New shipment action.
   * Preserves the in-progress quote form and does not reset the shipment.
   */
  function openRate() {
    showScreen("rate");
  }
  /**
   * Returns to New shipment from the logotype. On New shipment itself this is a no-op
   * that keeps form state and scroll position.
   */
  function openRateFromBrand() {
    if (state.screen === "rate") {
      return;
    }
    openRate();
  }
  document.getElementById("open-settings").addEventListener("click", openSettings);
  document.getElementById("open-api-log").addEventListener("click", openLog);
  document.getElementById("open-visitors").addEventListener("click", openVisitors);
  document.getElementById("open-rate").addEventListener("click", openRate);
  document.getElementById("brand-home").addEventListener("click", openRateFromBrand);
  document.getElementById("download-log").addEventListener("click", downloadApiLog);
  /**
   * Unlocks the API log with the PocketBase user password.
   */
  document.getElementById("log-unlock").addEventListener("click", unlockLog);
  /**
   * Leaves the locked log and returns to Settings without unlocking.
   */
  document.getElementById("log-unlock-cancel").addEventListener("click", function () {
    returnFromLogToSettings();
  });
  /**
   * Ends the log session immediately and shows the locked gate again.
   */
  document.getElementById("lock-log").addEventListener("click", function () {
    dropLogUnlock();
  });
  /**
   * Shows or hides the typed log password.
   */
  document.getElementById("log-password-toggle").addEventListener("click", toggleLogPasswordVisibility);
  /**
   * Unlocks Visitors with the same PocketBase user password as the API log.
   */
  document.getElementById("visitors-unlock").addEventListener("click", unlockVisitors);
  /**
   * Leaves the locked Visitors screen and returns to Settings without unlocking.
   */
  document.getElementById("visitors-unlock-cancel").addEventListener("click", function () {
    returnFromVisitorsToSettings();
  });
  /**
   * Ends the log session immediately and shows the locked Visitors gate again.
   */
  document.getElementById("lock-visitors").addEventListener("click", function () {
    dropLogUnlock();
  });
  /**
   * Shows or hides the typed Visitors password.
   */
  document.getElementById("visitors-password-toggle").addEventListener("click", toggleVisitorsPasswordVisibility);
  $all("md-filter-chip[data-log-kind]").forEach(function (chip) {
    /**
     * Filters the diagnostic log by rate, book, poll, places, or error.
     */
    chip.addEventListener("click", function () {
      $all("md-filter-chip[data-log-kind]").forEach(function (other) {
        other.selected = other === chip;
      });
      state.logKind = chip.getAttribute("data-log-kind") || "";
      state.logOpenId = "";
      loadApiLog();
    });
  });
  document.getElementById("bar-back").addEventListener("click", goBack);
  /**
   * Opens the inline ship-from form on New shipment.
   */
  document.getElementById("add-from").addEventListener("click", function () {
    state.editingAddressId = "";
    renderAddressForm("from-form");
  });
  /**
   * Opens the inline ship-from form on Settings.
   */
  document.getElementById("settings-add").addEventListener("click", function () {
    state.editingAddressId = "";
    renderAddressForm("settings-form");
  });
  /**
   * Adds another kg/cm box row. Header rows and Remove box return at two boxes.
   * Adding a box after a label-page wipe starts a new in-progress shipment.
   */
  document.getElementById("add-box").addEventListener("click", function () {
    forgetFormWipe();
    state.boxes.push(defaultBox());
    renderBoxes();
  });
  /**
   * Adds another customs product card.
   */
  document.getElementById("add-product").addEventListener("click", function () {
    state.products.push(emptyProduct());
    renderProducts();
  });
  document.getElementById("get-rates").addEventListener("click", startGetRates);
  document.getElementById("customs-rates").addEventListener("click", submitCustoms);
  /**
   * Returns from customs to Get a rate.
   */
  document.getElementById("customs-back").addEventListener("click", function () {
    showScreen("rate");
  });
  /**
   * Returns from rates to customs or Get a rate.
   */
  document.getElementById("rates-back").addEventListener("click", function () {
    showScreen(needsCustoms(fieldValue("to-country")) ? "customs" : "rate");
  });
  document.getElementById("book").addEventListener("click", openBooking);
  /**
   * Returns from booking details to rates.
   */
  document.getElementById("book-back").addEventListener("click", function () {
    showScreen("rates");
  });
  document.getElementById("confirm").addEventListener("click", confirmBooking);
  /**
   * Shows the previous label in the carousel.
   */
  document.getElementById("prev-label").addEventListener("click", function () {
    showLabel(state.labelIndex - 1);
  });
  /**
   * Shows the next label in the carousel.
   */
  document.getElementById("next-label").addEventListener("click", function () {
    showLabel(state.labelIndex + 1);
  });
  /**
   * Decreases copies, with a minimum of one.
   */
  document.getElementById("copies-minus").addEventListener("click", function () {
    setFieldValue("copies", String(Math.max(1, (parseInt(fieldValue("copies"), 10) || 1) - 1)));
  });
  /**
   * Increases copies by one.
   */
  document.getElementById("copies-plus").addEventListener("click", function () {
    setFieldValue("copies", String((parseInt(fieldValue("copies"), 10) || 1) + 1));
  });
  document.getElementById("print-label").addEventListener("click", printLabels);
  /**
   * Prints from the compact toolbar action beside the Copies stepper.
   */
  document.getElementById("print-label-compact").addEventListener("click", printLabels);
  /**
   * Opens the stored bill of lading PDF.
   */
  document.getElementById("bol").addEventListener("click", function () {
    openDocument("bol");
  });
  /**
   * Opens the stored customs invoice PDF.
   */
  document.getElementById("customs-doc").addEventListener("click", function () {
    openDocument("customs");
  });
  document.getElementById("new-shipment").addEventListener("click", newShipment);
  /**
   * Saves Settings fields and optional replacement keys.
   */
  document.getElementById("save-settings").addEventListener("click", function () {
    saveSettings();
  });
  /**
   * Opens the shipping-key replace dialog.
   */
  document.getElementById("replace-fc").addEventListener("click", function () {
    openReplaceDialog("freightcom");
  });
  /**
   * Opens the Places replace-key dialog.
   */
  document.getElementById("replace-places").addEventListener("click", function () {
    openReplaceDialog("places");
  });
  /**
   * Confirms clearing the stored shipping key.
   */
  document.getElementById("clear-fc").addEventListener("click", function () {
    openClearDialog("freightcom");
  });
  /**
   * Confirms clearing the stored Places key.
   */
  document.getElementById("clear-places").addEventListener("click", function () {
    openClearDialog("places");
  });
  /**
   * Closes the replace-key dialog without saving.
   */
  document.getElementById("replace-cancel").addEventListener("click", function () {
    document.getElementById("replace-dialog").close();
    setFieldValue("replace-key-entry", "");
  });
  document.getElementById("replace-save").addEventListener("click", saveReplaceKey);
  /**
   * Closes the clear-key dialog without clearing.
   */
  document.getElementById("clear-cancel").addEventListener("click", function () {
    document.getElementById("clear-dialog").close();
  });
  document.getElementById("clear-confirm").addEventListener("click", confirmClearKey);
  document.getElementById("to-address").addEventListener("input", onAddressInput);
  bindCityAutofillClean(document.getElementById("to-city"), document.getElementById("to-province"));
  bindDestParse();
  DEST_FIELD_IDS.concat(["to-paste", "to-country-input"]).forEach(function (id) {
    bindWipedFormInput(document.getElementById(id));
  });
  bindWipedFormRestore();
  /**
   * Content-sizes the destination Paste address textarea after boot.
   */
  stabilizeTextareaFields(document);
  ["to-name", "to-address", "to-postal", "to-city", "to-province", "to-email"].forEach(function (id) {
    var field = document.getElementById(id);
    if (!field) {
      return;
    }
    /**
     * Validates this New shipment field after blur, once submit has been tried.
     */
    field.addEventListener("focusout", function () {
      revalidateRateField(id);
    });
  });
  bindSegmented("loc-group", "data-loc", function (value) {
    state.locationType = value;
  });
  bindSegmented("svc-group", "data-svc", function (value) {
    /**
     * Switches Parcel, Courier pak, or Pallet / LTL. Boxes and Remove box stay.
     */
    state.service = value;
    setText("service-heading", value === "pak" ? "Courier pak" : value === "pallet" ? "Pallet / LTL" : "Parcel");
  });
  bindSegmented("duty-group", "data-duty", function (value) {
    state.duties = value;
  });
  bindSegmented("pick-group", "data-pick", function (value) {
    state.pickup = value;
    setHidden("times", value !== "pickup");
  });
  if (window.QuipTheme) {
    QuipTheme.applyStoredTheme();
  }
  window.addEventListener("scroll", updateAppBarScroll, { passive: true });
  /**
   * Dismisses the snackbar with Escape.
   */
  window.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      hideSnackbar();
    }
  });
  // TEMPORARY (issue 18): bindOtp is commented out with two-factor. Restore: bindOtp();
  // bindOtp();
  reserveRowSupportingText(document);
}

/**
 * Returns from Log to Settings without reloading the Settings form.
 * Unsaved edits stay in the fields. Scroll is restored by showScreen.
 * showScreen drops the log unlock when leaving Log.
 */
function returnFromLogToSettings() {
  state.restoreSettingsView = true;
  showScreen("settings");
}

/**
 * Returns from Visitors to Settings without reloading the Settings form.
 * Unsaved edits stay in the fields. Scroll is restored by showScreen.
 * showScreen drops the unlock when leaving Visitors.
 */
function returnFromVisitorsToSettings() {
  state.restoreSettingsView = true;
  showScreen("settings");
}

/**
 * Returns from nested screens using the top-bar Back action.
 * Log and Visitors are secondary screens reached from Settings, so Back returns there.
 */
function goBack() {
  if (state.screen === "log") {
    returnFromLogToSettings();
  } else if (state.screen === "visitors") {
    returnFromVisitorsToSettings();
  } else if (state.screen === "customs") {
    showScreen("rate");
  } else if (state.screen === "rates") {
    showScreen(needsCustoms(fieldValue("to-country")) ? "customs" : "rate");
  } else if (state.screen === "booking") {
    showScreen("rates");
  }
}

whenMaterialReady().then(function () {
  bindUi();
  return bootSession();
});
