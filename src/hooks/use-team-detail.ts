'use client'

import { useParams } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useFetch } from '@/hooks/use-fetch'
import { decodePathParam } from '@/lib/url-params'
import { type TabKey, TEAM_TABS } from '@/lib/team-constants'
import type { TeamDetail } from '@/lib/types'

export function useTeamDetail() {
  const params = useParams()
  const teamSlug = decodePathParam((params.slug as string) || '')
  const [activeTab, setActiveTab] = useState<TabKey>('overview')
  useDocumentTitle('فريق التعريب')

  // يفتح التبويب المطلوب من الرابط (?tab=mods) حتى تصل خانة التعريبات مباشرة
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab')
    if (tab && TEAM_TABS.some((item) => item.key === tab)) {
      setActiveTab(tab as TabKey)
    }
  }, [])

  const url = useMemo(() => {
    if (!teamSlug) return null
    return `/api/teams/${encodeURIComponent(teamSlug)}`
  }, [teamSlug])

  const { data, loading } = useFetch<{ data: { team: TeamDetail } }>(url, [url])
  const team = data?.data?.team

  return { team, loading, activeTab, setActiveTab }
}
