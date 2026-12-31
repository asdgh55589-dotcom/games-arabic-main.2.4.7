import localFont from 'next/font/local'

/**
 * All fonts are self-hosted from public/fonts (Batch A build reliability):
 * dev and production builds must not depend on Google Fonts network access.
 * Sources (google/fonts repository, SIL Open Font License 1.1; license texts
 * sit next to the font files in public/fonts/*-OFL.txt):
 * - Geist / Geist Mono: variable fonts, weight axis 100-900 (latin usage,
 *   same weights the previous next/font/google setup served).
 * - IBM Plex Sans Arabic: static 400/500/600/700, full arabic+latin charset
 *   (same weights/subsets as before).
 * - Cairo: pre-existing local files, unchanged.
 */

export const cairo = localFont({
  src: [
    { path: '../../public/fonts/Cairo-Light.ttf', weight: '300', style: 'normal' },
    { path: '../../public/fonts/Cairo-Regular.ttf', weight: '400', style: 'normal' },
    { path: '../../public/fonts/Cairo-SemiBold.ttf', weight: '600', style: 'normal' },
    { path: '../../public/fonts/Cairo-Bold.ttf', weight: '700', style: 'normal' },
    { path: '../../public/fonts/Cairo-ExtraBold.ttf', weight: '800', style: 'normal' },
    { path: '../../public/fonts/Cairo-Black.ttf', weight: '900', style: 'normal' },
  ],
  display: 'swap',
  preload: true,
  variable: '--font-cairo',
})

export const geistSans = localFont({
  src: [{ path: '../../public/fonts/Geist-Variable.ttf', style: 'normal' }],
  weight: '100 900',
  display: 'swap',
  preload: true,
  variable: '--font-geist-sans',
})

export const geistMono = localFont({
  src: [{ path: '../../public/fonts/GeistMono-Variable.ttf', style: 'normal' }],
  weight: '100 900',
  display: 'swap',
  preload: true,
  variable: '--font-geist-mono',
})

/**
 * خط واجهة/عرض للأرقام والتسميات الصغيرة (خلايا الإحصاءات في صفحة الفرق).
 * خط عربي هندسي واضح في الأحجام الصغيرة، والأرقام فيه بعرض ثابت.
 * preload is off: it is used on a single view (translation-teams), so the
 * four weights should not be preloaded on every page.
 */
export const plexArabic = localFont({
  src: [
    { path: '../../public/fonts/IBMPlexSansArabic-Regular.ttf', weight: '400', style: 'normal' },
    { path: '../../public/fonts/IBMPlexSansArabic-Medium.ttf', weight: '500', style: 'normal' },
    { path: '../../public/fonts/IBMPlexSansArabic-SemiBold.ttf', weight: '600', style: 'normal' },
    { path: '../../public/fonts/IBMPlexSansArabic-Bold.ttf', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  preload: false,
  variable: '--font-plex-arabic',
})
