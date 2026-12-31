/**
 * Build-phase detection (Batch A build reliability).
 *
 * Next.js sets process.env.NEXT_PHASE itself: 'phase-production-build'
 * while `next build` runs, 'phase-production-server' for the production
 * server, and 'phase-development-server' for `next dev` (verified in
 * next/dist/shared/lib/constants.js and next/dist/build/index.js, which
 * assigns NEXT_PHASE before compiling).
 *
 * This is deliberately NOT a user-controlled environment switch: nothing in
 * deployment configuration sets NEXT_PHASE, so this gate cannot disable
 * database access during production runtime. It only lets build-time code
 * skip work that is unnecessary or harmful during `next build`
 * (connection-pool warm-up, prerender parameter queries, Prisma error-log
 * noise from fail-open build queries).
 */
export function isProductionBuildPhase(): boolean {
  return process.env.NEXT_PHASE === 'phase-production-build'
}
