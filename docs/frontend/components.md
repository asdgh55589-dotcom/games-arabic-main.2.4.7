# Components & Hooks

## Foundation (verified from components.json + src/components/)

- shadcn/ui, **new-york** style, **neutral** base color, CSS variables enabled, **lucide** icons.
- Generated components live in `src/components/ui/` (Radix-backed primitives: dialog, select,
  dropdown-menu, toast, tabs, sheet/vaul, accordion, ...).
- Helper utilities: `cn()` (`clsx` + `tailwind-merge`) from `src/lib/utils.ts` (exports kept
  for className merging); variants via `class-variance-authority`.

## Organization (src/components/)

| Folder | Area |
|---|---|
| `admin/` | Admin dashboard widgets/tables |
| `creator/` (+ `creator/mod-form/`) | Creator studio, upload form (Uppy + drag-drop) |
| `auth/`, `official-login/` | Login/OAuth UI |
| `comments/` | Comment section (sanitized rendering via `sanitize-html`) |
| `teams/`, `profile/`, `settings/`, `docs/`, `shared/`, `official-ui/`, `preview/` | Feature surfaces |
| top-level cards | `mod-card`, `game-card`, `hero-slider`, `news-*`, `notification-*`, `tier-*`, badges |

Patterns seen in code: per-card error boundaries (`error-boundary.tsx`, `broken-card.tsx`),
memoized cards, lazy SearchBox, deferred analytics scripts (`posthog-provider` built client-side
after consent).

## Hooks catalog (src/hooks/ - verified filenames)

`use-fetch` | `use-notification-polling` | `use-realtime-sync` | `use-debounced` |
`use-document-title` | `use-drag-reorder` (dnd-kit) | `use-mobile` | `use-reduced-motion` |
`use-social` | `use-tab-persistence` | `use-team-detail` | `use-team-permissions` |
`use-toast` | `use-unsaved-changes`.

Re-exported Radix toast + sonner; `@dnd-kit/*` for drag-reorder lists; `@tanstack/react-table`
for admin tables; `recharts` for charts; `motion` (Framer) for animation; `react-easy-crop`
(crop modal); `@uppy/*` for uploads; `vaul` for bottom sheets.

## Conventions

1. New UI -> shadcn primitives first (`bunx shadcn@latest add <x>` style), custom only if absent.
2. `'use client'` on interactive components; keep them leaf-level where possible.
3. Arabic strings inline (no i18n layer); keep placeholders/labels consistent with siblings.
4. Icons via `lucide-react` (+ `react-icons` where already used).
5. Forms: `react-hook-form` + zod schemas from `src/lib/schemas*` - don't invent parallel validators.

## Mod ratings UI

`src/components/rate-review-bar.tsx` is the Swiss rating/review bar on the mod page
(desktop + mobile views pass `authorId`/`workflowStatus`); `comment-card.tsx` renders
the optional review star badge from `ModCommentType.rating`. No rating hook module —
state lives in the bar (`useFetch` + `apiFetch`).

## Design V2 platform sections

`src/lib/sections.ts` is the shared fallback platform-section model for the navbar and home views. Full section names stay in headings; `shortLabel` is the compact label inside the navbar library menu. Batch 1.2 header (`src/components/navbar.tsx` + `navbar-library-menu.tsx`): RTL DOM order (primary nav at the right, then search, account actions, logo at the left end), floating translucent bar. Batch 1.3: thinner elongated bar with central search breathing space, blue-violet `primary` on navy/charcoal `--ga-*` tokens (no dominant green; platform colours are translucent accents via `color-mix`), separate تسجيل الدخول / إنشاء حساب actions (both existing `/login`), and smart search as a centered overlay (existing `GET /api/search`, 200ms debounce + abort, flat keyboard navigation, loading/empty/error states; `SearchBox variant="overlay"`). The library menu is hierarchical — L1 families (PC/PlayStation/Xbox/Nintendo/Android), L2 existing section keys only (PS5–PS1, X360, NS, ANDROID), L3 top localizations from the existing `GET /api/mods?platform=<key>` linking to `/mod/[slug]`, view-all to `/platform/[key]`; mobile drills down with back buttons (focus follows each drill level). The desktop panel is portalled to `<body>` with a solid opaque `bg-popover` surface and no backdrop-filter — nested inside the header bar's backdrop-filter it ghosted over page content; search dropdowns are likewise solid/no-blur. Touch/pen taps decide from the panel state recorded at `pointerdown` (compatibility `mouseenter` hover is suppressed for that tap), mouse hover-open + click keeps it open, keyboard activation toggles, and document-level Escape closes and refocuses the trigger. API-provided sections still replace the fallback on the home page. Primer top-bar pass (2026-12-29): 32px control-medium controls, 8px gaps, 6px radius, 1px dividers, 2px inset focus (`.ga-focus-inset`), Radix tooltips on icon buttons/bell, CounterLabel unread pill, `Ctrl K`/`/` search shortcut, ActionBar-style overflow menu (`المزيد`) below xl, anchored overlays at 4px offset; no new dependencies (see styling.md token table). Owner correction (2026-12-29): search moved beside the create-account icon (account end of the bar, empty stretch after primary nav), الأخبار uncompressed with filled+underlined active state; library panel/sheet gained series entries below the platform>generation>localizations hierarchy — whole-card links to `/series/[slug]` with icon, name and real counts from the existing `GET /api/series`, banner behind at low opacity, عرض كل السلاسل to `/series` (replacing the old single السلاسل footer link).
