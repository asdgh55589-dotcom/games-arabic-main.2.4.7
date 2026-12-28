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

`src/lib/sections.ts` is the shared fallback platform-section model for the navbar and home views. Full section names stay in headings; `shortLabel` is the compact label inside the navbar library mega-menu (Batch 1.1: floating header, primary nav only, platforms grouped PC/PlayStation/Xbox/Nintendo/Android). API-provided sections still replace the fallback on the home page.
