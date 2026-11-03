# Styling - Tailwind 4, RTL, Themes

## Stack (verified)

- **Tailwind CSS 4** via `@tailwindcss/postcss` (`postcss.config.mjs`); CSS-first tokens in
  `src/app/globals.css` (components.json sets `cssVariables: true`). `tailwindcss-animate`
  + `tw-animate-css` are present; `tailwind.config.ts` exists alongside the CSS config -
  check both before assuming a token/animation lives in one place.
- shadcn **new-york** on the **neutral** palette; CSS variable names come from the shadcn
  generator (do not invent `--x-*` names - reuse existing tokens).
- `cn()` = `clsx` + `tailwind-merge` (`src/lib/utils.ts`); variants with
  `class-variance-authority`.

## RTL / language

- `<html dir="rtl">` in `src/app/layout.tsx`; the whole app is Arabic-first.
- User-facing text is Arabic. UI must mirror paddings/margins/icons for RTL
  (use logical properties - `ms-*`/`me-*`, `ps-*`/`pe-*` - not `ml-*`/`mr-*` where new code is written).
- Comments in existing components are frequently Arabic - follow the file's style.

## Fonts (src/app/fonts.ts)

- Arabic: **Cairo** via `next/font` (subset config in-file).
- Latin: Geist/Geist Mono (`next/font/google`) - vars `--font-geist-sans` / `--font-geist-mono`.

## Theming

- `next-themes` via `src/components/theme-provider.tsx` (light/dark).
- Don't hardcode `#fff`/`dark:` hex values; map to semantic tokens.

## Images (next.config.ts)

- `formats: ['image/avif','image/webp']`, `qualities: [50, 75, 85]`, `minimumCacheTTL` 30 days,
  bounded `deviceSizes`.
- All remote hosts are JavaScript-allowlisted in `remotePatterns` (i.ytimg.com, img.youtube.com,
  `**.igdb.com`, images.unsplash.com, Google/GitHub avatars, Supabase storage public objects,
  res.cloudinary.com, telegram.org/t.me, iili.io, freeimage.host, img.gamesarabic.com).
  New image hosts must be allowlisted here - never disable the check.

## Rules

1. RTL is part of the definition of done (see AGENTS.md finish line).
2. Avoid large custom CSS; compose tokens + tailwind utilities.
3. Changing themes/tokens -> update this doc + `docs/FRONTEND-ARCHITECTURE.md` pointers if needed.
