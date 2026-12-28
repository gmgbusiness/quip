/**
 * Dummy second-factor check. Any six digits succeed.
 * Replace the body of verifyTwoFactor with TOTP later; keep the same signature.
 */
function verifyTwoFactor(code) {
  return typeof code === "string" && /^\d{6}$/.test(code);
}

/**
 * Returns true when the authenticated user has completed the second factor.
 */
function isTwoFactorVerified(record) {
  return !!(record && record.get("twoFactorVerified"));
}

module.exports = {
  verifyTwoFactor: verifyTwoFactor,
  isTwoFactorVerified: isTwoFactorVerified,
};
