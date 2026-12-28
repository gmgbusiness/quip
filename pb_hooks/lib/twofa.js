/**
 * Dummy second-factor check. Any six digits succeed.
 * Replace the body of verifyTwoFactor with TOTP later; keep the same signature.
 */
function verifyTwoFactor(code) {
  return typeof code === "string" && /^\d{6}$/.test(code);
}

/**
 * Reads the bearer token from the current request Authorization header.
 */
function requestToken(e) {
  var header = "";
  try {
    header = e.request.header.get("Authorization") || "";
  } catch (err) {
    header = "";
  }
  return String(header).replace(/^Bearer\s+/i, "").trim();
}

/**
 * Returns true when this session's token completed dummy 2FA.
 * Verification is bound to the auth token so another browser stays challenged.
 */
function isTwoFactorVerified(record, token) {
  if (!record || !record.get("twoFactorVerified")) {
    return false;
  }
  var stored = String(record.get("twoFactorToken") || "");
  if (!stored) {
    return false;
  }
  if (!token) {
    return false;
  }
  return stored === String(token);
}

module.exports = {
  verifyTwoFactor: verifyTwoFactor,
  isTwoFactorVerified: isTwoFactorVerified,
  requestToken: requestToken,
};
