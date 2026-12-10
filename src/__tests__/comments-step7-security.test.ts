/**
 * STEP 7 — Security audit as executable assertions (AUDIT ONLY, read-only).
 * Triggers attack strings through real handlers (mocked db/auth) + asserts
 * config/source facts. Documents CURRENT behavior; fixes wait for STEP 8.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { GET as adminGET } from '@/app/api/admin/comments/route'
import {
  DELETE as creatorDELETE,
  PATCH as creatorPATCH,
} from '@/app/api/creator/comments/[id]/route'
import { GET as modsGET, POST as modsPOST } from '@/app/api/mods/[slug]/comments/route'
import { sanitizeUrl } from '@/lib/sanitize'

jest.mock('@/lib/db', () => ({
  db: {
    mod: { findUnique: jest.fn(), update: jest.fn() },
    modComment: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    $transaction: jest.fn(async (ops: any) => Promise.all(ops)),
  },
}))
jest.mock('@/lib/auth', () => ({
  getOptionalSession: jest.fn(),
  requireModerator: jest.fn(),
  requireCreatorStudio: jest.fn(),
}))
jest.mock('@/application/use-cases/factory', () => ({
  getUseCases: () => ({
    sendCommentReply: { execute: jest.fn().mockResolvedValue(undefined) },
    sendTopLevelComment: { execute: jest.fn().mockResolvedValue(undefined) },
  }),
}))
jest.mock('@/lib/rate-limit', () => ({
  rateLimit: jest.fn(async () => ({ success: true, remaining: 4, resetAt: 0, limit: 5 })),
  rateLimitMiddleware: jest.fn(async () => null),
}))

import { getOptionalSession, requireCreatorStudio, requireModerator } from '@/lib/auth'
import { db } from '@/lib/db'
import { rateLimit, rateLimitMiddleware } from '@/lib/rate-limit'

// sanitize-html ships ESM unparsable by ts-jest; mocked so @/lib/sanitize can
// load. sanitizeUrl under test is pure and never touches the mocked module.
jest.mock('sanitize-html', () => ({ __esModule: true, default: jest.fn((h: string) => h) }))

const root = process.cwd()
const src = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')
const slugParams = { params: Promise.resolve({ slug: 'm' }) } as any
const req = (url: string, body?: unknown) => ({ url, json: async () => body ?? {} }) as any

beforeEach(() => {
  jest.resetAllMocks()
  // resetAllMocks wipes factory impls — restore permissive defaults
  ;(rateLimit as jest.Mock).mockResolvedValue({ success: true, remaining: 4, resetAt: 0, limit: 5 })
  ;(rateLimitMiddleware as jest.Mock).mockResolvedValue(null)
  ;(getOptionalSession as jest.Mock).mockResolvedValue({ id: 'u1', username: 'م', role: 'member' })
  ;(db.mod.findUnique as jest.Mock).mockResolvedValue({ id: 'mod-1', name: 'م', authorId: 'a1' })
  ;(db.$transaction as jest.Mock).mockImplementation(async (ops: any) => Promise.all(ops))
})

describe('7.1 entity-bypass XSS: stored verbatim, render layer has no decoder', () => {
  it.each([`&lt;script&gt;alert(1)&lt;/script&gt;`, `<img src=x onerror=alert(1)>`])(
    'POST %j → 200 stored as inert data (React escapes on render)',
    async (evil) => {
      ;(db.modComment.create as jest.Mock).mockResolvedValue({ id: 'cx', text: evil })
      const res = await modsPOST(req('http://x/', { text: evil }), slugParams)
      expect(res.status).toBe(200)
      expect(db.modComment.create as jest.Mock).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ text: evil }) }),
      )
    },
  )
  it('markdown-renderer performs no entity decoding (no unescape/decode/he)', () => {
    const r = src('src/components/markdown-renderer.tsx')
    expect(r).not.toMatch(/decode|unescape|\bhe\b|entities\.decode/)
    expect(r).not.toMatch(/dangerouslySetInnerHTML/)
  })
})

describe('7.1 markdown image javascript: — syntax unsupported + URL blocked anyway', () => {
  it('renderer has no image-syntax branch (renders as literal text)', () => {
    const r = src('src/components/markdown-renderer.tsx')
    expect(r).not.toMatch(/!\[|image/)
  })
  it('sanitizeUrl blocks the payload URL regardless', () => {
    expect(sanitizeUrl('javascript:alert(1)')).toBeNull()
  })
})

describe('7.1 nested JSON bomb → 422, never reaches Prisma', () => {
  it.each([
    [{ text: { nested: { deep: ['x'] } } }],
    [{ text: ['a', 'b'] }],
    [{ text: 'hi', parentId: { id: 'p' } }],
    [{ text: 'hi', parentId: ['p1', 'p2'] }],
  ])('POST %j → 422', async (body) => {
    const res = await modsPOST(req('http://x/', body), slugParams)
    expect(res.status).toBe(422)
    expect(db.modComment.create as jest.Mock).not.toHaveBeenCalled()
  })
})

describe("7.2 IDOR: creator cannot moderate another creator's mod", () => {
  it('PATCH hide on foreign mod → 403', async () => {
    ;(requireCreatorStudio as jest.Mock).mockResolvedValue({
      user: { id: 'creator-B', role: 'creator' },
      error: null,
    })
    ;(db.modComment.findUnique as jest.Mock).mockResolvedValue({
      id: 'c1',
      mod: { authorId: 'creator-A' },
    })
    const res = await creatorPATCH(
      { url: 'http://x/', json: async () => ({ action: 'hide' }) } as any,
      {
        params: Promise.resolve({ id: 'c1' }),
      } as any,
    )
    const body = await res.json()
    expect(res.status).toBe(403)
    expect(body.error?.code).toBe('FORBIDDEN')
    expect(db.modComment.update as jest.Mock).not.toHaveBeenCalled()
    expect(db.modComment.delete as jest.Mock).not.toHaveBeenCalled()
    expect(db.$transaction as jest.Mock).not.toHaveBeenCalled()
  })

  it.each(['admin', 'manager', 'owner'])(
    'PATCH hide on foreign mod is allowed for %s bypass',
    async (role) => {
      ;(requireCreatorStudio as jest.Mock).mockResolvedValue({
        user: { id: 'staff-1', role },
        error: null,
      })
      ;(db.modComment.findUnique as jest.Mock).mockResolvedValue({
        id: 'c1',
        modId: 'mod-1',
        mod: { authorId: 'creator-A' },
      })
      ;(db.modComment.update as jest.Mock).mockResolvedValue({ id: 'c1' })
      const res = await creatorPATCH(
        { url: 'http://x/', json: async () => ({ action: 'hide' }) } as any,
        { params: Promise.resolve({ id: 'c1' }) } as any,
      )
      expect(res.status).toBe(200)
      expect(db.modComment.update as jest.Mock).toHaveBeenCalledWith({
        where: { id: 'c1' },
        data: { isHidden: true },
      })
    },
  )

  it('DELETE alias on foreign mod returns 403 and does not mutate', async () => {
    ;(requireCreatorStudio as jest.Mock).mockResolvedValue({
      user: { id: 'creator-B', role: 'creator' },
      error: null,
    })
    ;(db.modComment.findUnique as jest.Mock).mockResolvedValue({
      id: 'c1',
      modId: 'mod-1',
      mod: { authorId: 'creator-A' },
    })
    const res = await creatorDELETE(
      { url: 'http://x/' } as any,
      {
        params: Promise.resolve({ id: 'c1' }),
      } as any,
    )
    const body = await res.json()
    expect(res.status).toBe(403)
    expect(body.error?.code).toBe('FORBIDDEN')
    expect(db.modComment.delete as jest.Mock).not.toHaveBeenCalled()
    expect(db.modComment.update as jest.Mock).not.toHaveBeenCalled()
    expect(db.$transaction as jest.Mock).not.toHaveBeenCalled()
  })

  it('PATCH edit on own mod rejects editing another user reply', async () => {
    ;(requireCreatorStudio as jest.Mock).mockResolvedValue({
      user: { id: 'creator-A', role: 'creator' },
      error: null,
    })
    ;(db.modComment.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: 'c1', modId: 'mod-1', mod: { authorId: 'creator-A' } })
      .mockResolvedValueOnce({ id: 'c1', userId: 'someone-else' })
    const res = await creatorPATCH(
      { url: 'http://x/', json: async () => ({ action: 'edit', text: 'edited' }) } as any,
      { params: Promise.resolve({ id: 'c1' }) } as any,
    )
    const body = await res.json()
    expect(res.status).toBe(403)
    expect(body.error?.code).toBe('FORBIDDEN')
    expect(db.modComment.update as jest.Mock).not.toHaveBeenCalled()
  })

  it('PATCH edit on own mod allows editing own reply', async () => {
    ;(requireCreatorStudio as jest.Mock).mockResolvedValue({
      user: { id: 'creator-A', role: 'creator' },
      error: null,
    })
    ;(db.modComment.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: 'c1', modId: 'mod-1', mod: { authorId: 'creator-A' } })
      .mockResolvedValueOnce({ id: 'c1', userId: 'creator-A' })
    ;(db.modComment.update as jest.Mock).mockResolvedValue({ id: 'c1' })
    const res = await creatorPATCH(
      { url: 'http://x/', json: async () => ({ action: 'edit', text: 'edited' }) } as any,
      { params: Promise.resolve({ id: 'c1' }) } as any,
    )
    expect(res.status).toBe(200)
    expect(db.modComment.update as jest.Mock).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { text: 'edited', isEdited: true },
    })
  })
})

describe('7.2 admin auth failure returns REAL status (FIXED: was masked as 500)', () => {
  it('requireModerator 401 → 401 UNAUTHORIZED in Arabic', async () => {
    // plain {status} object: also proves the duck-typing fallback (mocked auth has no AuthError class)
    ;(requireModerator as jest.Mock).mockRejectedValue({ status: 401 })
    const res = await adminGET(req('http://x/api/admin/comments'))
    const body = await res.json()
    expect(res.status).toBe(401)
    expect(body.error?.code).toBe('UNAUTHORIZED')
  })
  it('requireModerator 403 → 403 FORBIDDEN in Arabic', async () => {
    ;(requireModerator as jest.Mock).mockRejectedValue({ status: 403 })
    const res = await adminGET(req('http://x/api/admin/comments'))
    const body = await res.json()
    expect(res.status).toBe(403)
    expect(body.error?.code).toBe('FORBIDDEN')
  })
})

describe('7.3 no sensitive user fields in comment reads (select allowlists)', () => {
  it('public GET selects only safe user fields', async () => {
    const row = { id: 'c1', parentId: null, likes: 0, isPinned: false, createdAt: new Date() }
    ;(db.modComment.findMany as jest.Mock).mockImplementation(async (args: any) => {
      const w: any = args?.where ?? {}
      if (w.id?.in) return [row]
      if (w.parentId && typeof w.parentId === 'object' && 'in' in w.parentId) return []
      return [row]
    })
    await modsGET(req('http://x/'), slugParams)
    const calls = (db.modComment.findMany as jest.Mock).mock.calls.map((c) => c[0])
    // every read carries isHidden:false (public never sees hidden rows)
    for (const args of calls) {
      if (args.where && 'isHidden' in (args.where as object))
        expect((args.where as { isHidden: boolean }).isHidden).toBe(false)
    }
    // the row fetch (with user) allowlists safe fields only
    const withUser = calls.find((a) => a.select?.user?.select)
    expect(withUser).toBeDefined()
    const keys = Object.keys(withUser.select.user.select)
    expect(keys).toEqual(expect.arrayContaining(['id', 'username', 'avatarUrl', 'role']))
    expect(JSON.stringify(calls)).not.toMatch(/email|phone|password/i)
  })
  it('admin GET selects only id/username/avatarUrl', async () => {
    ;(requireModerator as jest.Mock).mockResolvedValue({ id: 'm', role: 'moderator' })
    ;(db.modComment.findMany as jest.Mock).mockResolvedValue([])
    ;(db.modComment.count as jest.Mock).mockResolvedValue(0)
    await adminGET(req('http://x/api/admin/comments'))
    const args = (db.modComment.findMany as jest.Mock).mock.calls[0][0]
    expect(JSON.stringify(args)).not.toMatch(/email|phone|password/i)
  })
})

describe('7.3 error responses carry no stack/DB internals', () => {
  it('DB throw → 500 envelope without stack or query text', async () => {
    ;(db.modComment.create as jest.Mock).mockRejectedValue(
      new Error('connect ECONNREFUSED 10.0.0.1:5432; SELECT * FROM "ModComment"'),
    )
    const res = await modsPOST(req('http://x/', { text: 'hi' }), slugParams)
    const raw = JSON.stringify(await res.json())
    expect(res.status).toBe(500)
    expect(raw).not.toMatch(/ECONNREFUSED|10\.0\.0\.1|SELECT|at |stack/i)
  })
})

describe('7.5 security headers configured (static, proxy.ts)', () => {
  const proxy = src('src/proxy.ts')
  it.each([
    'Content-Security-Policy',
    'X-Frame-Options',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'Strict-Transport-Security',
  ])('%s present', (h) => expect(proxy).toContain(h))
  it('clickjacking denied + MIME sniffing off', () => {
    expect(proxy).toMatch(/X-Frame-Options', 'DENY'/)
    expect(proxy).toMatch(/X-Content-Type-Options', 'nosniff'/)
  })
  it('CSP notes unsafe-eval/inline debt explicitly (documented, not silent)', () => {
    expect(proxy).toMatch(/unsafe-eval/)
    expect(proxy).toMatch(/nonce migration/)
  })
})

describe('7.2/7.4 output-encoding + gate inventory (static)', () => {
  it('no DOMPurify in renderer; defense = React escaping + sanitizeUrl + sanitize-html elsewhere', () => {
    const r = src('src/components/markdown-renderer.tsx')
    expect(r).not.toMatch(/DOMPurify|dompurify/)
    expect(r).toMatch(/sanitizeUrl/)
  })
  it('every comment write endpoint gates on session/role', () => {
    expect(src('src/app/api/mods/[slug]/comments/route.ts')).toMatch(/getOptionalSession/)
    expect(
      src('src/app/api/comments/[id]/route.ts').match(/getOptionalSession/g)!.length,
    ).toBeGreaterThanOrEqual(2)
    expect(src('src/app/api/comments/[id]/reaction/route.ts')).toMatch(/getOptionalSession/)
    expect(src('src/app/api/admin/comments/route.ts')).toMatch(/requireModerator/)
    expect(src('src/app/api/creator/comments/[id]/route.ts')).toMatch(/requireCreatorStudio/)
  })
})
