#!/usr/bin/env node
/**
 * Postinstall Prisma client generation (Batch A build reliability).
 *
 * `prisma generate` downloads engine binaries on first run. A transient
 * network failure during that download (measured: ECONNRESET) used to abort
 * the whole `bun install`, even though every package had installed fine.
 *
 * Behavior:
 * - Runs `prisma generate`, retrying once after a short delay.
 * - If generation still fails for a NETWORK-class reason (engine download),
 *   print a loud warning with the explicit recovery command and exit 0 so
 *   the install itself succeeds. The client is NOT generated in that case;
 *   run `bun run db:generate` once the network is back, before `bun run dev`.
 * - Any other failure (schema error, missing CLI, ...) exits non-zero:
 *   those are real problems and must not be swallowed.
 *
 * Entry points that require the client and therefore generate explicitly
 * (hard failure there is correct): `bun run build`, CI workflows
 * (`bunx prisma generate`), and the Vercel build (`scripts/vercel-build.ts`).
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const NETWORK_ERROR =
  /ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|fetch failed|Failed to fetch|network|binaries\.prisma|checkpoint\.prisma|download/i

const localBin = join(process.cwd(), 'node_modules', '.bin', 'prisma')
const command = existsSync(localBin) ? localBin : 'prisma'

function attemptGenerate() {
  const result = spawnSync(command, ['generate'], {
    encoding: 'utf8',
    env: process.env,
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (output) process.stdout.write(output)
  return { status: result.status, error: result.error, output }
}

let last = attemptGenerate()
if (last.status !== 0 && !last.error) {
  console.warn('[postinstall] prisma generate failed once; retrying in 3s...')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000)
  last = attemptGenerate()
}

if (last.status === 0) {
  process.exit(0)
}

if (!last.error && NETWORK_ERROR.test(last.output)) {
  console.warn(
    [
      '',
      '[postinstall] WARNING: Prisma client was NOT generated because the',
      'engine download failed (network error above). The install itself',
      'succeeded. Before running the app, generate the client explicitly:',
      '',
      '    bun run db:generate',
      '',
      'CI, Vercel, and `bun run build` generate explicitly and will fail',
      'hard if generation is impossible there.',
      '',
    ].join('\n'),
  )
  process.exit(0)
}

console.error('[postinstall] prisma generate failed for a non-network reason; failing install.')
process.exit(last.status ?? 1)
