# Frontend

Arabic-first (RTL) React/Next.js UI. Everything user-facing renders in Arabic; layout flows
right-to-left (`dir="rtl"`, `src/app/layout.tsx`).

## Shape

- `src/app/page.tsx` + `src/app/**/page.tsx` - 140 page files (App Router). Pages stay thin:
  they import a **view** from `src/views/` (37 view files) and export `generateMetadata`.
  Dedicated mobile views exist (`home-mobile`, `mod-detail-mobile`, `series-detail-mobile`,
  `team-detail-mobile`, `profile-mobile`, `teams-mobile`).
- Overhauled page groupings: `/admin/**` (dashboard), `/creator/**` (creator studio),
  `/preview/**` (isolated design previews, e.g. `preview/swiss-home`), plus public catalog,
  onboarding, auth and settings pages.
- Shared layout: `AppShell` (`src/components/layout/app-shell.tsx`) - navbar + footer around all pages.

## Providers mounted in src/app/layout.tsx (verified imports)

`ThemeProvider` (next-themes) | `AuthProvider` (`src/contexts/auth-context.tsx`) |
`SettingsProvider` | `PostHogProvider` (consent-gated) | `Toaster` | `ConsentBanner` |
`ClarityScript` | `SeoUpdater` | `WebVitalsReporter` | `PasswordSetupBanner` |
`organizationJsonLd` structured data | fonts: Cairo (Arabic) + Geist latin (`src/app/fonts.ts`).

## Where to read next

- [data-fetching.md](./data-fetching.md) - `useFetch`, contexts, SSE, polling (NO zustand/react-query)
- [components.md](./components.md) - shadcn/ui + hooks catalog + editor components
- [routing-seo.md](./routing-seo.md) - routes, `?view=` redirects, sitemap/robots, JSON-LD
- [styling.md](./styling.md) - Tailwind 4, RTL, fonts, theming, next/image config

## Rules

1. RTL correctness first - check layouts for mirrored paddings/margins/icons.
2. Server Components by default; add `'use client'` only where needed (hooks/state).
3. Keep pages thin (metadata + view import); keep logic in views/lib modules.
4. The old flat list docs (`docs/FRONTEND-ARCHITECTURE.md`, `docs/ROUTING-ARCHITECTURE.md`)
   describe the system - cross-check them against code when using details from them.
