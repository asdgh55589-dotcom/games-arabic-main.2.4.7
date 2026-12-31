/**
 * Network-failure classification for the postinstall Prisma generate.
 *
 * Only specific network signals count: OS/DNS error codes, Prisma engine
 * download hosts, node-fetch request-failure phrasing, and anchored
 * engine-download failure phrasing. Generic occurrences of the words
 * "network" or "download" are NOT sufficient: a schema validation error
 * mentioning a model/field/type with those names (measured false positive:
 * model NetworkDownloadProbe, field `network DownloadMissingType`) must
 * remain a hard failure.
 */
const NETWORK_ERROR_PATTERNS = [
  // OS / DNS error codes from the failed connection itself.
  /\b(ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|EHOSTUNREACH|ENETUNREACH)\b/,
  // Prisma engine download / checkpoint hosts.
  /\b(binaries\.prisma\.sh|checkpoint\.prisma\.io)\b/,
  // node-fetch style request failure, as captured from Prisma engine
  // downloads: "request to https://... failed, reason: connect ...".
  /request to https?:\/\/\S+ failed, reason:/i,
  // undici fetch failure phrasing.
  /\bfetch failed\b/i,
  // Anchored engine-download failure phrasing (never bare "download").
  /failed to download[^\n]*\bengine\b/i,
  /\bengine\b[^\n]*download[^\n]*fail/i,
]

function isNetworkError(output) {
  if (!output) return false
  return NETWORK_ERROR_PATTERNS.some((pattern) => pattern.test(output))
}

// CommonJS so both the .mjs postinstall script (default import) and the
// Jest suite (ts-jest/CommonJS) can load the same classifier.
module.exports = { isNetworkError }
