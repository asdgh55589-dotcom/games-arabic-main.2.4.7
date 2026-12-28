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

- `next-themes` via `src/components/theme-provider.tsx`, mounted in `src/app/layout.tsx` with
  `defaultTheme="system"`, class attribute, no forced theme.
- **The site is dark-only in practice:** `:root` in `globals.css` IS the dark palette
  ("Gentelella v4 Dark Theme" — dark surfaces, light text); there is no light `:root` set.
  `.dark` scopes exist only for dedicated surfaces (creator-studio-official, official-login).
  Consequence: `dark:*` utility pairs on shared surfaces misfire when the OS is light while the
  site stays dark — write a single dark-safe value instead (e.g. `text-amber-400`, not
  `text-amber-700 dark:text-amber-400`).
- Don't hardcode `#fff`/`dark:` hex values; map to semantic tokens.
- White (`text-white`, `border-white/10`, dividers `bg-white/25`) is allowed **only over images**
  (hero/backdrop context is always dark by design) — not on token surfaces.

## Mod detail page (Swiss refresh, src/views/mod-detail.tsx + mod-detail-mobile.tsx)

Both views of `/mod/[slug]` share a visual language (branch `design/swiss-mod-page`):

- **Hero tokens** (`src/app/globals.css`, colors exposed via `@theme`): `--hero-scrim`
  (blue veil over banner image), `--hero-scrim-strong` / `--hero-scrim-soft` (bottom-top reading
  gradient stops), `--hero-chip` / `--hero-chip-hover` (breadcrumb chip surface over the image).
  Use `bg-hero-scrim`, `bg-hero-chip`, `var(--hero-scrim-soft)`… — never raw `#0B2A4A`/`rgba`.
- **Single accent:** blue-violet `primary` (Batch 1.3, `--ga-navy/charcoal/blue/violet/cyan/glass` tokens in `:root`) is the only accent; everything else neutral
  (`primary-foreground`, `secondary`, `muted-foreground`, `border`, `emerald-400` for success,
  `amber-400` for warnings). Rainbow platform-title icons (21 entries in `TITLE_ICONS` /
  `MOBILE_TITLE_ICONS`) render `text-muted-foreground`.
- **Shapes:** `rounded-md` + 1px `border` borders. No `rounded-none`/`rounded-lg/xl` on surfaced
  cards/buttons/chips, no brutalist offset `shadow-[…]` or 2-3px borders. `rounded-full` survives
  only on dots/spinner semantics.
- **Typography:** Cairo weights 400 (`font-normal`)/600 (`font-semibold`)/700 (`font-bold`) only;
  no `font-black`/`font-medium`. `.text-xs` implicitly carries weight 600 (globals.css layer
  override), so 600 also applies where `text-xs` is left untouched. Body text minimum 12px
  (`text-xs`); the old `text-[8..11px]` labels are `text-xs` now.
- **Data displays:** statbox/DataItem units are `bg-secondary` chips with muted normal-weight
  labels, an `h-3.5 w-px bg-border` divider, then `font-semibold tabular-nums` values; labels sit
  after a neutral icon chip (`bg-secondary text-muted-foreground`).
- **Reactions:** like is `ThumbsUp` only (no dislike button rendered), count beside, Arabic
  `aria-label` + tooltip title, `aria-pressed`; active like = `bg-primary`.
  fire/sparkle/thumbsdown remain in state/API but are not rendered.
- **Mod badges** (`src/components/mod-badges.tsx`): `BadgePill` = `rounded-md text-xs
  font-semibold shadow-sm`; featured = primary, the rest neutral `bg-secondary`. Consumed
  site-wide (mod-card, home-sidebar), so this restyle is global, not mod-page-only.
- **Rate & review bar** (`src/components/rate-review-bar.tsx`, rebuilt fresh on
  `feature/mod-ratings-v2`): Arabic labels (`التقييم والمراجعات`, `اقرأ المراجعات`, Arabic
  star-count labels), neutral chip for the rating value (`bg-secondary`, no `★`), stars
  `fill-primary text-primary` (single teal accent, no amber/drop-shadow/transform hover),
  1px `border` + `rounded-md`, dividers `h-3 w-px bg-border`. Filled stars reflect real
  data only (viewer rating or real average; `لا تقييم بعد` at zero) and the recommend pill
  is hidden — there is no real recommend data. Authors cannot rate their own mod and
  rating is published-only; the optional review editor caps at 2000 chars with a counter.
  Review comments show a neutral star badge (`comment.rating`) in `comment-card.tsx`,
  whose surface is the same Swiss `rounded-md` 1px-border card with a primary thumbs-up.

## Design V2 tokens + Swiss header (Batch 1.3 identity, Batch 1.4 header)

- **Identity tokens** (`:root` in globals.css, exposed via `@theme` as `ga-*`):
  `--ga-navy oklch(0.16 0.03 262)`, `--ga-charcoal oklch(0.20 0.015 260)`,
  `--ga-blue oklch(0.62 0.16 258)`, `--ga-violet oklch(0.74 0.13 288)`,
  `--ga-cyan oklch(0.72 0.11 215)`. One accent family only; platform hues are
  local accents (dots / 10-14% tint chips in menus), never saturated header surfaces.
- **Primary:** `--primary oklch(0.54 0.19 280)`; solid fills use
  `--primary-dark oklch(0.50 0.19 280)` (`bg-primary-dark`) for contrast with
  `--primary-foreground`. `--muted-foreground oklch(0.74 0.01 260)`.
- **Glass header bar** (`.ga-header-bar`): `--ga-glass oklch(0.18 0.025 262 / 0.62)`,
  `backdrop-filter: blur(16px) saturate(1.4)`, 1px `white/10` border, radius 14px,
  shadow `0 8px 24px rgb(0 0 0 / 0.28)` + inset top highlight. No opaque gradient
  layer behind the bar. Fallbacks: `@supports not (backdrop-filter)` alpha 0.92;
  `prefers-reduced-transparency` alpha 0.94 with no blur.
- **Header geometry:** bar is ~94-96% of viewport width at every breakpoint
  (wrapper `padding-inline: clamp(10px, 2.5vw, 36px)`, no max-width cap), fixed
  48px height, controls 36px tall with 10px radius. Icon-only account actions
  (login/register, bell, avatar, mobile menu) are 36px visual with a 44px
  coarse-pointer hit area (`.ga-icon-hit`); full text labels remain in the
  mobile sheet (44px rows). `scroll-padding-top: 4.25rem` matches the footprint.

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
