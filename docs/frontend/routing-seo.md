# Routing & SEO

## File routes (App Router)

- `src/app/<route>/page.tsx` - imports its view from `src/views/` and exports
  `generateMetadata` per page.
- Dynamic segments: `[slug]` (mod/game/game pages), `[user]` (profile), `[id]` (admin records),
  `[key]` (platform). Client pages read them with `useParams()`.

## Legacy `?view=` migration (301s, verified in next.config.ts)

Static legacy URLs 301-redirect via `redirects()` lists:
`view=support|problems|about|terms|privacy|explore|community` -> static pages,
`view=login|settings|notifications|upload` and `view=series|teams` lists, media consolidation
(`/admin/social/**`, `/admin/publish/**` -> `/admin/media/**`), `/become-creator` ->
`/become-creator/apply`. Parametric legacy URLs are handled in `src/proxy.ts`
(e.g. `apiPathToAdminPath` helpers map admin API paths). Do not reintroduce `?view=` URLs.

## SEO surface (verified)

| Piece | Location |
|---|---|
| `metadataBase` | `https://games-arabic.com` + title template (`%s | Games Arabic`) in `src/app/layout.tsx` |
| Canonical URL env | `NEXT_PUBLIC_SITE_URL` (sitemap, robots, OG, email links) |
| Sitemap / robots | `src/app/sitemap.ts`, `src/app/robots.ts` |
| Structured data | `src/lib/seo/structured-data.ts` (`organizationJsonLd` in root layout) |
| Dynamic updater | `src/components/seo-updater.tsx` mounted in layout |

## Rules

1. Adding a page? also export proper `generateMetadata` (title, description in Arabic, OG image
   path if any) and add it to `src/app/sitemap.ts` where appropriate.
2. Route names/pages count: 140 `page.tsx` files as of 2026-11 (authoritative count from the
   filesystem; docs elsewhere say 117 - stale).
3. Changing redirect maps or SEO defaults -> update `docs/ROUTING-ARCHITECTURE.md` (legacy
   mapping doc) AND this file in the same task.
