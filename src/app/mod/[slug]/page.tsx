import type { Metadata } from 'next'
import { cache } from 'react'
import { breadcrumbJsonLd, modJsonLd, serializeJsonLd } from '@/lib/seo/structured-data'
import { ModDetailPage } from '@/views/mod-detail'

export const revalidate = 300 // ISR: 5m — بيانات التعريب نادراً ما تتغير

// Single fetch shared by generateMetadata + page component (React cache
// dedupes within the request — one self-fetch per render, not two).
//
// C1 — الطلب الداخلي من الخادم إلى واجهته الخاصة: نُعلّمه بترويسة
// `x-ga-internal: 1` حتى لا يُحتسب كمشاهدة (انظر lib/counters.ts).
const getModData = cache(async (slug: string) => {
  try {
    const res = await fetch(
      `${process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'}/api/mods/${slug}`,
      {
        next: { revalidate: 300 },
        headers: { 'x-ga-internal': '1' },
      },
    )
    if (!res.ok) return null
    const { data } = await res.json()
    return data ?? null
  } catch {
    return null
  }
})

// Build-time pre-rendering of mod pages is disabled: the mod detail route now
// runs heavier queries (children, siteLinks, per-link download counts) and
// pre-rendering 100 pages during `next build` exhausted the database connection
// pool. Pages are generated on first request and cached via ISR (revalidate).
export async function generateStaticParams() {
  return []
}

interface ModPageProps {
  params: Promise<{ slug: string }>
}

export async function generateMetadata({ params }: ModPageProps): Promise<Metadata> {
  const { slug } = await params

  try {
    const mod = await getModData(slug)
    if (!mod) return { title: 'تعريب غير موجود | Games Arabic' }

    const ratingText = mod.rating ? `تقييم ${mod.rating}/5` : ''
    const downloadsText = mod.downloads
      ? `${Number(mod.downloads).toLocaleString('ar-EG-u-nu-latn')} تحميل`
      : ''
    const rawDesc = mod.description || mod.summary || 'تعريب احترافي لألعابك المفضلة بالعربية'
    const description = `${rawDesc.substring(0, 155)} ${ratingText} ${downloadsText}`.trim()
    const title = `${mod.name} - تعريب ${mod.game?.name || ''} | Games Arabic`
    const imageUrl =
      mod.thumbnailUrl ||
      mod.imageUrl ||
      `${process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'}/og-default.jpg`

    return {
      title,
      description,
      keywords: [mod.name, mod.game?.name, 'تعريب', 'ترجمة', 'العربية', 'تعريب ألعاب'].filter(
        Boolean,
      ) as string[],
      authors: [{ name: mod.author?.username || 'Games Arabic' }],
      alternates: { canonical: `https://games-arabic.com/mod/${mod.slug}` },
      openGraph: {
        title,
        description,
        url: `https://games-arabic.com/mod/${mod.slug}`,
        siteName: 'Games Arabic',
        images: [{ url: imageUrl, width: 1200, height: 630, alt: mod.name }],
        locale: 'ar_AR',
        type: 'article',
      },
      twitter: {
        card: 'summary_large_image',
        title,
        description,
        images: [imageUrl],
        site: '@GamesArabic',
      },
    }
  } catch {
    return { title: 'تعديل — Games Arabic' }
  }
}

export default async function ModRoutePage({ params }: ModPageProps) {
  let mod: any = null
  try {
    const { slug } = await params
    mod = await getModData(slug)
  } catch {
    // best-effort mod page operation — بيانات ناقصة لا تُسقط الصفحة
  }
  return (
    <>
      {mod && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(modJsonLd(mod)) }}
        />
      )}
      {mod && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: serializeJsonLd(
              breadcrumbJsonLd([
                { name: 'الرئيسية', url: 'https://games-arabic.com' },
                ...(mod.game?.slug
                  ? [
                      {
                        name: mod.game.name,
                        url: `https://games-arabic.com/games/${mod.game.slug}`,
                      },
                    ]
                  : []),
                { name: mod.name, url: `https://games-arabic.com/mod/${mod.slug}` },
              ]),
            ),
          }}
        />
      )}
      <ModDetailPage />
    </>
  )
}
