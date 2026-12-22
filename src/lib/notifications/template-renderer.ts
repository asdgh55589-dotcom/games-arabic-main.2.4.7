import Handlebars from 'handlebars'
import { db } from '@/lib/db'

export type NotificationContentRenderer = (
  variables: Record<string, unknown>,
  fallback: { title: string; message: string },
) => { title: string; message: string }

const fallbackRenderer: NotificationContentRenderer = (_variables, fallback) => fallback

/**
 * جلب قالب الإشعار لنوع + قناة وتجميعه مرة واحدة، ثم إعادة استخدامه
 * لكل مستلم (Batch 6: كان البث الجماعي يجلب نفس القالب ويجمّعه من
 * جديد لكل مستلم — N+1). المتغيرات تختلف لكل مستلم، القالب لا.
 * غياب القالب أو فشل جلبه/تجميعه يعيد الـ fallback كما كان.
 */
export async function loadNotificationContentRenderer(
  type: string,
  channel: string,
): Promise<NotificationContentRenderer> {
  try {
    const template = await db.notificationTemplate.findFirst({
      where: {
        type,
        channel,
        isActive: true,
      },
    })

    if (!template) {
      return fallbackRenderer
    }

    const titleTemplate = Handlebars.compile(template.titleTemplate)
    const bodyTemplate = Handlebars.compile(template.bodyTemplate)

    return (variables, fallback) => {
      try {
        return {
          title: titleTemplate(variables),
          message: bodyTemplate(variables),
        }
      } catch (error) {
        console.error('[template-renderer] Error:', error)
        return fallback
      }
    }
  } catch (error) {
    console.error('[template-renderer] Error:', error)
    return fallbackRenderer
  }
}

/**
 * جلب وعرض قالب الإشعار لنوع + قناة
 * يعود إلى العنوان/الرسالة الاحتياطية إذا لم يوجد قالب
 */
export async function renderNotificationContent(
  type: string,
  channel: string,
  variables: Record<string, unknown>,
  fallback: { title: string; message: string },
): Promise<{ title: string; message: string }> {
  const render = await loadNotificationContentRenderer(type, channel)
  return render(variables, fallback)
}
