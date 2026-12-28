/**
 * Quip browser app. Talks to PocketBase /api/quip routes.
 * Material Web 2.0 components: https://material-web.dev/
 */

var TOKEN_KEY = "quip.token";
var POLL_MS = 1000;
var MAX_POLLS = 20;

var state = {
  token: sessionStorage.getItem(TOKEN_KEY) || "",
  screen: "login",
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
  shipment: null,
  labelIndex: 0,
  selectedBoxes: [],
  placesToken: "",
  placesTimer: 0,
  editingAddressId: "",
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
 */
function setFieldValue(id, value) {
  var el = typeof id === "string" ? document.getElementById(id) : id;
  if (el) {
    el.value = value == null ? "" : String(value);
  }
}

/**
 * Shows or hides an element.
 */
function setHidden(id, hidden) {
  var el = typeof id === "string" ? document.getElementById(id) : id;
  if (el) {
    el.hidden = !!hidden;
  }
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
 * Puts a Material text field into the error state with supporting error text.
 */
function setFieldError(id, message) {
  var el = document.getElementById(id);
  if (!el) {
    return;
  }
  el.error = !!message;
  el.errorText = message || "";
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
 * Shows a screen-level error paragraph.
 */
function showError(id, message) {
  var el = document.getElementById(id);
  if (!el) {
    return;
  }
  el.hidden = !message;
  el.textContent = message || "";
}

/**
 * Sends a JSON request to PocketBase, attaching the auth token when present.
 */
function api(method, path, body) {
  var headers = { "Content-Type": "application/json" };
  if (state.token) {
    headers.Authorization = state.token;
  }
  return fetch(path, {
    method: method,
    headers: headers,
    body: body ? JSON.stringify(body) : undefined,
  }).then(function (res) {
    return res.json().catch(function () {
      return {};
    }).then(function (data) {
      if (!res.ok) {
        var err = new Error(data.message || data.error || "Request failed");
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
  return fetch(path, { headers: headers }).then(function (res) {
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
 * Switches the visible screen and updates the top bar.
 */
function showScreen(name) {
  state.screen = name;
  $all(".screen").forEach(function (section) {
    section.hidden = section.getAttribute("data-screen") !== name;
  });
  var authed = name !== "login" && name !== "2fa";
  setHidden("bar-actions", !authed);
  setHidden("bar-back", name !== "settings" && name !== "customs" && name !== "rates" && name !== "booking");
  var steps = {
    rate: "Step 1 of 2",
    customs: "Step 1 of 2",
    rates: "Step 2 of 2",
    booking: "Booking",
    booked: "Booked",
    settings: "Settings",
  };
  setText("step", steps[name] || "");
}

/**
 * Applies environment and fixture banners from public settings.
 */
function applyBanners() {
  var settings = state.settings || {};
  var envBanner = document.getElementById("banner-env");
  envBanner.hidden = false;
  envBanner.textContent = settings.environment === "production" ? "Production environment" : "Test environment";
  setHidden("banner-fixture", !settings.fixtures);
  setHidden("fc-missing", !!settings.freightcomReady);
  var getRates = document.getElementById("get-rates");
  if (getRates) {
    getRates.disabled = !settings.freightcomReady;
  }
  var hint = document.getElementById("to-address");
  if (hint) {
    hint.supportingText = settings.placesReady
      ? "Autocomplete by Google Places"
      : "Places key is not set. Enter the address by hand.";
  }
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
 * Builds the default box row from settings.
 */
function defaultBox() {
  var box = (state.settings && state.settings.defaultBox) || {};
  return {
    weightKg: numericBoxValue(box.weightKg, 4.5),
    lengthCm: numericBoxValue(box.lengthCm, 40),
    widthCm: numericBoxValue(box.widthCm, 30),
    heightCm: numericBoxValue(box.heightCm, 25),
    quantity: 1,
  };
}

/**
 * Returns a finite measurement, or the fallback when the stored value is not a number.
 */
function numericBoxValue(value, fallback) {
  var number = Number(value);
  if (!isFinite(number) || number <= 0) {
    return fallback;
  }
  return number;
}

/**
 * Renders kg/cm box rows. Pallet/LTL uses the same fields as parcel.
 */
function renderBoxes() {
  var root = document.getElementById("boxes");
  root.innerHTML = "";
  state.boxes.forEach(function (box, index) {
    var wrap = document.createElement("div");
    wrap.className = "dims";
    wrap.innerHTML =
      '<md-outlined-text-field data-box="' + index + '" data-field="weightKg" label="Weight kg" value="' + escapeAttr(box.weightKg) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field data-box="' + index + '" data-field="lengthCm" label="Length cm" value="' + escapeAttr(box.lengthCm) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field data-box="' + index + '" data-field="widthCm" label="Width cm" value="' + escapeAttr(box.widthCm) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field data-box="' + index + '" data-field="heightCm" label="Height cm" value="' + escapeAttr(box.heightCm) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field data-box="' + index + '" data-field="quantity" label="Quantity" value="' + escapeAttr(box.quantity) + '"></md-outlined-text-field>';
    root.appendChild(wrap);
  });
  $all("[data-box]").forEach(function (field) {
    field.addEventListener("input", function () {
      var i = parseInt(field.getAttribute("data-box"), 10);
      state.boxes[i][field.getAttribute("data-field")] = field.value;
    });
  });
}

/**
 * Renders customs product cards from the ASCII wireframe fields only.
 */
function renderProducts() {
  var root = document.getElementById("products");
  root.innerHTML = "";
  state.products.forEach(function (product, index) {
    var card = document.createElement("md-filled-card");
    card.className = "product";
    card.innerHTML =
      "<p class=\"group-label\">Product " + (index + 1) + "</p>" +
      '<div class="row">' +
      '<md-outlined-text-field class="grow" data-product="' + index + '" data-field="description" label="Description" value="' + escapeAttr(product.description) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field class="grow" data-product="' + index + '" data-field="hsCode" label="HS code" value="' + escapeAttr(product.hsCode) + '"></md-outlined-text-field>' +
      "</div>" +
      '<div class="dims three">' +
      '<md-outlined-text-field data-product="' + index + '" data-field="quantity" label="Quantity" value="' + escapeAttr(product.quantity) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field data-product="' + index + '" data-field="unitValue" label="Unit value" value="' + escapeAttr(product.unitValue) + '"></md-outlined-text-field>' +
      '<md-outlined-text-field data-product="' + index + '" data-field="origin" label="Origin" value="' + escapeAttr(product.origin) + '"></md-outlined-text-field>' +
      "</div>" +
      '<label class="check-row"><md-checkbox data-product="' + index + '" data-field="fdaRegulated" touch-target="wrapper" aria-label="FDA-regulated"' + (product.fdaRegulated ? " checked" : "") + "></md-checkbox><span>FDA-regulated</span></label>" +
      '<label class="check-row"><md-checkbox data-product="' + index + '" data-field="cusmaAttached" touch-target="wrapper" aria-label="CUSMA certificate attached"' + (product.cusmaAttached ? " checked" : "") + "></md-checkbox><span>CUSMA certificate attached</span></label>";
    root.appendChild(card);
  });
  $all("[data-product]").forEach(function (field) {
    var eventName = field.tagName === "MD-CHECKBOX" ? "change" : "input";
    field.addEventListener(eventName, function () {
      var i = parseInt(field.getAttribute("data-product"), 10);
      var key = field.getAttribute("data-field");
      state.products[i][key] = field.tagName === "MD-CHECKBOX" ? field.checked : field.value;
    });
  });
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
    fdaRegulated: false,
    cusmaAttached: false,
  };
}

/**
 * Builds the inline ship-from address form used on Get a rate and Settings.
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
  root.innerHTML =
    '<md-outlined-text-field data-addr="label" label="Label" value="' + escapeAttr(current.label) + '"></md-outlined-text-field>' +
    '<md-outlined-text-field data-addr="name" label="Contact name" value="' + escapeAttr(current.name) + '"></md-outlined-text-field>' +
    '<md-outlined-text-field data-addr="company" label="Company" value="' + escapeAttr(current.company) + '"></md-outlined-text-field>' +
    '<md-outlined-text-field data-addr="street" label="Street" value="' + escapeAttr(current.street) + '"></md-outlined-text-field>' +
    '<div class="row">' +
    '<md-outlined-text-field class="grow" data-addr="unit" label="Unit" value="' + escapeAttr(current.unit) + '"></md-outlined-text-field>' +
    '<md-outlined-text-field class="grow" data-addr="city" label="City" value="' + escapeAttr(current.city) + '"></md-outlined-text-field>' +
    "</div>" +
    '<div class="row">' +
    '<md-outlined-text-field class="grow" data-addr="province" label="Province / state" value="' + escapeAttr(current.province) + '"></md-outlined-text-field>' +
    '<md-outlined-text-field class="grow" data-addr="postalCode" label="Postal code" value="' + escapeAttr(current.postalCode) + '"></md-outlined-text-field>' +
    "</div>" +
    '<md-outlined-text-field data-addr="country" label="Country" value="' + escapeAttr(current.country || "CA") + '" supporting-text="Country on ship-from is needed for international customs."></md-outlined-text-field>' +
    '<div class="row">' +
    '<md-outlined-text-field class="grow" data-addr="phone" label="Phone" value="' + escapeAttr(current.phone) + '"></md-outlined-text-field>' +
    '<md-outlined-text-field class="grow" data-addr="email" label="Email" value="' + escapeAttr(current.email) + '"></md-outlined-text-field>' +
    "</div>" +
    '<label class="check-row"><md-checkbox data-addr="isDefault" touch-target="wrapper" aria-label="Default address"' + (current.isDefault ? " checked" : "") + "></md-checkbox><span>Default address</span></label>" +
    '<div class="actions">' +
    '<md-text-button data-addr-cancel type="button">Cancel</md-text-button>' +
    '<md-filled-button data-addr-save type="button">Save address</md-filled-button>' +
    "</div>";
  root.querySelector("[data-addr-cancel]").addEventListener("click", function () {
    root.hidden = true;
    root.innerHTML = "";
    state.editingAddressId = "";
  });
  root.querySelector("[data-addr-save]").addEventListener("click", function () {
    saveAddressForm(containerId);
  });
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
    showError("rate-err", err.message);
  });
}

/**
 * Renders the Settings address list.
 */
function renderAddressList() {
  var root = document.getElementById("addr-list");
  root.innerHTML = "";
  state.addresses.forEach(function (address) {
    var card = document.createElement("md-filled-card");
    card.className = "addr-row";
    var text = document.createElement("p");
    text.textContent = address.label + (address.isDefault ? " (default)" : "");
    var edit = document.createElement("md-text-button");
    edit.type = "button";
    edit.textContent = "Edit";
    edit.addEventListener("click", function () {
      state.editingAddressId = address.id;
      renderAddressForm("settings-form", address);
    });
    card.appendChild(text);
    card.appendChild(edit);
    root.appendChild(card);
  });
}

/**
 * Loads public settings after 2FA.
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

/**
 * Signs in with PocketBase password auth, then sends the user to dummy 2FA.
 */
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

/**
 * Collects the six dummy 2FA digits.
 */
function otpCode() {
  return $all(".otp-box").map(function (box) {
    return String(box.value || "").replace(/\D/g, "").slice(0, 1);
  }).join("");
}

/**
 * Focuses one OTP box.
 */
function focusOtp(index) {
  var boxes = $all(".otp-box");
  if (boxes[index]) {
    boxes[index].focus();
  }
}

/**
 * Submits dummy 2FA. Any six digits proceed.
 */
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

/**
 * Loads app data and opens Get a rate after a verified session.
 */
function afterVerified() {
  return loadSettings().then(loadAddresses).then(function () {
    if (!state.boxes.length) {
      state.boxes = [defaultBox()];
    }
    renderBoxes();
    showScreen("rate");
  });
}

/**
 * Clears the session and returns to login.
 */
function logOut() {
  api("POST", "/api/quip/logout").catch(function () {
    return null;
  }).then(function () {
    state.token = "";
    sessionStorage.removeItem(TOKEN_KEY);
    showScreen("login");
    setHidden("banner-env", true);
    setHidden("banner-fixture", true);
  });
}

/**
 * Enforces exclusive selection in a filter-chip group.
 */
function bindExclusiveChips(attr, onChange) {
  $all("md-filter-chip[" + attr + "]").forEach(function (chip) {
    chip.addEventListener("click", function () {
      $all("md-filter-chip[" + attr + "]").forEach(function (other) {
        other.selected = other === chip;
      });
      onChange(chip.getAttribute(attr));
    });
  });
}

/**
 * Collects the destination fields into a quote address.
 */
function destinationAddress() {
  return {
    street: fieldValue("to-address"),
    unit: fieldValue("to-unit"),
    city: fieldValue("to-city"),
    province: fieldValue("to-province"),
    postalCode: fieldValue("to-postal"),
    country: fieldValue("to-country") || "CA",
    locationType: state.locationType,
    name: fieldValue("to-city"),
  };
}

/**
 * Builds the quote payload sent to Freightcom hooks.
 */
function buildQuote() {
  return {
    from: selectedFromAddress("from-select"),
    to: destinationAddress(),
    boxes: state.boxes,
    service: state.service,
    signatureRequired: document.getElementById("sig").selected,
    deliverToPostOffice: document.getElementById("post-office").selected,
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
 * Validates Get a rate fields before requesting rates or opening customs.
 */
function validateRateForm() {
  showError("rate-err", "");
  if (!state.settings || !state.settings.freightcomReady) {
    showError("fc-missing", "Freightcom key is not set. Add it in Settings to get rates.");
    return false;
  }
  if (!selectedFromAddress("from-select")) {
    showError("rate-err", "Add a ship-from address first.");
    return false;
  }
  if (!fieldValue("to-postal") || !fieldValue("to-city") || !fieldValue("to-province")) {
    showError("rate-err", "Enter postal code, city, and province.");
    return false;
  }
  return true;
}

/**
 * Starts Get rates, routing through customs when the destination is outside Canada.
 */
function startGetRates() {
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
  collectProductsFromDom();
  var missing = state.products.some(function (product) {
    return !product.description || !product.hsCode || !product.unitValue;
  });
  if (missing) {
    showError("customs-err", "Each product needs a description, HS code, and unit value.");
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
  showScreen("rates");
  setHidden("rate-wait", false);
  showError("rates-err", "");
  setText("rate-summary", rateSummary(state.quote));
  document.getElementById("rate-list").innerHTML = "";
  api("POST", "/api/quip/rates", state.quote).then(function (started) {
    var id = started.request_id || started.id;
    return pollRates(id, 0);
  }).catch(function (err) {
    setHidden("rate-wait", true);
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
      setHidden("rate-wait", true);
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
      setHidden("rate-wait", true);
      showError("rates-err", "Freightcom rates timed out. Try again.");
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
 * Renders radio rate cards. The cheapest rate is pre-selected.
 */
function renderRates() {
  var root = document.getElementById("rate-list");
  root.innerHTML = "";
  state.rates.forEach(function (rate, index) {
    var card = document.createElement("md-filled-card");
    card.className = "rate" + (index === 0 ? " on" : "");
    var radio = document.createElement("md-radio");
    radio.name = "rate";
    radio.value = String(index);
    radio.checked = index === 0;
    radio.setAttribute("aria-label", rate.name);
    var name = document.createElement("span");
    name.className = "rate-name";
    name.textContent = rate.name;
    var price = document.createElement("span");
    price.className = "rate-price";
    price.textContent = "$" + rate.price;
    var eta = document.createElement("span");
    eta.className = "rate-eta";
    eta.textContent = rate.transitDays ? rate.transitDays + " business days" : "";
    card.appendChild(radio);
    card.appendChild(name);
    card.appendChild(price);
    card.appendChild(eta);
    card.addEventListener("click", function () {
      selectRate(index);
    });
    radio.addEventListener("change", function () {
      selectRate(index);
    });
    root.appendChild(card);
  });
}

/**
 * Selects one rate card.
 */
function selectRate(index) {
  state.selectedRate = state.rates[index];
  $all(".rate").forEach(function (card, i) {
    card.classList.toggle("on", i === index);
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
  fillAddressSelect("book-from", selectedFromAddress("from-select") && selectedFromAddress("from-select").id);
  setText("pay-total", "$" + state.selectedRate.price);
  showScreen("booking");
  api("GET", "/api/quip/payment-methods").then(function (data) {
    var items = data.items || [];
    state.paymentMethod = items[0] || null;
    setText("pay-method", state.paymentMethod ? (state.paymentMethod.label || "Payment method on file") : "No payment method on file");
  }).catch(function (err) {
    showError("book-err", err.message);
  });
}

/**
 * Confirms booking and polls until the label is ready.
 */
function confirmBooking() {
  showError("book-err", "");
  if (!state.paymentMethod) {
    showError("book-err", "No payment method on file. Booking cannot continue.");
    return;
  }
  var booking = {
    paymentMethodId: state.paymentMethod.id,
    pickup: state.pickup,
    readyTime: fieldValue("ready-time"),
    closingTime: fieldValue("closing-time"),
    orderReference: fieldValue("order-ref"),
    declaredValue: fieldValue("declared-value"),
    insurance: document.getElementById("insurance").checked,
  };
  var from = selectedFromAddress("book-from");
  if (from) {
    state.quote.from = from;
  }
  api("POST", "/api/quip/book", {
    quote: state.quote,
    booking: booking,
    rate: state.selectedRate,
  }).then(function (started) {
    showScreen("booked");
    setText("booked-title", "Booking submitted");
    setText("booked-ref", "Waiting for the label…");
    return pollShipment(started.id, 0);
  }).catch(function (err) {
    showError("book-err", err.message || "Booking failed");
  });
}

/**
 * Polls booking status until labels are stored.
 */
function pollShipment(id, attempt) {
  return api("GET", "/api/quip/shipments/" + id).then(function (payload) {
    if (payload.status === "booked") {
      state.shipment = payload;
      renderBooked();
      return;
    }
    if (attempt + 1 >= MAX_POLLS) {
      showError("booked-err", "Booking is still processing. Refresh later.");
      return;
    }
    return wait(POLL_MS).then(function () {
      return pollShipment(id, attempt + 1);
    });
  }).catch(function (err) {
    showError("booked-err", err.message || "Booking failed");
  });
}

/**
 * Renders the booked confirmation and white label preview.
 */
function renderBooked() {
  var shipment = state.shipment;
  setText("booked-title", "Shipment booked");
  setText("booked-ref", (shipment.reference || "") + " - " + (shipment.carrier || ""));
  var booking = (shipment.payload && shipment.payload.booking) || {};
  setText("booked-pick", booking.pickup === "drop" ? "Drop-off" : "Pickup " + (booking.readyTime || "") + "-" + (booking.closingTime || ""));
  var count = shipment.labelCount || 1;
  state.labelIndex = 0;
  state.selectedBoxes = [];
  var chips = document.getElementById("box-chips");
  chips.innerHTML = "";
  for (var i = 0; i < count; i++) {
    state.selectedBoxes.push(true);
    var chip = document.createElement("md-filter-chip");
    chip.label = "Box " + (i + 1);
    chip.selected = true;
    chip.setAttribute("data-box-chip", String(i));
    chip.addEventListener("click", function (event) {
      var idx = parseInt(event.currentTarget.getAttribute("data-box-chip"), 10);
      state.selectedBoxes[idx] = event.currentTarget.selected;
    });
    chips.appendChild(chip);
  }
  setHidden("bol", !shipment.hasBol);
  setHidden("customs-doc", !shipment.hasCustoms);
  showLabel(0);
}

/**
 * Shows one 4x6 label in the white preview.
 */
function showLabel(index) {
  var count = (state.shipment && state.shipment.labelCount) || 1;
  state.labelIndex = Math.max(0, Math.min(index, count - 1));
  setText("label-pos", (state.labelIndex + 1) + " of " + count);
  var frame = document.getElementById("label-frame");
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
 */
function printLabels() {
  var selected = [];
  state.selectedBoxes.forEach(function (on, index) {
    if (on) {
      selected.push(index);
    }
  });
  if (!selected.length) {
    showError("booked-err", "Select at least one box to print.");
    return;
  }
  var allSelected = selected.length === state.selectedBoxes.length;
  var copies = allSelected ? Math.max(1, parseInt(fieldValue("copies"), 10) || 1) : 1;
  var note = document.getElementById("print-note");
  note.hidden = false;
  note.textContent = allSelected
    ? "Printing " + copies + " cop" + (copies === 1 ? "y" : "ies") + " of each label."
    : "Printing one copy of each selected box.";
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
 */
function printJobQueue(jobs, offset, frame) {
  if (offset >= jobs.length) {
    showLabel(state.labelIndex);
    return;
  }
  apiBlob("/api/quip/shipments/" + state.shipment.id + "/documents/label?index=" + jobs[offset]).then(function (blob) {
    frame.src = URL.createObjectURL(blob);
    frame.onload = function () {
      try {
        frame.contentWindow.print();
      } catch (err) {
        window.open(frame.src);
      }
      printJobQueue(jobs, offset + 1, frame);
    };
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
 * Resets the quote flow for a new shipment.
 */
function newShipment() {
  state.quote = null;
  state.rates = [];
  state.selectedRate = null;
  state.shipment = null;
  state.products = [];
  state.boxes = [defaultBox()];
  renderBoxes();
  showScreen("rate");
}

/**
 * Fills Settings fields from public masked settings.
 */
function fillSettingsForm() {
  var settings = state.settings || {};
  setFieldValue("fc-key-display", (settings.freightcomApiKey && settings.freightcomApiKey.display) || "Not set");
  setFieldValue("places-key-display", (settings.googlePlacesKey && settings.googlePlacesKey.display) || "Not set");
  setFieldValue("environment", settings.environment || "test");
  var box = settings.defaultBox || {};
  setFieldValue("def-weight", box.weightKg || "");
  setFieldValue("def-length", box.lengthCm || "");
  setFieldValue("def-width", box.widthCm || "");
  setFieldValue("def-height", box.heightCm || "");
  setFieldValue("fc-key-entry", "");
  setFieldValue("places-key-entry", "");
  renderAddressList();
}

/**
 * Saves Settings, including optional replacement keys.
 */
function saveSettings(extra) {
  var body = extra || {};
  body.environment = fieldValue("environment") || "test";
  body.defaultBox = {
    weightKg: Number(fieldValue("def-weight")) || 4.5,
    lengthCm: Number(fieldValue("def-length")) || 40,
    widthCm: Number(fieldValue("def-width")) || 30,
    heightCm: Number(fieldValue("def-height")) || 25,
  };
  if (fieldValue("fc-key-entry")) {
    body.freightcomApiKey = fieldValue("fc-key-entry");
  }
  if (fieldValue("places-key-entry")) {
    body.googlePlacesKey = fieldValue("places-key-entry");
  }
  return api("POST", "/api/quip/settings", body).then(function (data) {
    state.settings = data;
    applyBanners();
    fillSettingsForm();
    setHidden("settings-saved", false);
  }).catch(function (err) {
    showError("settings-saved", err.message);
  });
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
    state.placesToken = String(Date.now());
  }
  api("POST", "/api/quip/places/autocomplete", {
    input: input,
    sessionToken: state.placesToken,
  }).then(function (data) {
    if (data.degraded) {
      setHidden("places-list", true);
      return;
    }
    renderPlaces(data.predictions || []);
  }).catch(function () {
    setHidden("places-list", true);
  });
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
      return;
    }
    setFieldValue("to-address", data.street || data.formatted || fieldValue("to-address"));
    setFieldValue("to-city", data.city || "");
    setFieldValue("to-province", data.province || "");
    setFieldValue("to-postal", data.postalCode || "");
    if (data.country) {
      setFieldValue("to-country", data.country);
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

/**
 * Restores a stored session or sends the user to login.
 */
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

/**
 * Binds OTP boxes so typing a digit advances focus.
 */
function bindOtp() {
  $all(".otp-box").forEach(function (box, index) {
    box.addEventListener("input", function () {
      box.value = String(box.value || "").replace(/\D/g, "").slice(0, 1);
      if (box.value && index < 5) {
        focusOtp(index + 1);
      }
    });
  });
}

/**
 * Wires every control after Material Web is defined.
 */
function bindUi() {
  document.getElementById("signin").addEventListener("click", signIn);
  document.getElementById("verify").addEventListener("click", verifyTwoFactor);
  document.getElementById("twofa-back").addEventListener("click", function () {
    showScreen("login");
  });
  document.getElementById("logout").addEventListener("click", logOut);
  document.getElementById("open-settings").addEventListener("click", function () {
    fillSettingsForm();
    showScreen("settings");
  });
  document.getElementById("bar-back").addEventListener("click", goBack);
  document.getElementById("settings-back").addEventListener("click", function () {
    showScreen("rate");
  });
  document.getElementById("add-from").addEventListener("click", function () {
    state.editingAddressId = "";
    renderAddressForm("from-form");
  });
  document.getElementById("settings-add").addEventListener("click", function () {
    state.editingAddressId = "";
    renderAddressForm("settings-form");
  });
  document.getElementById("add-box").addEventListener("click", function () {
    state.boxes.push(defaultBox());
    renderBoxes();
  });
  document.getElementById("add-product").addEventListener("click", function () {
    state.products.push(emptyProduct());
    renderProducts();
  });
  document.getElementById("get-rates").addEventListener("click", startGetRates);
  document.getElementById("customs-rates").addEventListener("click", submitCustoms);
  document.getElementById("customs-back").addEventListener("click", function () {
    showScreen("rate");
  });
  document.getElementById("rates-back").addEventListener("click", function () {
    showScreen(needsCustoms(fieldValue("to-country")) ? "customs" : "rate");
  });
  document.getElementById("book").addEventListener("click", openBooking);
  document.getElementById("book-back").addEventListener("click", function () {
    showScreen("rates");
  });
  document.getElementById("confirm").addEventListener("click", confirmBooking);
  document.getElementById("prev-label").addEventListener("click", function () {
    showLabel(state.labelIndex - 1);
  });
  document.getElementById("next-label").addEventListener("click", function () {
    showLabel(state.labelIndex + 1);
  });
  document.getElementById("copies-minus").addEventListener("click", function () {
    setFieldValue("copies", String(Math.max(1, (parseInt(fieldValue("copies"), 10) || 1) - 1)));
  });
  document.getElementById("copies-plus").addEventListener("click", function () {
    setFieldValue("copies", String((parseInt(fieldValue("copies"), 10) || 1) + 1));
  });
  document.getElementById("print-label").addEventListener("click", printLabels);
  document.getElementById("bol").addEventListener("click", function () {
    openDocument("bol");
  });
  document.getElementById("customs-doc").addEventListener("click", function () {
    openDocument("customs");
  });
  document.getElementById("new-shipment").addEventListener("click", newShipment);
  document.getElementById("save-settings").addEventListener("click", function () {
    saveSettings();
  });
  document.getElementById("clear-fc").addEventListener("click", function () {
    saveSettings({ clearFreightcomApiKey: true });
  });
  document.getElementById("clear-places").addEventListener("click", function () {
    saveSettings({ clearGooglePlacesKey: true });
  });
  document.getElementById("to-address").addEventListener("input", onAddressInput);
  bindExclusiveChips("data-loc", function (value) {
    state.locationType = value;
  });
  bindExclusiveChips("data-svc", function (value) {
    state.service = value;
    setText("service-heading", value === "pak" ? "Courier pak" : value === "pallet" ? "Pallet / LTL" : "Parcel");
  });
  bindExclusiveChips("data-duty", function (value) {
    state.duties = value;
  });
  bindExclusiveChips("data-pick", function (value) {
    state.pickup = value;
    setHidden("times", value !== "pickup");
  });
  bindOtp();
}

/**
 * Returns from nested screens using the top-bar Back action.
 */
function goBack() {
  if (state.screen === "settings") {
    showScreen("rate");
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
