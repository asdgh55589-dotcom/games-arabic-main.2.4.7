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

`use-fetch` | `use-mod-rating` | `use-notification-polling` | `use-realtime-sync` | `use-debounced` |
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

## Ratings UI

- `RateReviewBar` (`src/components/rate-review-bar.tsx`) always renders the five-star radiogroup on desktop and mobile mod detail views. It shows the real public average, the viewer rating when present, an optional inline review form after rating, and scrolls to comments for reading or editing an existing review.
- `useModRating` (`src/hooks/use-mod-rating.ts`) owns viewer-specific rating state. It starts from the mod payload average, reconciles with `GET /api/mods/[slug]/rating`, and performs optimistic POST writes with rollback on failure.
- `CommentCard` renders a neutral star badge next to the author when the comments DTO includes `rating`.
