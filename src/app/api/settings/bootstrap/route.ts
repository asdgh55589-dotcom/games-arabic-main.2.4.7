import { internalError, notFound, ok, unauthorized } from '@/lib/api-response'
import { getOptionalSession } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { filterPublicSettings } from '@/lib/public-settings'

export async function GET() {
  try {
    console.time('[settings-bootstrap]')

    const neonUser = await getOptionalSession()
    if (!neonUser) {
      return unauthorized()
    }

    const user = await db.user.findFirst({
      where: { id: neonUser.id },
      select: {
        id: true,
        username: true,
        displayName: true,
        firstName: true,
        lastName: true,
        bio: true,
        websiteUrl: true,
        twitterUrl: true,
        instagramUrl: true,
        tiktokUrl: true,
        youtubeUrl: true,
        githubUrl: true,
        accentColor: true,
        avatarUrl: true,
        bannerUrl: true,
        profileVisibility: true,
        hideJoinDate: true,
      },
    })

    if (!user) {
      return notFound()
    }

    const [notificationPreferences, settingsRows] = await Promise.all([
      db.notificationPreference
        .findUnique({
          where: { userId: user.id },
        })
        .then(async (pref) => {
          if (!pref) {
            return db.notificationPreference.create({
              data: {
                userId: user.id,
                emailEnabled: true,
                pushEnabled: true,
                dailySummary: true,
                summaryIntervalDays: 3,
                likeThreshold: 25,
                quietHoursEnabled: false,
                typePreferences: {},
              },
            })
          }
          return pref
        }),
      db.siteSetting.findMany(),
    ])

    // Batch 6 (P2): authenticated is not admin — apply the same public
    // allowlist as GET /api/settings so internal siteSetting rows (setup
    // flags, maintenance, download.* etc.) never leave the server. The
    // sole consumer (src/views/settings.tsx) reads profile/notifications
    // only and does not read payload.settings at all.
    const settings = filterPublicSettings(settingsRows, {})

    console.timeEnd('[settings-bootstrap]')

    return ok(
      {
        profile: user,
        notifications: notificationPreferences,
        settings,
      },
      {
        headers: {
          'Cache-Control': 'no-store',
        },
      },
    )
  } catch (error) {
    logger.error({ err: error }, '[settings-bootstrap] failed')
    return internalError('Failed')
  }
}
