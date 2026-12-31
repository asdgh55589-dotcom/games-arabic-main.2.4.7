/**
 * Batch A hardening (C3): postinstall network-error classification.
 *
 * Generic occurrences of "network" or "download" must NOT classify a
 * failure as a network failure. The confirmed false positive was a schema
 * validation error for model NetworkDownloadProbe with field
 * `network DownloadMissingType`, which soft-failed the install before
 * this tightening. Genuine connection/DNS/engine-download failures must
 * still soft-fail so a transient download problem does not abort install.
 */
// CommonJS classifier shared with the .mjs postinstall script.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { isNetworkError } = require('../../scripts/postinstall-network-error.cjs') as {
  isNetworkError: (output: string) => boolean
}

describe('isNetworkError', () => {
  it.each([
    "Error: aborted\ncode: 'ECONNRESET', attemptNumber: 1, retriesLeft: 2",
    'request to https://127.0.0.1:9/prisma-engines/all_commits/abc/schema-engine.gz.sha256 failed, reason: connect ECONNREFUSED 127.0.0.1:9',
    'connect ETIMEDOUT 203.0.113.10:443',
    'getaddrinfo ENOTFOUND binaries.prisma.sh',
    'getaddrinfo EAI_AGAIN checkpoint.prisma.io',
    'Failed to download the engine from https://binaries.prisma.sh/all_commits/abc/query-engine.gz',
    'Error: fetch failed',
  ])('classifies genuine network failure as network: %s', (output) => {
    expect(isNetworkError(output)).toBe(true)
  })

  it.each([
    // Confirmed false positive (Batch A verification): schema validation
    // error whose model/field/type names contain network/download.
    [
      'error: Type "DownloadMissingType" is neither a built-in type, nor refers to another model, composite type, or enum.',
      'model NetworkDownloadProbe { id String @id',
      '  network DownloadMissingType',
    ].join('\n'),
    'error: The field `downloadCount` on model `Network` is missing a relation.',
    'Error: P1012 schema validation failed in /home/user/download/project/prisma/schema.prisma',
    'error: network timeout setting is invalid in the datasource block',
    '',
  ])('does not classify non-network failure as network: %s', (output) => {
    expect(isNetworkError(output)).toBe(false)
  })
})
