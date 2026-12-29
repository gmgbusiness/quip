/**
 * Local address-paragraph parser for Quip.
 * Rules only: no Google Places and no Freightcom validation.
 * Structured fields stay the source of truth. The paragraph field keeps the pasted text.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.QuipAddressParse = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var CA_POSTAL = /\b([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])\s?(\d[ABCEGHJ-NPRSTV-Z]\d)\b/i;
  var US_ZIP = /\b(\d{5})(?:-(\d{4}))?\b/;
  var UK_POSTAL = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
  var STREET_SUFFIX = /\b(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|ct|court|pl|place|cres|crescent|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|sq|square|gate|grove|row|walk|close|mews|gardens|gdns)\b\.?/i;
  var UNIT_LINE = /^(?:(?:suite|unit|apt|apartment|ste)\b\.?\s*#?\s*|#\s*)([A-Za-z0-9-]+)$/i;
  var UNIT_INLINE = /\b(?:(?:suite|unit|apt|apartment|ste)\b\.?\s*#?\s*|#\s*)([A-Za-z0-9-]+)\b/i;
  var UNIT_PREFIX_STREET = /^(\d+[A-Za-z]?)-(\d+[A-Za-z]?\s+.+)$/;
  var COMPANY_SUFFIX = /\b([A-Za-z]*corp|inc|incorporated|corporation|ltd|limited|llc|llp|plc|gmbh|co|company|megacorp)\b\.?/i;
  /**
   * Institution and trade words that positively identify a company phrase.
   * Legal suffixes stay on COMPANY_SUFFIX. Matching is whole-word and case-insensitive.
   */
  var COMPANY_KEYWORDS = [
    "museum", "museums", "gallery", "galleries",
    "university", "universities", "college", "colleges",
    "school", "schools", "academy", "academies",
    "hospital", "hospitals", "clinic", "clinics",
    "library", "libraries", "institute", "institutes",
    "laboratory", "laboratories",
    "supermarket", "supermarkets", "grocery", "groceries",
    "market", "markets",
    "restaurant", "restaurants", "cafe", "cafes", "café",
    "bakery", "bakeries",
    "hotel", "hotels", "motel", "motels", "inn", "inns",
    "pharmacy", "pharmacies",
    "store", "stores", "shop", "shops",
    "warehouse", "warehouses", "depot", "depots",
    "foundation", "foundations", "association", "associations",
    "society", "societies", "council", "ministry",
    "agency", "agencies", "authority",
    "industries", "enterprises", "holdings",
    "partners", "partnership", "group",
    "services", "logistics",
  ];
  var COMPANY_KEYWORD = new RegExp("\\b(" + COMPANY_KEYWORDS.join("|") + ")\\b", "i");
  var PERSON_NAME = /^[A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){1,3}$/;
  var GIVEN_NAME = /^[A-Z][A-Za-z'.-]+$/;
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  /**
   * Email-shaped substring anywhere in the paste. Domain is accepted as typed, including .comm.
   * Commas and semicolons stay outside the match so comma-separated pastes still split.
   */
  var EMAIL_SUBSTRING = /[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+/;
  var CITY_PHRASE = /^[\p{L}][\p{L} .'-]*$/u;
  /**
   * Bounded phone shapes. Bare 10-to-15 digit runs and common NANP groupings only,
   * so civic numbers, ZIPs, and postal codes are not claimed as phones.
   */
  var PHONE_SUBSTRINGS = [
    /\+\d{1,3}[\s.-]?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}/,
    /\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4}/,
    /\b1[\s.-]\d{3}[\s.-]\d{3}[\s.-]\d{4}\b/,
    /\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b/,
    /\b\d{10,15}\b/,
  ];

  var CA_PROVINCES = [
    ["NL", "Newfoundland and Labrador"],
    ["NL", "Newfoundland"],
    ["PE", "Prince Edward Island"],
    ["NS", "Nova Scotia"],
    ["NB", "New Brunswick"],
    ["QC", "Quebec"],
    ["QC", "Québec"],
    ["ON", "Ontario"],
    ["MB", "Manitoba"],
    ["SK", "Saskatchewan"],
    ["AB", "Alberta"],
    ["BC", "British Columbia"],
    ["YT", "Yukon"],
    ["YT", "Yukon Territory"],
    ["NT", "Northwest Territories"],
    ["NU", "Nunavut"],
    ["NL", "NL"],
    ["PE", "PE"],
    ["NS", "NS"],
    ["NB", "NB"],
    ["QC", "QC"],
    ["ON", "ON"],
    ["MB", "MB"],
    ["SK", "SK"],
    ["AB", "AB"],
    ["BC", "BC"],
    ["YT", "YT"],
    ["NT", "NT"],
    ["NU", "NU"],
  ];

  var US_STATES = [
    ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"],
    ["CA", "California"], ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"],
    ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"],
    ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"],
    ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"],
    ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"],
    ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"],
    ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"],
    ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"],
    ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"],
    ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"],
    ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"],
    ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
    ["AL", "AL"], ["AK", "AK"], ["AZ", "AZ"], ["AR", "AR"], ["CA", "CA"], ["CO", "CO"],
    ["CT", "CT"], ["DE", "DE"], ["DC", "DC"], ["FL", "FL"], ["GA", "GA"], ["HI", "HI"],
    ["ID", "ID"], ["IL", "IL"], ["IN", "IN"], ["IA", "IA"], ["KS", "KS"], ["KY", "KY"],
    ["LA", "LA"], ["ME", "ME"], ["MD", "MD"], ["MA", "MA"], ["MI", "MI"], ["MN", "MN"],
    ["MS", "MS"], ["MO", "MO"], ["MT", "MT"], ["NE", "NE"], ["NV", "NV"], ["NH", "NH"],
    ["NJ", "NJ"], ["NM", "NM"], ["NY", "NY"], ["NC", "NC"], ["ND", "ND"], ["OH", "OH"],
    ["OK", "OK"], ["OR", "OR"], ["PA", "PA"], ["RI", "RI"], ["SC", "SC"], ["SD", "SD"],
    ["TN", "TN"], ["TX", "TX"], ["UT", "UT"], ["VT", "VT"], ["VA", "VA"], ["WA", "WA"],
    ["WV", "WV"], ["WI", "WI"], ["WY", "WY"],
  ];

  var COUNTRY_ALIASES = [
    ["CA", "Canada"],
    ["US", "United States of America"],
    ["US", "United States"],
    ["US", "USA"],
    ["US", "U.S.A."],
    ["US", "U.S.A"],
    ["US", "U.S."],
    ["US", "U.S"],
    ["GB", "United Kingdom"],
    ["GB", "Great Britain"],
    ["GB", "UK"],
    ["GB", "U.K."],
    ["AU", "Australia"],
    ["FR", "France"],
    ["DE", "Germany"],
    ["MX", "Mexico"],
    ["JP", "Japan"],
    ["CN", "China"],
    ["IN", "India"],
    ["IE", "Ireland"],
    ["NZ", "New Zealand"],
    ["IT", "Italy"],
    ["ES", "Spain"],
    ["NL", "Netherlands"],
    ["BR", "Brazil"],
  ];

  var PARSE_FIELDS = ["name", "company", "phone", "email", "street", "unit", "city", "province", "postalCode", "country"];

  /**
   * Returns an empty parse result. Country stays blank so the form keeps its selection.
   */
  function emptyResult() {
    return {
      name: "",
      company: "",
      phone: "",
      email: "",
      street: "",
      unit: "",
      city: "",
      province: "",
      postalCode: "",
      country: "",
      remainder: "",
      flagged: false,
    };
  }

  /**
   * Collapses internal whitespace and trims a token.
   */
  function clean(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  /**
   * Formats a Canadian postal code with the conventional middle space.
   */
  function formatCaPostal(match) {
    return (match[1] + " " + match[2]).toUpperCase();
  }

  /**
   * True when the token is only a Canadian postal code.
   */
  function isCaPostalOnly(value) {
    return new RegExp("^" + CA_POSTAL.source + "$", "i").test(clean(value));
  }

  /**
   * True when the token is only a US ZIP or ZIP+4.
   */
  function isUsZipOnly(value) {
    return /^\d{5}(?:-\d{4})?$/.test(clean(value));
  }

  /**
   * True when the line looks like a street: a civic number, a unit-prefixed civic, or a street suffix.
   */
  function looksLikeStreet(value) {
    var text = clean(value);
    if (!text) {
      return false;
    }
    if (UNIT_PREFIX_STREET.test(text)) {
      return true;
    }
    if (/^\d+[A-Za-z]?\s+\S+/.test(text)) {
      return true;
    }
    return STREET_SUFFIX.test(text) && /\d/.test(text);
  }

  /**
   * True when the line is a unit or suite on its own.
   */
  function looksLikeUnit(value) {
    return UNIT_LINE.test(clean(value));
  }

  /**
   * True when the line names a company by a legal suffix or an institution/trade keyword.
   * Includes Megacorp and other *corp names. Street-like text and long digit runs are rejected.
   */
  function looksLikeCompany(value) {
    var text = clean(value);
    return !!text && (COMPANY_SUFFIX.test(text) || COMPANY_KEYWORD.test(text)) && !looksLikeStreet(text) && !/\d{3,}/.test(text);
  }

  /**
   * True when the line looks like a personal name: two to four capitalised words, no digits.
   */
  function looksLikePersonName(value) {
    var text = clean(value);
    return PERSON_NAME.test(text) && !looksLikeCompany(text) && !looksLikeStreet(text);
  }

  /**
   * True when the token is a single capitalised given name, used when a company line is also present.
   */
  function looksLikeGivenName(value) {
    var text = clean(value);
    return GIVEN_NAME.test(text) && !looksLikeCompany(text) && !looksLikeStreet(text) && text.length > 1;
  }

  /**
   * True when the token is an email address. Casing is preserved by the caller.
   * No TLD check: .comm and other as-typed domains are accepted.
   */
  function looksLikeEmail(value) {
    return EMAIL.test(clean(value));
  }

  /**
   * True when text still holds an @ or a long digit run after contact extraction.
   */
  function hasContactResidue(value) {
    var text = clean(value);
    return /@/.test(text) || /\d{3,}/.test(text);
  }

  /**
   * True when a phone match sits on non-alphanumeric boundaries so it is not part of a longer token.
   */
  function hasPhoneBoundaries(text, start, end) {
    var before = start <= 0 ? "" : text.charAt(start - 1);
    var after = end >= text.length ? "" : text.charAt(end);
    return !/[A-Za-z0-9]/.test(before) && !/[A-Za-z0-9]/.test(after);
  }

  /**
   * Finds the earliest bounded phone-shaped substring. Digits and punctuation stay as typed.
   */
  function findPhoneSubstring(text) {
    var source = String(text || "");
    var best = null;
    var i;
    var pattern;
    var match;
    var value;
    for (i = 0; i < PHONE_SUBSTRINGS.length; i++) {
      pattern = new RegExp(PHONE_SUBSTRINGS[i].source, "g");
      match = pattern.exec(source);
      while (match) {
        value = match[0];
        if (looksLikePhone(value) && hasPhoneBoundaries(source, match.index, match.index + value.length)) {
          if (!best || match.index < best.index) {
            best = { value: value, index: match.index };
          }
          break;
        }
        match = pattern.exec(source);
      }
    }
    return best;
  }

  /**
   * Pulls the first email-shaped and phone-shaped substrings out of the raw paste.
   * Runs before tokenizing so contacts embedded in a one-line address are claimed.
   * Email is kept as typed. Phone digits and separators are kept as typed.
   */
  function extractEmbeddedContacts(text) {
    var next = String(text || "");
    var email = "";
    var phone = "";
    var emailMatch;
    var phoneMatch;
    emailMatch = next.match(EMAIL_SUBSTRING);
    if (emailMatch) {
      email = emailMatch[0].replace(/[.,;:]+$/, "");
      next = next.slice(0, emailMatch.index) + " " + next.slice(emailMatch.index + emailMatch[0].length);
    }
    phoneMatch = findPhoneSubstring(next);
    if (phoneMatch) {
      phone = phoneMatch.value;
      next = next.slice(0, phoneMatch.index) + " " + next.slice(phoneMatch.index + phone.length);
    }
    return { text: next, email: email, phone: phone };
  }

  /**
   * Records prefix text that must stay remainder instead of a clean name or company filing.
   */
  function stashPrefixLeftover(result, text) {
    var leftover = clean(text);
    if (!leftover) {
      return;
    }
    if (!result._prefixLeftovers) {
      result._prefixLeftovers = [];
    }
    result._prefixLeftovers.push(leftover);
  }

  /**
   * Splits "<person name> <company phrase>" when the right-hand side is a positive company.
   * Tries a two-to-four-word person name first, shortest match, then a single given name.
   * The company phrase must be at least two words so "Acme Corp" is not split into name Acme and company Corp.
   */
  function splitPersonAndCompany(value) {
    var words = clean(value).split(" ").filter(Boolean);
    var lengths = [2, 3, 4, 1];
    var i;
    var len;
    var left;
    var right;
    for (i = 0; i < lengths.length; i++) {
      len = lengths[i];
      if (words.length <= len) {
        continue;
      }
      left = words.slice(0, len).join(" ");
      right = words.slice(len).join(" ");
      if (right.split(" ").filter(Boolean).length < 2 || !looksLikeCompany(right) || hasContactResidue(right)) {
        continue;
      }
      if (len === 1 ? looksLikeGivenName(left) : looksLikePersonName(left)) {
        return { name: left, company: right };
      }
    }
    return null;
  }

  /**
   * True when the token is a phone number: 10 to 15 digits with common separators.
   * Five-digit ZIPs and civic numbers are not phones.
   */
  function looksLikePhone(value) {
    var text = clean(value);
    var digits = text.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 15) {
      return false;
    }
    return /^[+\d().\-\s]+$/.test(text);
  }

  /**
   * Matches a country name or alias against the whole token. Bare CA is not treated as Canada.
   */
  function matchCountry(value, extraCountries) {
    var text = clean(value).replace(/\./g, "");
    var upper = text.toUpperCase();
    var i;
    var pair;
    if (!text) {
      return "";
    }
    for (i = 0; i < COUNTRY_ALIASES.length; i++) {
      pair = COUNTRY_ALIASES[i];
      if (pair[1].replace(/\./g, "").toUpperCase() === upper) {
        return pair[0];
      }
    }
    if (extraCountries && extraCountries.length) {
      for (i = 0; i < extraCountries.length; i++) {
        pair = extraCountries[i];
        if (String(pair[1] || "").toUpperCase() === text.toUpperCase()) {
          return pair[0];
        }
      }
    }
    return "";
  }

  /**
   * Claims a trailing country name on a mixed token, such as "... H3G 1J5 Canada".
   * Two-letter CA and US are left alone so a state code is not treated as a country.
   */
  function matchCountryAtEnd(value, extraCountries) {
    var text = clean(value);
    var aliases = [];
    var i;
    var pair;
    var alias;
    var stripped;
    var pattern;
    var match;
    if (!text) {
      return null;
    }
    for (i = 0; i < COUNTRY_ALIASES.length; i++) {
      aliases.push(COUNTRY_ALIASES[i]);
    }
    if (extraCountries && extraCountries.length) {
      for (i = 0; i < extraCountries.length; i++) {
        pair = extraCountries[i];
        aliases.push([pair[0], pair[1]]);
      }
    }
    aliases.sort(function (a, b) {
      return String(b[1] || "").length - String(a[1] || "").length;
    });
    for (i = 0; i < aliases.length; i++) {
      alias = String(aliases[i][1] || "");
      stripped = alias.replace(/\./g, "");
      if (!alias || stripped.length <= 2) {
        continue;
      }
      pattern = new RegExp("(?:^|[\\s,])(" + alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")$", "i");
      match = text.match(pattern);
      if (match && match.index > 0) {
        return {
          code: aliases[i][0],
          rest: clean(text.slice(0, match.index)),
        };
      }
    }
    return null;
  }

  /**
   * Finds the longest province or state name/abbreviation at the end of a locality string.
   * Returns { code, rest } or null. Two-letter matches require a word boundary.
   */
  function matchRegionAtEnd(value, table) {
    var text = clean(value);
    var upper = text.toUpperCase();
    var i;
    var name;
    var code;
    var pattern;
    var match;
    var sorted = table.slice().sort(function (a, b) {
      return b[1].length - a[1].length;
    });
    for (i = 0; i < sorted.length; i++) {
      code = sorted[i][0];
      name = sorted[i][1];
      pattern = new RegExp("(?:^|[\\s,])(" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")$", "i");
      match = text.match(pattern);
      if (match) {
        return {
          code: code,
          rest: clean(text.slice(0, match.index)),
        };
      }
      if (name.length === 2 && (upper === name || upper.slice(-3) === " " + name || upper.slice(-3) === "," + name)) {
        return {
          code: code,
          rest: clean(text.slice(0, text.length - 2).replace(/[,\s]+$/, "")),
        };
      }
    }
    return null;
  }

  /**
   * Pulls a Canadian postal, US ZIP, or UK postal from a locality string.
   */
  function extractPostal(value) {
    var text = clean(value);
    var ca = text.match(CA_POSTAL);
    var us;
    var uk;
    if (ca && (isCaPostalOnly(text) || new RegExp(CA_POSTAL.source + "\\s*$", "i").test(text))) {
      return {
        postalCode: formatCaPostal(ca),
        kind: "CA",
        rest: clean(text.replace(ca[0], " ").replace(/[,\s]+$/, "")),
      };
    }
    us = text.match(new RegExp(US_ZIP.source + "\\s*$"));
    if (us && (isUsZipOnly(text) || /\d{5}(?:-\d{4})?\s*$/.test(text))) {
      /**
       * A five-digit token that is the civic number of a street is not a ZIP.
       */
      if (!looksLikeStreet(text) || isUsZipOnly(text) || /[A-Za-z]/.test(text.replace(us[0], ""))) {
        return {
          postalCode: us[2] ? us[1] + "-" + us[2] : us[1],
          kind: "US",
          rest: clean(text.slice(0, us.index).replace(/[,\s]+$/, "")),
        };
      }
    }
    uk = text.match(new RegExp(UK_POSTAL.source + "\\s*$", "i"));
    if (uk) {
      return {
        postalCode: (uk[1] + " " + uk[2]).toUpperCase(),
        kind: "INTL",
        rest: clean(text.slice(0, uk.index).replace(/[,\s]+$/, "")),
      };
    }
    return { postalCode: "", kind: "", rest: text };
  }

  /**
   * Parses city, province/state, and postal code from one locality phrase.
   * International localities keep city and postal code and leave province empty.
   */
  function parseLocality(value, countryHint) {
    var extracted = extractPostal(value);
    var rest = extracted.rest;
    var region = null;
    var city = "";
    var province = "";
    var intl = countryHint && countryHint !== "CA" && countryHint !== "US";
    if (!intl && (extracted.kind === "CA" || (!extracted.kind && countryHint !== "US"))) {
      region = matchRegionAtEnd(rest, CA_PROVINCES);
    }
    if (!region && !intl && (extracted.kind === "US" || countryHint === "US" || extracted.kind !== "CA")) {
      region = matchRegionAtEnd(rest, US_STATES);
    }
    if (!region && !intl && extracted.kind === "CA") {
      region = matchRegionAtEnd(rest, CA_PROVINCES);
    }
    if (region) {
      province = region.code;
      rest = region.rest;
    }
    city = clean(rest.replace(/,/g, " "));
    if (city && (looksLikeStreet(city) || /\d/.test(city))) {
      return {
        city: "",
        province: province,
        postalCode: extracted.postalCode,
        kind: extracted.kind,
        leftover: city,
      };
    }
    return {
      city: city,
      province: intl ? "" : province,
      postalCode: extracted.postalCode,
      kind: extracted.kind,
      leftover: "",
    };
  }

  /**
   * Splits raw paragraph text into non-empty lines, then comma parts when a line has commas.
   */
  function tokenize(text) {
    var lines = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    var tokens = [];
    lines.forEach(function (line) {
      var trimmed = clean(line);
      var parts;
      if (!trimmed) {
        return;
      }
      if (trimmed.indexOf(",") !== -1) {
        parts = trimmed.split(",");
        parts.forEach(function (part) {
          var piece = clean(part);
          if (piece) {
            tokens.push(piece);
          }
        });
      } else {
        tokens.push(trimmed);
      }
    });
    return tokens;
  }

  /**
   * Pulls a unit out of a street line when it is written as Suite/Unit/# or 4-123 Main St.
   * Unit keywords match as whole words so "United" is not treated as a unit.
   */
  function splitStreetAndUnit(value) {
    var text = clean(value);
    var prefix = text.match(UNIT_PREFIX_STREET);
    var inline;
    var unit = "";
    var street = text;
    if (prefix) {
      return { unit: prefix[1], street: clean(prefix[2]) };
    }
    inline = text.match(UNIT_INLINE);
    if (inline) {
      unit = clean(inline[0]);
      street = clean(text.replace(inline[0], " ").replace(/[,\s]+$/, ""));
    }
    return { unit: unit, street: street };
  }

  /**
   * True when a phrase is a city candidate: letters, spaces, and accents, no digits.
   */
  function isCityPhrase(value) {
    var text = clean(value);
    return !!text && CITY_PHRASE.test(text);
  }

  /**
   * Splits "456 Elm Ave Austin" or "1380 Sherbrooke St W Montréal" into street and city.
   * A trailing street direction stays with the street. Ambiguous leftovers stay together.
   */
  function splitStreetAndCity(value) {
    var text = clean(value);
    var match = text.match(/^(.*\b(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|ct|court|pl|place|cres|crescent|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|sq|square)\b\.?)(?:\s+(N|S|E|W|NE|NW|SE|SW|North|South|East|West)\b)?\s+(.+)$/i);
    var street;
    var city;
    if (!match) {
      return { street: text, city: "" };
    }
    street = clean(match[1] + (match[2] ? " " + match[2] : ""));
    city = clean(match[3]);
    if (!looksLikeStreet(street) || !isCityPhrase(city)) {
      return { street: text, city: "" };
    }
    return { street: street, city: city };
  }

  /**
   * Splits a company or person prefix from the civic street that follows it on one line.
   */
  function splitPrefixBeforeCivic(value) {
    var text = clean(value);
    var match = text.match(/^(.*\S)\s+(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?\s+\S.*)$/);
    if (!match || /^\d/.test(match[1]) || !looksLikeStreet(match[2])) {
      return { prefix: "", street: text };
    }
    return { prefix: clean(match[1]), street: clean(match[2]) };
  }

  /**
   * Writes a one-line prefix into name and/or company.
   * Person-plus-company phrases split at the boundary. Positive company identification fills Company.
   * Ambiguous prefixes go to Recipient name, never Company. Residue with @ or a long digit run is flagged.
   */
  function assignPrefix(prefix, result) {
    var text = clean(prefix);
    var split;
    if (!text) {
      return;
    }
    if (hasContactResidue(text)) {
      stashPrefixLeftover(result, text);
      return;
    }
    split = splitPersonAndCompany(text);
    if (split) {
      if (!result.name) {
        result.name = split.name;
      } else if (result.name !== split.name) {
        stashPrefixLeftover(result, split.name);
      }
      if (!result.company) {
        result.company = split.company;
      } else if (result.company !== split.company) {
        stashPrefixLeftover(result, split.company);
      }
      return;
    }
    if (!result.company && looksLikeCompany(text)) {
      result.company = text;
      return;
    }
    if (!result.name) {
      result.name = text;
      return;
    }
    stashPrefixLeftover(result, text);
  }

  /**
   * Rebuilds a locality token from city, region, and postal pieces so existing locality parsing still runs.
   */
  function localityToken(city, region, postal) {
    return clean([city, region, postal].filter(Boolean).join(" "));
  }

  /**
   * Splits a one-line token that still holds street, city, region, and postal code.
   * Tokens that already parse as a locality or a plain street are left unchanged.
   */
  function expandCompoundToken(token, countryHint, result) {
    var text = clean(token);
    var extracted = extractPostal(text);
    var locality;
    var region = null;
    var head;
    var regionText = "";
    var split;
    var civic;
    var pieces = [];
    if (!extracted.postalCode || extracted.rest === text) {
      civic = splitPrefixBeforeCivic(text);
      if (civic.prefix) {
        assignPrefix(civic.prefix, result);
        return [civic.street];
      }
      return [text];
    }
    locality = parseLocality(text, countryHint);
    if ((locality.city && !locality.leftover) || (!locality.leftover && !looksLikeStreet(extracted.rest))) {
      return [text];
    }
    head = extracted.rest;
    if (!(countryHint && countryHint !== "CA" && countryHint !== "US")) {
      region = matchRegionAtEnd(head, extracted.kind === "US" || countryHint === "US" ? US_STATES : CA_PROVINCES);
      if (!region && extracted.kind !== "CA") {
        region = matchRegionAtEnd(head, US_STATES);
      }
      if (!region && extracted.kind === "CA") {
        region = matchRegionAtEnd(head, CA_PROVINCES);
      }
    }
    if (region) {
      regionText = clean(head.slice(region.rest.length).replace(/^[,\s]+/, ""));
      head = region.rest;
    }
    split = splitStreetAndCity(head);
    civic = splitPrefixBeforeCivic(split.city ? split.street : head);
    if (civic.prefix) {
      assignPrefix(civic.prefix, result);
    }
    if (civic.street && (split.city || looksLikeStreet(civic.street))) {
      pieces.push(civic.street);
      pieces.push(localityToken(split.city, regionText || (region && region.code) || "", extracted.postalCode));
      return pieces.filter(Boolean);
    }
    return [text];
  }

  /**
   * Expands every compound one-line token into street and locality pieces.
   */
  function expandTokens(tokens, countryHint, result) {
    var out = [];
    tokens.forEach(function (token) {
      expandCompoundToken(token, countryHint, result).forEach(function (piece) {
        if (piece) {
          out.push(piece);
        }
      });
    });
    return out;
  }

  /**
   * Pulls remaining whole-token email and phone values after substring extraction.
   * Contact lines may still sit on their own line or comma part.
   */
  function takeContacts(tokens, result) {
    return tokens.filter(function (token) {
      if (!result.email && looksLikeEmail(token)) {
        result.email = token;
        return false;
      }
      if (!result.phone && looksLikePhone(token)) {
        result.phone = token;
        return false;
      }
      return true;
    });
  }

  /**
   * Moves a filed name or company that still holds @ or a long digit run into remainder.
   */
  function flagFiledContactResidue(result, unused) {
    if (result.name && hasContactResidue(result.name)) {
      unused.push(result.name);
      result.name = "";
    }
    if (result.company && hasContactResidue(result.company)) {
      unused.push(result.company);
      result.company = "";
    }
    return unused;
  }

  /**
   * Strips a trailing country name from mixed tokens after whole-token country lines are claimed.
   */
  function stripTrailingCountries(tokens, extraCountries, result) {
    var i;
    var matched;
    for (i = tokens.length - 1; i >= 0; i--) {
      matched = matchCountryAtEnd(tokens[i], extraCountries);
      if (matched && matched.rest) {
        if (!result.country) {
          result.country = matched.code;
        }
        tokens[i] = matched.rest;
        break;
      }
    }
    return tokens.filter(Boolean);
  }

  /**
   * True when street still holds a postal code or a long unparsed address dump.
   */
  function streetSwallowedAddress(result) {
    var street = clean(result.street);
    var postal;
    if (!street) {
      return false;
    }
    postal = extractPostal(street);
    if (postal.postalCode && postal.postalCode !== result.postalCode) {
      return true;
    }
    return !result.city && !result.postalCode && !result.country && street.split(" ").length >= 6;
  }

  /**
   * True when a token is a city candidate: letters, accents, and spaces, no digits, not a street or unit.
   */
  function looksLikeCity(value) {
    var text = clean(value);
    return !!text && isCityPhrase(text) && !looksLikeStreet(text) && !looksLikeUnit(text) && !looksLikeCompany(text);
  }

  /**
   * Parses a pasted or typed address paragraph into structured fields.
   * Ambiguous tokens stay in remainder. Absent country leaves country blank.
   * Embedded contacts, one-line locality tails, and company prefixes are claimed before leftover flagging.
   */
  function parseAddress(text, options) {
    var result = emptyResult();
    var raw = String(text || "");
    var extraCountries = options && options.countries;
    var extracted;
    var tokens;
    var unused = [];
    var i;
    var token;
    var country;
    var locality;
    var streetUnit;
    var split;
    if (!clean(raw)) {
      return result;
    }

    /**
     * Email and phone substrings are claimed from the raw paste before lines and commas are split.
     */
    extracted = extractEmbeddedContacts(raw);
    if (extracted.email) {
      result.email = extracted.email;
    }
    if (extracted.phone) {
      result.phone = extracted.phone;
    }
    tokens = tokenize(extracted.text);
    if (!tokens.length) {
      return result;
    }

    /**
     * Remaining whole-token email and phone lines may sit before or after the address block.
     */
    tokens = takeContacts(tokens, result);

    /**
     * A country token may sit on the last line. Bare CA is not treated as Canada.
     */
    for (i = tokens.length - 1; i >= 0; i--) {
      country = matchCountry(tokens[i], extraCountries);
      if (country) {
        result.country = country;
        tokens.splice(i, 1);
        break;
      }
    }

    /**
     * A one-line address may end with a country name attached to the locality.
     */
    tokens = stripTrailingCountries(tokens, extraCountries, result);

    /**
     * One-line tokens that still hold street, city, region, and postal code are split
     * so existing locality and street rules can claim each piece.
     */
    tokens = expandTokens(tokens, result.country, result);

    if (!tokens.length) {
      return result;
    }

    /**
     * A lone postal code fills postalCode and nothing else.
     */
    if (tokens.length === 1 && isCaPostalOnly(tokens[0])) {
      result.postalCode = formatCaPostal(tokens[0].match(CA_POSTAL));
      return result;
    }
    if (tokens.length === 1 && isUsZipOnly(tokens[0])) {
      result.postalCode = tokens[0];
      return result;
    }

    /**
     * A lone name or company fills that field when the token is unambiguous.
     */
    if (tokens.length === 1 && looksLikeCompany(tokens[0])) {
      result.company = tokens[0];
      return result;
    }
    if (tokens.length === 1 && looksLikePersonName(tokens[0])) {
      result.name = tokens[0];
      return result;
    }
    if (tokens.length === 1 && looksLikeUnit(tokens[0])) {
      result.unit = tokens[0];
      return result;
    }

    /**
     * Claim locality tokens wherever they sit, including when trailing junk follows.
     */
    var beforeLocality = [];
    var afterLocality = [];
    var seenLocality = false;
    for (i = 0; i < tokens.length; i++) {
      token = tokens[i];
      locality = parseLocality(token, result.country);
      if (!(locality.postalCode || locality.province)) {
        if (seenLocality) {
          afterLocality.push(token);
        } else {
          beforeLocality.push(token);
        }
        continue;
      }
      seenLocality = true;
      if (locality.postalCode && !result.postalCode) {
        result.postalCode = locality.postalCode;
      } else if (locality.postalCode && result.postalCode && locality.postalCode !== result.postalCode) {
        afterLocality.push(token);
        continue;
      }
      if (locality.province && !result.province) {
        result.province = locality.province;
      }
      if (locality.city && !result.city) {
        result.city = locality.city;
      } else if (locality.leftover) {
        split = splitStreetAndCity(locality.leftover);
        if (!result.street && looksLikeStreet(split.street)) {
          streetUnit = splitStreetAndUnit(split.street);
          result.street = streetUnit.street;
          if (streetUnit.unit && !result.unit) {
            result.unit = streetUnit.unit;
          }
          if (split.city && !result.city) {
            result.city = split.city;
          } else if (split.city && result.city && split.city !== result.city) {
            beforeLocality.push(split.city);
          }
        } else if (!result.city && looksLikeCity(locality.leftover)) {
          result.city = locality.leftover;
        } else {
          beforeLocality.push(locality.leftover);
        }
      } else if (locality.city && result.city && locality.city !== result.city) {
        afterLocality.push(token);
      }
    }

    tokens = beforeLocality;
    unused = [];

    /**
     * Remaining tokens: unit, street, then the city token that sat before locality.
     */
    for (i = 0; i < tokens.length; i++) {
      token = tokens[i];
      if (!result.unit && looksLikeUnit(token)) {
        result.unit = token;
        continue;
      }
      if (!result.street && looksLikeStreet(token)) {
        streetUnit = splitStreetAndUnit(token);
        result.street = streetUnit.street;
        if (streetUnit.unit && !result.unit) {
          result.unit = streetUnit.unit;
        }
        continue;
      }
      unused.push(token);
    }

    tokens = unused;
    unused = [];
    /**
     * City is the last city-like token before the locality phrase.
     * Tokens after locality stay unused so trailing junk is flagged, not guessed as city.
     */
    if (!result.city && (result.street || result.postalCode || result.province)) {
      for (i = tokens.length - 1; i >= 0; i--) {
        if (looksLikeCity(tokens[i])) {
          result.city = tokens[i];
          tokens.splice(i, 1);
          break;
        }
      }
    }
    unused = tokens.concat(afterLocality);
    if (result._prefixLeftovers && result._prefixLeftovers.length) {
      unused = result._prefixLeftovers.concat(unused);
    }
    delete result._prefixLeftovers;

    /**
     * A leftover line that is "<person name> <company phrase>" splits before the whole line is filed as company.
     * Residue with @ or a long digit run is never filed clean into name or company.
     */
    unused = unused.filter(function (item) {
      var splitPerson;
      if (hasContactResidue(item)) {
        return true;
      }
      splitPerson = splitPersonAndCompany(item);
      if (splitPerson) {
        if (!result.name) {
          result.name = splitPerson.name;
        }
        if (!result.company) {
          result.company = splitPerson.company;
        }
        if (result.name === splitPerson.name && result.company === splitPerson.company) {
          return false;
        }
      }
      return true;
    });
    /**
     * Leading unused lines may be a company or a personal name. Ambiguous leftovers stay unused.
     */
    unused = unused.filter(function (item) {
      if (hasContactResidue(item)) {
        return true;
      }
      if (!result.company && looksLikeCompany(item)) {
        result.company = item;
        return false;
      }
      return true;
    });
    unused = unused.filter(function (item) {
      if (hasContactResidue(item)) {
        return true;
      }
      if (!result.name && looksLikePersonName(item)) {
        result.name = item;
        return false;
      }
      return true;
    });
    /**
     * A single given name is a valid recipient when a company line is also present.
     */
    unused = unused.filter(function (item) {
      if (hasContactResidue(item)) {
        return true;
      }
      if (!result.name && result.company && looksLikeGivenName(item)) {
        result.name = item;
        return false;
      }
      return true;
    });

    /**
     * International: do not force province/state from a leftover region-like token.
     */
    if (result.country && result.country !== "CA" && result.country !== "US") {
      if (result.province) {
        unused.push(result.province);
        result.province = "";
      }
    }

    /**
     * A street that still holds the postal code or a long unparsed dump is not a clean success.
     */
    if (streetSwallowedAddress(result)) {
      unused.unshift(result.street);
      result.street = "";
    }

    unused = flagFiledContactResidue(result, unused);

    result.remainder = unused.map(clean).filter(Boolean).join("\n");
    result.flagged = !!result.remainder;
    if (!result.street && !result.city && !result.postalCode && !result.unit && !result.name && !result.company && !result.province && !result.country && !result.phone && !result.email) {
      result.remainder = clean(raw.replace(/\r\n/g, "\n"));
      result.flagged = true;
    }
    return result;
  }

  /**
   * Describes paste-field state after a parse. The field keeps the full pasted text.
   * A partial parse still flags leftover with error state on that retained text.
   */
  function paragraphFieldAfterParse(parsed) {
    var flagged = !!(parsed && parsed.flagged);
    return {
      retainValue: true,
      error: flagged,
      errorText: flagged ? "Some of this address could not be parsed." : "",
    };
  }

  /**
   * Copies current structured values so apply does not mutate the caller's object.
   */
  function copyFields(current) {
    var next = {};
    PARSE_FIELDS.forEach(function (field) {
      next[field] = current && current[field] != null ? String(current[field]) : "";
    });
    return next;
  }

  /**
   * Writes parsed values into structured fields.
   * Paste overwrites every parsed field. Blur skips a field the user edited by hand after the last parse.
   * Empty parsed values never clear a field. Blank country leaves the current selection.
   * Phone and email follow the same paste and hand-edited rules as the address fields.
   */
  function applyParsedFields(current, parsed, options) {
    var next = copyFields(current);
    var paste = !!(options && options.paste);
    var handEdited = (options && options.handEdited) || {};
    PARSE_FIELDS.forEach(function (field) {
      var value = parsed && parsed[field] ? String(parsed[field]) : "";
      if (!value) {
        return;
      }
      if (!paste && handEdited[field]) {
        return;
      }
      next[field] = value;
    });
    return next;
  }

  return {
    parseAddress: parseAddress,
    applyParsedFields: applyParsedFields,
    paragraphFieldAfterParse: paragraphFieldAfterParse,
    PARSE_FIELDS: PARSE_FIELDS,
  };
});
