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
- **Single accent:** azure `primary` (Batch 2.0 palette below) is the only accent; everything else neutral
  (`primary-foreground`, `secondary`, `muted-foreground`, `border`; semantic colors only where they carry meaning). Rainbow platform-title icons (21 entries in `TITLE_ICONS` /
  `MOBILE_TITLE_ICONS`) render `text-muted-foreground`.
- **Shapes:** `rounded-md` + 1px `border` borders. No `rounded-none`/`rounded-lg/xl` on surfaced
  cards/buttons/chips, no brutalist offset `shadow-[…]` or 2-3px borders. `rounded-full` survives
  only on dots/spinner semantics.
- **Typography:** Cairo weights 400 (`font-normal`)/600 (`font-semibold`)/700 (`font-bold`) only;
  no `font-black`/`font-medium`. Body text minimum 12px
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

## Homepage exception (Batch 1.5 correction)

The homepage (`home.tsx`/`home-mobile.tsx`, hero slider, news ticker,
news featured, mod badges/stat row) was restored to its pre-Batch-2.0
state (`9fa47307`) at the owner's direction; its original layout, counts
and card treatment are intentional and must not be Swiss-ified without a
new approval. The header + localization library carry the platform
identity system instead: each platform/generation button's background is
real famous-game key art (table below) under a platform-tinted gradient
overlay (PS1 slate, PS2 indigo/black, PS3 cyan/black, PS4 deep blue, PS5
light blue, Xbox green, Switch red, PC cyan, Android green) plus a dark
reading scrim — never colour/gradient alone — with an icon tile, the
artwork game's name as the secondary line, larger 96/88px rows
(100/92px mobile) in a 1120px panel (18.5rem/17.5rem/flex columns), no glow.

