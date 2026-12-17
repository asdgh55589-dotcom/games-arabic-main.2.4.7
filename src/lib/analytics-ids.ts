/**
 * Strict ID patterns for third-party analytics tags. IDs are interpolated
 * into inline scripts / script URLs, so anything outside these patterns is
 * rejected instead of being escaped after the fact.
 */

// Microsoft Clarity project IDs are short alphanumeric tokens.
export const CLARITY_ID_PATTERN = /^[A-Za-z0-9-]{6,20}$/

// Google Analytics 4 measurement IDs: G-XXXXXXXXXX (alphanumeric suffix).
export const GA_MEASUREMENT_ID_PATTERN = /^G-[A-Za-z0-9]{6,20}$/

export function isValidClarityId(id: string | undefined | null): id is string {
  return typeof id === 'string' && CLARITY_ID_PATTERN.test(id)
}

export function isValidGaMeasurementId(id: string | undefined | null): id is string {
  return typeof id === 'string' && GA_MEASUREMENT_ID_PATTERN.test(id)
}
