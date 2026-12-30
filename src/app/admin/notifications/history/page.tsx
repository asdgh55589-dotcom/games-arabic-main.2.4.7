'use client'

import { Bell, Download, Filter, RefreshCw } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { NOTIFICATION_TYPE_LABELS, type NotificationType } from '@/lib/notifications/types'

interface NotificationLog {
  id: string
  channel: string
  status: string
  errorMessage?: string
  sentAt?: string
  createdAt: string
  notification: {
    type: string
    title: string
    message: string
    user: { username: string }
  }
}

const CHANNEL_LABELS: Record<string, string> = {
  in_app: 'داخل التطبيق',
  email: 'بريد إلكتروني',
  telegram: 'Telegram',
}

const STATUS_LABELS: Record<string, string> = {
  sent: 'مرسل',
  failed: 'فشل',
  pending: 'معلق',
  processing: 'قيد المعالجة',
}

const STATUS_COLORS: Record<string, string> = {
  sent: 'bg-green-100 text-green-700',
  failed: 'bg-red-100 text-red-700',
  pending: 'bg-yellow-100 text-yellow-700',
  processing: 'bg-blue-100 text-blue-700',
}

export default function NotificationHistoryPage() {
  const searchParams = useSearchParams()
  // قراءة `?channel=` مرّة واحدة عند التحميل فقط: تُهيّئ المرشّح الأولي للربط
  // العميق من مركز تيليجرام، ولا تُزامَن مع تغييرات المرشّح اللاحقة.
  const initialChannel = searchParams?.get('channel') ?? ''
  const [logs, setLogs] = useState<NotificationLog[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState({
    channel: CHANNEL_LABELS[initialChannel] ? initialChannel : '',
    status: '',
  })
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)

  useEffect(() => {
    fetchLogs()
  }, [filter, page])

  const fetchLogs = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      params.set('page', page.toString())
      params.set('limit', '20')
      if (filter.channel) params.set('channel', filter.channel)
      if (filter.status) params.set('status', filter.status)

      const res = await fetch(`/api/admin/notifications?${params}`)
      const data = await res.json()
      setLogs(data.data?.logs || [])
      setTotalPages(data.data?.pagination?.totalPages || 1)
    } catch (err) {
      console.error('Failed to fetch logs:', err)
    } finally {
      setLoading(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-[400px] rounded-lg" />
      </div>
    )
  }

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10">
            <Bell className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold">سجل الإشعارات</h1>
            <p className="text-sm text-muted-foreground">تاريخ الإشعارات المرسلة</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            className="gap-2"
            onClick={() => {
              const params = new URLSearchParams()
              if (filter.channel) params.set('channel', filter.channel)
              if (filter.status) params.set('status', filter.status)
              window.open(`/api/admin/notifications/export?${params.toString()}`, '_blank')
            }}
          >
            <Download className="h-4 w-4" />
            تصدير CSV
          </Button>
          <Button onClick={fetchLogs} variant="outline" className="gap-2">
            <RefreshCw className="h-4 w-4" />
            تحديث
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex gap-2">
        <select
          value={filter.channel}
          onChange={(e) => {
            setFilter({ ...filter, channel: e.target.value })
            setPage(1)
          }}
          className="rounded-lg border bg-background px-3 py-2 text-sm"
        >
          <option value="">كل القنوات</option>
          {Object.entries(CHANNEL_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select
          value={filter.status}
          onChange={(e) => {
            setFilter({ ...filter, status: e.target.value })
            setPage(1)
          }}
          className="rounded-lg border bg-background px-3 py-2 text-sm"
        >
          <option value="">كل الحالات</option>
          {Object.entries(STATUS_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>

      {/* Logs Table */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="px-4 py-3 text-right font-medium">النوع</th>
                  <th className="px-4 py-3 text-right font-medium">العنوان</th>
                  <th className="px-4 py-3 text-right font-medium">المستلم</th>
                  <th className="px-4 py-3 text-right font-medium">القناة</th>
                  <th className="px-4 py-3 text-right font-medium">الحالة</th>
                  <th className="px-4 py-3 text-right font-medium">التاريخ</th>
                </tr>
              </thead>
              <tbody>
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      لا توجد سجلات
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => (
                    <tr key={log.id} className="border-b hover:bg-muted/30">
                      <td className="px-4 py-3 text-xs">
                        {NOTIFICATION_TYPE_LABELS[log.notification.type as NotificationType] ||
                          log.notification.type}
                      </td>
                      <td className="px-4 py-3">{log.notification.title}</td>
                      <td className="px-4 py-3">{log.notification.user.username}</td>
                      <td className="px-4 py-3">{CHANNEL_LABELS[log.channel] || log.channel}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${STATUS_COLORS[log.status]}`}
                        >
                          {STATUS_LABELS[log.status]}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {new Date(log.createdAt).toLocaleString('ar-SA-u-nu-latn')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <div className="flex items-center justify-between mt-4">
        <Button
          variant="outline"
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          disabled={page === 1}
        >
          السابق
        </Button>
        <span className="text-sm text-muted-foreground">
          صفحة {page} من {totalPages}
        </span>
        <Button
          variant="outline"
          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          disabled={page === totalPages}
        >
          التالي
        </Button>
      </div>
    </div>
  )
}
