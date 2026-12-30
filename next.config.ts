import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import bundleAnalyzer from "@next/bundle-analyzer";

const securityHeaders = [
  { key: 'X-DNS-Prefetch-Control', value: 'on' },
  // X-Frame-Options removed — managed solely in src/proxy.ts (DENY) to avoid conflict
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  // NOTE: Content-Security-Policy is set ONLY in src/proxy.ts addSecurityHeaders
  // (single source — the two definitions had drifted). Static-asset responses
  // served without the proxy don't need a document CSP.
]

const nextConfig: NextConfig = {
  // Netlify's Next runtime builds its own output; standalone only on other hosts.
  output: process.env.NETLIFY === 'true' ? undefined : 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  reactCompiler: true,
  // Section 4 item 30: explicit (Next defaults true) — self-documents the
  // compression guarantee so a future default change can't silently disable it.
  compress: true,
  // على Netlify: الوسيط (edge middleware) يقرأ المتغيرات وقت التشغيل، وهي غير متاحة
  // هناك، فنُضمّن قيم المعاينة وقت البناء. على Vercel لا يتغير شيء.
  env:
    process.env.NETLIFY === 'true'
      ? {
          JWT_SECRET: process.env.JWT_SECRET ?? '',
          DATABASE_URL: process.env.DATABASE_URL ?? '',
          DIRECT_URL: process.env.DIRECT_URL ?? '',
        }
      : undefined,
  compiler: {
    removeConsole: process.env.NODE_ENV === 'production',
  },

  // Server-only heavy deps stay external (never bundled into route chunks).
  // Constraint: none of these may ALSO be in optimizePackageImports.
  serverExternalPackages: [
    "@prisma/client",
    "bcryptjs",
    "exceljs",
    "cloudinary",
    "handlebars",
    "@sentry/nextjs",
    "@aws-sdk/client-s3",
    "sharp",
  ],
  experimental: {
    // NOTE: packages listed in serverExternalPackages MUST NOT appear here —
    // Turbopack treats optimizePackageImports as transpilePackages and panics
    // on the overlap (build FATAL). Server-only deps (cloudinary, handlebars)
    // live in serverExternalPackages only; client-only @uppy/* live here only.
    // @sentry/nextjs is managed by withSentryConfig — keep it out of both
    // optimization lists to avoid the same conflict.
    optimizePackageImports: [
      'lucide-react',
      '@radix-ui/react-icons',
      '@radix-ui/react-dialog',
      '@radix-ui/react-select',
      'recharts',
      'date-fns',
      'react-icons',
      'motion',
      '@tanstack/react-table',
      '@dnd-kit/core',
      '@dnd-kit/sortable',
      '@dnd-kit/utilities',
      '@uppy/core',
      '@uppy/dashboard',
      '@uppy/xhr-upload',
    ],
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    qualities: [85, 75, 50],
    deviceSizes: [640, 750, 828, 1080, 1200],
    minimumCacheTTL: 60 * 60 * 24 * 30,
    remotePatterns: [
      { protocol: 'https', hostname: 'i.ytimg.com' },
      { protocol: 'https', hostname: 'img.youtube.com' },
      { protocol: 'https', hostname: '**.igdb.com' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
      { protocol: 'https', hostname: 'avatars.githubusercontent.com' },
      { protocol: 'https', hostname: '**.supabase.co', pathname: '/storage/v1/object/public/**' },
      { protocol: 'https', hostname: '**.supabase.in', pathname: '/storage/v1/object/public/**' },
      { protocol: 'https', hostname: 'res.cloudinary.com', pathname: '/**' },
      { protocol: 'https', hostname: 'telegram.org', pathname: '/**' },
      { protocol: 'https', hostname: 't.me', pathname: '/**' },
      { protocol: 'https', hostname: 'iili.io', pathname: '/**' },
      { protocol: 'https', hostname: 'freeimage.host', pathname: '/**' },
      { protocol: 'https', hostname: 'img.gamesarabic.com', pathname: '/**' },
    ],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
      {
        source: '/_next/static/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
    ]
  },
  async redirects() {
    return [
      // Static pages
      { source: '/:path*', destination: '/support',   permanent: true, has: [{ type: 'query', key: 'view', value: 'support' }] },
      { source: '/:path*', destination: '/problems',  permanent: true, has: [{ type: 'query', key: 'view', value: 'problems' }] },
      { source: '/:path*', destination: '/about',     permanent: true, has: [{ type: 'query', key: 'view', value: 'about' }] },
      { source: '/:path*', destination: '/terms',     permanent: true, has: [{ type: 'query', key: 'view', value: 'terms' }] },
      { source: '/:path*', destination: '/privacy',   permanent: true, has: [{ type: 'query', key: 'view', value: 'privacy' }] },
      { source: '/:path*', destination: '/explore',   permanent: true, has: [{ type: 'query', key: 'view', value: 'explore' }] },
      { source: '/:path*', destination: '/community', permanent: true, has: [{ type: 'query', key: 'view', value: 'community' }] },
      // Removed landing page (was duplicate of settings entry section):
      // old /become-creator links go straight to the application form.
      { source: '/become-creator', destination: '/become-creator/apply', permanent: true },

      // Media consolidation (301)
      { source: '/admin/social', destination: '/admin/media', permanent: true },
      { source: '/admin/social/channels', destination: '/admin/media/channels', permanent: true },
      { source: '/admin/social/telegram', destination: '/admin/media', permanent: true },
      { source: '/admin/social/telegram/posts', destination: '/admin/media/publish', permanent: true },
      { source: '/admin/social/telegram/posts/new', destination: '/admin/media/publish?new=1', permanent: true },
      { source: '/admin/social/telegram/posts/:id', destination: '/admin/media/publish/:id', permanent: true },
      { source: '/admin/social/telegram/templates', destination: '/admin/media/assets', permanent: true },
      { source: '/admin/social/telegram/templates/archive', destination: '/admin/media/assets?tab=archived', permanent: true },
      { source: '/admin/social/telegram/destinations', destination: '/admin/media/channels?tab=destinations', permanent: true },
      { source: '/admin/social/telegram/routing', destination: '/admin/media/channels?tab=routing', permanent: true },
      { source: '/admin/social/telegram/archive', destination: '/admin/media/publish?tab=archive', permanent: true },
      { source: '/admin/publish/schedule', destination: '/admin/media/publish?tab=schedule', permanent: true },
      { source: '/admin/publish/errors', destination: '/admin/media/publish?tab=errors', permanent: true },
      { source: '/admin/publish/help', destination: '/admin/media/publish?help=1', permanent: true },

      // Auth / Settings / Notifications
      { source: '/:path*', destination: '/login',         permanent: true, has: [{ type: 'query', key: 'view', value: 'login' }] },
      { source: '/:path*', destination: '/settings',      permanent: true, has: [{ type: 'query', key: 'view', value: 'settings' }] },
      { source: '/:path*', destination: '/notifications', permanent: true, has: [{ type: 'query', key: 'view', value: 'notifications' }] },
      { source: '/:path*', destination: '/upload',        permanent: true, has: [{ type: 'query', key: 'view', value: 'upload' }] },

      // List pages
      { source: '/:path*', destination: '/series', permanent: true, has: [{ type: 'query', key: 'view', value: 'series' }] },
      { source: '/:path*', destination: '/teams',  permanent: true, has: [{ type: 'query', key: 'view', value: 'teams' }] },
    ]
  },
};

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === 'true',
})

export default withBundleAnalyzer(withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: true,
  // NOTE: `hideSourceMaps` does not exist in @sentry/nextjs v10 (verified:
  // zero hits across node_modules/@sentry/** .d.ts). v10 equivalent that
  // keeps .map files out of the deployed output:
  sourcemaps: {
    deleteSourcemapsAfterUpload: true,
  },
}));
