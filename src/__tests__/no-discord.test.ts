/**
 * Deploy-readiness audit D.2: Discord login is removed (OAuth provider,
 * link-account enum, settings UI, social-link maps, i18n). Discord survives in
 * exactly one place by owner decision (2026-11): the team-contact link type in
 * src/app/api/creator/team/contacts/[id]/route.ts (CONTACT_LINK_TYPES +
 * URL_TYPES), plus the same contact-link type value in the backup
 * restore enum (src/lib/backup.ts teamContactLink), added at owner
 * request so legitimate team contact links survive restore. Those
 * paths are allowlisted below with exact matches -
 * everything else keeps zero case-insensitive hits under src/ (this file
 * itself and src/__tests__/ are excluded: they name the pattern under test).
 */
import { execSync } from 'node:child_process'
import * as path from 'node:path'

const ROOT = path.resolve(__dirname, '..', '..')
const SELF = path.relative(ROOT, __filename)
const ALLOWED_PATHS = new Set([
  'src/app/api/creator/team/contacts/[id]/route.ts',
  'src/lib/backup.ts',
])

describe('discord vapor', () => {
  it("zero 'discord' hits in src/ (intentional contact-link allowlist)", () => {
    let out = ''
    try {
      out = execSync('grep -rli "discord" src/ --include="*.ts" --include="*.tsx" || true', {
        cwd: ROOT,
        encoding: 'utf8',
      })
    } catch {
      out = ''
    }
    const hits = out
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((f) => f !== SELF)
      .filter((f) => !f.includes('__tests__/'))
      .filter((f) => !ALLOWED_PATHS.has(f))
    expect(hits).toEqual([])
  })
})