Platform artwork (`public/platform-artwork/*.jpg`, 960px, visually
verified 2026-12-29; runtime `GET /api/mods?platform=<key>&sort=downloads`
on production that day returned rows only for PC — the other eight
platforms were empty — and the design/v2 preview sits behind Vercel
Authentication, so top-download artwork cannot cover the menu; bundled
verified key art is the background instead, family rows reuse their lead
generation's art, PlayStation follows the selected generation):

| Button | Game artwork | Source page |
|---|---|---|
| PC | The Witcher 3: Wild Hunt | https://2newgames.com.br/the-witcher-3-wild-hunt-entra-no-catalogo-do-playstation-plus-extra/ |
| PS5 | God of War Ragnarök | https://nl.gamewallpapers.com/viewwallpaper.php?wallpaper=wallpaper_god_of_war_ragnarok_01 |
| PS4 | Horizon Zero Dawn | https://oyungezer.com.tr/inceleme/horizon-zero-dawn-pc-inceleme |
| PS3 | The Last of Us | https://www.goodfon.com/games/wallpaper-download-1920x1200-the-last-of-us-odni-iz-nas-2615.html |
| PS2 | GTA: San Andreas | https://zastavki.gas-kvas.com/1491-gta-sanandres.html |
| PS1 | Final Fantasy VII (original banner) | https://thecodex.wiki/Final_Fantasy_VII |
| Xbox 360 | Halo 3 | https://gamesconsole.pages.dev/halo-3-how-to-run/ |
| Nintendo Switch | Zelda: Breath of the Wild | https://wallpapercave.com/w/wp3674928 |
| Android | Genshin Impact | https://www.videogameschronicle.com/games/genshin-impact/ |

## Design V2 Swiss system (Batch 1.3/1.4 header, Batch 2.0 full refinement)

One neutral field + **one azure accent**. No purple, no generic green,
no decorative gradients/glows/offset shadows anywhere on public surfaces.
Legacy token names (`--ga-violet`, `--ga-cyan`, `--gradient-*`, `--glow-*`,
`.text-gradient`, `.bg-gradient-*`, `.section-glow`, `.rank-glow`) still
resolve — flat/neutral — so untouched pages inherit the system; do not
reintroduce hues through them.

### Palette (HEX, `:root` in globals.css)

| Token | HEX | Use |
|---|---|---|
| `--background` | `#0B0E13` | page field (also `themeColor`) |
| `--background-secondary` | `#10141B` | ticker/footer bands |
| `--card` / `--card-secondary` / `--card-hover` | `#141922` / `#11161F` / `#1A212E` | surfaces |
| `--popover` | `#161C26` | menus, search overlay |
| `--secondary` / `--accent` / `--input` | `#1C232F` | chips, hover fills, fields |
| `--muted` | `#171D28` | skeleton wells |
| `--foreground` | `#EDF1F7` | primary text (17.0:1 on background) |
| `--muted-foreground` | `#A6B0BF` | secondary text (8.8:1 on background) |
| `--border` | `rgb(237 241 247 / 0.09)` | hairlines only |
| `--primary` (accent) | `#2F6FDE` | accent fills w/ white text (4.7:1), active states, progress |
| `--primary-dark` | `#2563D8` | solid button fill (5.5:1 w/ white); hover steps to `--primary` |
| `--ga-accent-text` / `--ga-blue` | `#6EA8FF` | small accent text/links on dark (8.0:1) — `text-ga-accent-text` |
| `--destructive` | `#E5484D` | errors only |
| `--status-new` | `#3FB68B` | "new" semantics only |
| `--gold` | `#C9A227` | featured semantics only |

Platform hues (`PLATFORM_COLORS`) are **local identifiers only**: a 6px dot
(`.ga-platform-dot`) inside a translucent neutral chip (`.ga-platform-chip`,
`rgb(11 14 19 / 0.62)` + blur) over imagery, or a dot beside a section
eyebrow. Never a saturated platform surface, button, or text color.

### Grid, spacing, radius

- `.ga-container`: max-width 1440px, padding-inline 16/24/32px
  (base/sm/lg), in `@layer components` so ps/pe utilities can override
  it (hero arrow clearance). Home, hero, footer and error bands share it.
- 4px spacing scale only (4/8/12/16/24/32/48/64); section rhythm
  `space-y-12`, card grid `gap-4`, header-to-grid `mb-4 pb-3` hairline.
- Radius: 6px controls/chips (`rounded-md`), 8px cards (`rounded-lg`),
  12px floating panels (`rounded-xl`), 14px header bar. Pills only for
  dots/spinners. Borders are 1px hairlines; shadows only on genuinely
  floating surfaces (header, menus, search overlay).
- Card imagery is `aspect-video` (16:9) everywhere; series/team tiles
  `aspect-[16/7]` desktop, `aspect-[4/3]` mobile. Grids complete their
  rows (home platform grid 2/3/4/5 cols, 8 items; series/teams 4 cols,
  8 items) — no ragged last row by design.

### Typography (Cairo, Arabic-first)

- Weights 400/600/700/800 only. No italics, **no letter-spacing on
  Arabic** (breaks joining — the old `tracking-wider`/`uppercase` Arabic
  headings and `font-black` are removed), Latin wordmarks keep tight
  tracking inside `dir="ltr"`.
- Scale: 12 meta (`text-xs`/`text-meta`, minimum rendered size) /
  14 controls (`text-sm`/`text-control`) / 16 body / 20 mobile section /
  24 section (`text-section`) / 32+ display. Body line-height 1.6,
  headings 1.25-1.45. Numbers use `tabular-nums`.
- Section header pattern: eyebrow (`.ga-eyebrow`, 12px muted, optional
  platform dot) → 24px bold title → hairline → ghost "عرض الكل" button
  (44px). Hierarchy must survive in grayscale.

### Buttons & states

- `Button` default/primary = `--primary-dark` fill, hover `--primary`;
  outline = hairline + transparent; ghost = hover fill only. Semibold,
  `rounded-md`, focus ring 2px `--ring`. Touch targets ≥44px
  (`.ga-icon-hit` extends 36px icon buttons on coarse pointers).
- Loading: bounded skeletons that match the final grid (never
  full-height/indefinite; `animate-pulse` disabled under
  `prefers-reduced-motion`). Error: `ErrorBanner` (start-aligned,
  icon + message + 44px retry) or an inline `role="alert"` band.
  Empty: dashed hairline block with one plain sentence — never a blank
  section or a centered placeholder illustration.
- Motion 150-200ms ease-out, transform/opacity only; hero auto-advance
  and the news ticker pause under `prefers-reduced-motion`.

### Primer design-token standards (top bar, owner-approved 2026-12-29)

The top bar follows GitHub Primer design taste by **token values**, not by
installing Primer packages: `@primer/react` (second component system beside
Radix/shadcn, weak RTL), `@primer/primitives` (parallel token namespace to
map anyway) and `@primer/octicons-react` (second icon set beside lucide)
were evaluated and rejected; `cmdk` was evaluated and not installed because
the existing Meilisearch-backed overlay already implements grouped results,
flat keyboard navigation and stale-state handling (replacing it would risk
Arabic ranking/presentation for ~16 KiB gzip). The genuinely required
library pieces were already installed and are now actually used in the bar:
Radix Tooltip (hover + focus), Radix DropdownMenu (overflow + user menu),
lucide 16px icons. Bundle delta: **0 new dependencies**.

Primer token mapping (defined in `globals.css`, consume these, do not
hardcode ad-hoc heights/radii/gaps in the bar):

| Primer concept | Token | Value |
|---|---|---|
| control height (owner geometry) | `--ga-control-height` | 36px (`h-9`), bar 48px (`h-12`) |
| borderRadius-medium | `--ga-control-radius` | 6px (`rounded-md`) |
| base-size-8 gap | `--ga-control-gap` | 8px (`gap-2`) |
| borderWidth-thin | `--ga-border-width` | 1px hairlines/dividers |
| overlay offset | `--ga-overlay-offset` | 4px (menus, tooltips, library panel) |
| focus outline | `.ga-focus-inset` | 2px outline, -2px inset offset, no halo ring |
| icon optical size | `--ga-icon-size` | 16px (`h-4 w-4`) |
| CounterLabel | `.ga-counter` | 18px pill, tabular numerals (bell unread) |
| KeybindingHint | search `kbd` | mono `Ctrl K`, `dir="ltr"`; `/` and Ctrl/Cmd+K both open |
| UnderlineNav | primary nav active | filled surface + 2px accent underline + `aria-current` (الأخبار never compressed: `shrink-0`, search shrinks first) |
| ActionBar overflow | `المزيد` menu | docs/teams/request collapse below xl |

Bar geometry is owner-set: 97.5% width, 48px tall, every control 36px,
genuine glass translucency with the hero banner under it on `/`
(AppShell `-mt-[56px]`). Icon buttons are ghost (no border/box, hover
fill only); the only filled button in the bar is تسجيل الدخول. Platform
library buttons carry famous-game artwork (owner correction
2026-12-29, superseding the gradient-only treatment): larger whole-button
surfaces (96px families / 88px generations desktop, 100/92px mobile,
1120px panel) whose background is the platform's iconic game key art
(table above) under a platform-tinted gradient overlay and a dark reading
scrim — art brighter when selected — icon tile, platform name and the
artwork game's name as the secondary line, hairline border, and NO
glow/shadow halo on any platform row. Notification panel
is an anchored overlay: logical `end-0`, 4px offset, 12px radius, 1px
border, viewport-clamped width. Owner correction (2026-12-29): the search
field sits at the account end of the bar, directly beside the
create-account icon (empty stretch after the primary nav, not centered);
الأخبار keeps its full label with a clear filled+underlined active state.
The library panel keeps platform > generation > localizations columns and
adds a series section below them (mobile: below the families at L1):
whole-card links in the existing `/series` card treatment — icon tile,
series name, real `modCount`/`totalDownloads` from `GET /api/series`
(«X تعريب · Y تحميل»), banner/logo behind at 35% opacity under a reading
scrim — plus عرض كل السلاسل to `/series`.

### Glass header (unchanged geometry, Batch 1.4)

- `.ga-header-bar`: `--ga-glass rgb(16 20 27 / 0.85)` (raised from 0.62:
  muted text measured 2.36:1 over a white backdrop; at 0.85 muted is
  5.4:1 and foreground 10.5:1 over white, ~15% backdrop still visible),
  `backdrop-filter: blur(16px) saturate(1.4)`, 1px `white/10` border,
  radius 14px, one soft shadow. No opaque layer behind it. Nav/search/
  bell text uses foreground steps, not muted. Fallbacks:
  `@supports not (backdrop-filter)` alpha 0.92;
  `prefers-reduced-transparency` alpha 0.94, no blur.
- Bar 97.5% of viewport width (max 1920px), 48px tall, controls
  36px, glass alpha 0.55 with `brightness(0.82)` backdrop so the
  homepage hero banner pulled up under it (AppShell `-mt-[56px]` on
  `/` only) stays visibly perceptible through the bar. Icon-only
  login/register/bell/avatar/menu with Arabic `aria-label` + `title`;
  full text labels remain in the mobile sheet (44px rows). Search keeps
  its overlay interaction (Meilisearch-backed `SearchBox`, `/` shortcut,
  focus trap) — restyled to `rounded-xl` popover, no glow.

### Code examples

```tsx
// Section header (home pattern)
<div className="mb-4 flex items-end justify-between gap-4 border-b border-border pb-3">
  <div>
    <p className="ga-eyebrow flex items-center gap-2">
      <span className="ga-platform-dot" style={{ background: section.color }} aria-hidden="true" />
      أحدث التعريبات
    </p>
    <h2 className="mt-1 text-section font-bold">{section.name}</h2>
  </div>
  <Button asChild variant="ghost" size="sm" className="min-h-[44px] border border-border">
    <Link href={`/platform/${section.key}`}>عرض الكل</Link>
  </Button>
</div>

// Platform identifier over imagery (never a saturated fill)
<span className="ga-platform-chip" dir="ltr">
  <span className="ga-platform-dot" style={{ background: platformColor }} aria-hidden="true" />
  {platform}
</span>

// Error / empty (bounded, start-aligned, retryable)
<ErrorBanner message="تعذر تحميل المحتوى" onRetry={refetch} />
<p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
  لا توجد تعريبات في هذا القسم بعد
</p>
```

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
