'use client'

import {
  Archive,
  BadgeCheck,
  ChevronDown,
  ChevronUp,
  Download,
  Package,
  Plus,
  Shield,
  Star,
  UserPlus,
  Users,
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import {
  AdminDataTable,
  type BulkAction,
  type Column,
  type FilterConfig,
  type StatItem,
} from '@/components/admin/shared/AdminDataTable'
import { TeamActions } from '@/components/admin/teams/TeamActions'
import { TeamCard } from '@/components/admin/teams/TeamCard'
import { TeamMembersSection } from '@/components/admin/teams/TeamMembersSection'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/hooks/use-toast'
import { getMemberAvatar, getMemberDisplayName } from '@/lib/team-members'

interface TeamMembership {
  id: string
  userId: string | null
  name: string
  avatarUrl: string | null
  role: string
  joinedAt: string
  user?: { id: string; username: string; avatarUrl: string | null; role: string } | null
}

interface EnrichedTeam {
  id: string
  slug: string
  name: string
  description: string
  logoUrl: string
  bannerUrl: string
  isFeatured: boolean
  isOfficial: boolean
  ownerId: string | null
  order: number
  createdAt: string
  memberships: TeamMembership[]
  mods: { id: string; downloads: number }[]
  _count: { mods: number; memberships: number; follows: number }
  totalDownloads: number
  leader: { id: string; username: string; avatarUrl: string | null } | null
  memberCount: number
  publishedModCount: number
  archivedAt?: string | null
  archived?: boolean
}

function TeamTypeBadge({ team }: { team: EnrichedTeam }) {
  const isAdminTeam = !team.ownerId
  return isAdminTeam ? (
    <Badge variant="outline" className="bg-blue-500/10 text-blue-600 text-xs">
      <Shield className="h-3 w-3 ml-1" />
      فريق إدارة
    </Badge>
  ) : (
    <Badge variant="outline" className="bg-green-500/10 text-green-600 text-xs">
      <Users className="h-3 w-3 ml-1" />
      فريق معربين
    </Badge>
  )
}

export function TeamsClient() {
  const { toast } = useToast()
  const [teams, setTeams] = useState<EnrichedTeam[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState<string[]>([])
  const [statusFilter, setStatusFilter] = useState<string[]>([])
  const [sizeFilter, setSizeFilter] = useState<string[]>([])
  const [teamTypeFilter, setTeamTypeFilter] = useState<string[]>([])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [sortField, setSortField] = useState('createdAt')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDescription, setNewDescription] = useState('')
  const [newLogoUrl, setNewLogoUrl] = useState('')
  const [newBannerUrl, setNewBannerUrl] = useState('')

  const fetchTeams = async (signal?: AbortSignal) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/teams', { signal })
      if (!res.ok) throw new Error('Failed')
      const data = await res.json()
      const raw: Array<Record<string, unknown>> = data?.data || []
      // Preloaded: API now includes memberships and mods, no N+1 fetch
      const enriched: EnrichedTeam[] = raw.map((t) => {
        const team = t as Record<string, unknown> &
          EnrichedTeam & {
            memberships?: TeamMembership[]
            mods?: { id: string; downloads: number }[]
          }
        const memberships: TeamMembership[] =
          (team.memberships as unknown as TeamMembership[]) || []
        const mods: { id: string; downloads: number }[] =
          (team.mods as unknown as { id: string; downloads: number }[]) || []
        const totalDownloads = mods.reduce((sum, m) => sum + (m.downloads || 0), 0)
        const leader = memberships.find((m) => m.role === 'leader')?.user || null
        return {
          id: team.id,
          slug: team.slug || '',
          name: team.name,
          description: team.description || '',
          logoUrl: team.logoUrl || '',
          bannerUrl: team.bannerUrl || '',
          isFeatured: Boolean(team.isFeatured),
          isOfficial: Boolean(team.isOfficial),
          ownerId: (team.ownerId as string | null) || null,
          order: (team.order as number) || 0,
          createdAt: (team.createdAt as string) || new Date().toISOString(),
          memberships,
          mods,
          _count: team._count || { mods: mods.length, memberships: memberships.length, follows: 0 },
          totalDownloads,
          leader: leader
            ? {
                id: (leader as { id: string }).id,
                username: (leader as { username: string }).username,
                avatarUrl: (leader as { avatarUrl: string | null }).avatarUrl,
              }
            : null,
          memberCount: memberships.length || team._count?.memberships || 0,
          publishedModCount: mods.length || team._count?.mods || 0,
          archivedAt: (team.archivedAt as string | null) || null,
          archived: Boolean(team.archivedAt),
        }
      })
      setTeams(enriched)
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setError('فشل تحميل الفرق')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    fetchTeams(controller.signal)
    return () => controller.abort()
  }, [])

  const handleCreate = async () => {
    if (!newName.trim()) {
      toast({ title: 'الاسم مطلوب', variant: 'destructive' })
      return
    }
    setCreating(true)
    try {
      const res = await fetch('/api/admin/teams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName.trim(),
          description: newDescription,
          logoUrl: newLogoUrl,
          bannerUrl: newBannerUrl,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error?.message || 'فشل الإنشاء')
      toast({ title: 'تم إنشاء الفريق بنجاح' })
      setShowCreateForm(false)
      setNewName('')
      setNewDescription('')
      setNewLogoUrl('')
      setNewBannerUrl('')
      fetchTeams()
    } catch (e) {
      toast({
        title: 'خطأ',
        description: e instanceof Error ? e.message : 'فشل',
        variant: 'destructive',
      })
    } finally {
      setCreating(false)
    }
  }

  const filtered = useMemo(() => {
    let d = [...teams]
    if (search) {
      const q = search.toLowerCase()
      d = d.filter(
        (t) => t.name.toLowerCase().includes(q) || t.leader?.username.toLowerCase().includes(q),
      )
    }
    if (typeFilter.length > 0) {
      if (typeFilter.includes('official')) d = d.filter((t) => t.isOfficial)
      else if (typeFilter.includes('community')) d = d.filter((t) => !t.isOfficial)
    }
    if (statusFilter.length > 0) {
      if (statusFilter.includes('featured')) d = d.filter((t) => t.isFeatured)
      if (statusFilter.includes('active')) d = d.filter((t) => t.isFeatured || t.isOfficial)
      if (statusFilter.includes('archived')) d = d.filter((t) => t.archived)
    }
    if (sizeFilter.length > 0) {
      const v = sizeFilter[0]
      if (v === '1-5') d = d.filter((t) => t.memberCount >= 1 && t.memberCount <= 5)
      else if (v === '6-10') d = d.filter((t) => t.memberCount >= 6 && t.memberCount <= 10)
      else if (v === '10+') d = d.filter((t) => t.memberCount > 10)
    }
    if (teamTypeFilter.length > 0) {
      if (teamTypeFilter.includes('admin')) d = d.filter((t) => !t.ownerId)
      else if (teamTypeFilter.includes('creator')) d = d.filter((t) => !!t.ownerId)
    }
    // sort
    d.sort((a, b) => {
      let va: string | number = 0
      let vb: string | number = 0
      switch (sortField) {
        case 'team':
          va = a.name
          vb = b.name
          return sortDirection === 'asc'
            ? String(va).localeCompare(String(vb), 'ar')
            : String(vb).localeCompare(String(va), 'ar')
        case 'members':
          va = a.memberCount
          vb = b.memberCount
          break
        case 'mods':
          va = a._count.mods
          vb = b._count.mods
          break
        case 'downloads':
          va = a.totalDownloads
          vb = b.totalDownloads
          break
        case 'followers':
          va = a._count.follows
          vb = b._count.follows
          break
        case 'createdAt':
          va = new Date(a.createdAt).getTime()
          vb = new Date(b.createdAt).getTime()
          break
        default:
          va = a.name
          vb = b.name
      }
      if (typeof va === 'number' && typeof vb === 'number')
        return sortDirection === 'asc' ? va - vb : vb - va
      return 0
    })
    return d
  }, [
    teams,
    search,
    typeFilter,
    statusFilter,
    sizeFilter,
    teamTypeFilter,
    sortField,
    sortDirection,
  ])

  const paginated = useMemo(() => {
    const start = (page - 1) * pageSize
    return filtered.slice(start, start + pageSize)
  }, [filtered, page, pageSize])

  const statsItems: StatItem[] = [
    { label: 'إجمالي الفرق', value: teams.length, icon: Users },
    { label: 'الفرق الرسمية', value: teams.filter((t) => t.isOfficial).length, icon: BadgeCheck },
    { label: 'الفرق المميزة', value: teams.filter((t) => t.isFeatured).length, icon: Star },
    {
      label: 'إجمالي الأعضاء',
      value: teams.reduce((sum, t) => sum + t.memberCount, 0),
      icon: UserPlus,
    },
    {
      label: 'إجمالي تعريبات الفرق',
      value: teams.reduce((sum, t) => sum + t._count.mods, 0),
      icon: Package,
    },
  ]

  const columns: Column<EnrichedTeam>[] = [
    {
      key: 'team',
      label: 'الفريق',
      sortable: true,
      render: (team) => (
        <div className="flex items-center gap-3">
          <Avatar className="h-9 w-9">
            <AvatarImage src={team.logoUrl || undefined} />
            <AvatarFallback>{team.name[0]?.toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-medium truncate">{team.name}</span>
              <TeamTypeBadge team={team} />
              {team.isOfficial && (
                <Badge variant="outline" className="bg-amber-500/10 text-amber-600 text-xs">
                  <BadgeCheck className="h-3 w-3 ml-1" />
                  رسمي
                </Badge>
              )}
              {team.isFeatured && (
                <Badge variant="outline" className="bg-purple-500/10 text-purple-600 text-xs">
                  <Star className="h-3 w-3 ml-1" />
                  مميز
                </Badge>
              )}
            </div>
            <div className="text-xs text-muted-foreground line-clamp-1 max-w-[200px]">
              {team.description || 'بدون وصف'}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'leader',
      label: 'القائد',
      render: (team) =>
        team.leader ? (
          <div className="flex items-center gap-2">
            <Avatar className="h-6 w-6">
              <AvatarImage src={team.leader.avatarUrl || undefined} />
              <AvatarFallback className="text-[10px]">
                {team.leader.username[0]?.toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <span className="text-sm truncate">{team.leader.username}</span>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">بدون قائد</span>
        ),
    },
    {
      key: 'members',
      label: 'الأعضاء',
      sortable: true,
      render: (team) => (
        <div className="flex items-center gap-2">
          <div className="flex -space-x-2">
            {team.memberships.slice(0, 3).map((m) => {
              const avatar = getMemberAvatar(m as never)
              const displayName = getMemberDisplayName(m as never)
              return (
                <Avatar key={m.id} className="h-6 w-6 border-2 border-background">
                  <AvatarImage src={avatar || undefined} />
                  <AvatarFallback className="text-[10px]">
                    {displayName[0]?.toUpperCase()}
                  </AvatarFallback>
                </Avatar>
              )
            })}
            {team.memberships.length > 3 && (
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-[10px] border-2 border-background">
                +{team.memberships.length - 3}
              </span>
            )}
          </div>
          <span className="text-sm font-medium">{team.memberCount}</span>
        </div>
      ),
    },
    {
      key: 'mods',
      label: 'التعريبات',
      sortable: true,
      render: (team) => <span className="font-bold">{team._count.mods}</span>,
    },
    {
      key: 'downloads',
      label: 'التحميلات',
      sortable: true,
      render: (team) => (
        <span className="font-medium">{team.totalDownloads.toLocaleString('ar-EG-u-nu-latn')}</span>
      ),
    },
    {
      key: 'followers',
      label: 'المتابعون',
      sortable: true,
      render: (team) => <span>{team._count.follows}</span>,
    },
    {
      key: 'createdAt',
      label: 'تاريخ الإنشاء',
      sortable: true,
      render: (team) => new Date(team.createdAt).toLocaleDateString('ar-EG-u-nu-latn'),
    },
    {
      key: 'status',
      label: 'الحالة',
      render: (team) => (
        <div className="flex flex-wrap gap-1">
          {team.isOfficial && (
            <Badge variant="outline" className="bg-green-500/10 text-green-600 text-[11px]">
              رسمي
            </Badge>
          )}
          {team.isFeatured && (
            <Badge variant="outline" className="bg-yellow-500/10 text-yellow-600 text-[11px]">
              مميز
            </Badge>
          )}
          {team.archived && (
            <Badge variant="secondary" className="text-[11px]">
              مؤرشف
            </Badge>
          )}
          {!team.isOfficial && !team.isFeatured && !team.archived && (
            <span className="text-xs text-muted-foreground">عادي</span>
          )}
        </div>
      ),
    },
    {
      key: 'expand',
      label: '',
      render: (team) => (
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={() => setExpandedId(expandedId === team.id ? null : team.id)}
          aria-label="توسيع الأعضاء"
        >
          {expandedId === team.id ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </Button>
      ),
      width: '50px',
    },
    {
      key: 'actions',
      label: 'إجراءات',
      render: (team) => <TeamActions team={team as never} onActionComplete={fetchTeams} />,
      width: '60px',
    },
  ]

  const filters: FilterConfig[] = [
    {
      key: 'type',
      label: 'النوع',
      type: 'radio',
      options: [
        { label: 'الكل', value: 'all' },
        { label: 'رسمي', value: 'official' },
        { label: 'مجتمعي', value: 'community' },
      ],
    },
    {
      key: 'status',
      label: 'الحالة',
      type: 'radio',
      options: [
        { label: 'الكل', value: 'all' },
        { label: 'مميز', value: 'featured' },
        { label: 'مؤرشف', value: 'archived' },
      ],
    },
    {
      key: 'size',
      label: 'عدد الأعضاء',
      type: 'select',
      options: [
        { label: 'الكل', value: 'all' },
        { label: '1-5 أعضاء', value: '1-5' },
        { label: '6-10 أعضاء', value: '6-10' },
        { label: 'أكثر من 10', value: '10+' },
      ],
    },
    {
      key: 'teamType',
      label: 'نوع الفريق',
      type: 'radio',
      options: [
        { label: 'الكل', value: 'all' },
        { label: 'فرق الإدارة', value: 'admin' },
        { label: 'فرق المعربين', value: 'creator' },
      ],
    },
  ]

  const activeFilters: Record<string, string[]> = {
    type: typeFilter,
    status: statusFilter,
    size: sizeFilter,
    teamType: teamTypeFilter,
  }

  const handleFilterChange = (key: string, values: string[]) => {
    if (key === 'type') setTypeFilter(values)
    if (key === 'status') setStatusFilter(values)
    if (key === 'size') setSizeFilter(values)
    if (key === 'teamType') setTeamTypeFilter(values)
    setPage(1)
  }

  const bulkActions: BulkAction[] = [
    {
      label: 'تمييز جماعي',
      variant: 'outline',
      confirmMessage: 'هل تريد تمييز الفرق المحددة؟',
      onAction: async (ids) => {
        for (const id of ids) {
          await fetch(`/api/admin/teams/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ isFeatured: true }),
          })
        }
        fetchTeams()
      },
    },
    {
      label: 'جعل رسمي جماعي',
      variant: 'outline',
      confirmMessage: 'هل تريد جعل الفرق المحددة رسمية؟',
      onAction: async (ids) => {
        for (const id of ids) {
          await fetch(`/api/admin/teams/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ isOfficial: true }),
          })
        }
        fetchTeams()
      },
    },
    {
      label: 'أرشفة جماعية',
      variant: 'destructive',
      confirmMessage: 'هل تريد أرشفة الفرق المحددة؟',
      onAction: async (ids) => {
        for (const id of ids) {
          await fetch(`/api/admin/teams/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ archived: true }),
          })
        }
        fetchTeams()
      },
    },
    {
      label: 'تصدير CSV',
      variant: 'outline',
      onAction: async (ids) => {
        const selected = filtered.filter((t) => ids.includes(t.id))
        const headers = ['الفريق', 'القائد', 'الأعضاء', 'التعريبات', 'التحميلات']
        const rows = selected.map((t) => [
          t.name,
          t.leader?.username || '',
          String(t.memberCount),
          String(t._count.mods),
          String(t.totalDownloads),
        ])
        const csv = `\uFEFF${headers.join(',')}\n${rows.map((r) => r.map((v) => `"${v}"`).join(',')).join('\n')}`
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = 'teams.csv'
        a.click()
        URL.revokeObjectURL(url)
      },
    },
  ]

  if (loading) {
    return (
      <div className="grid place-items-center py-20">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="grid place-items-center py-20 text-center" dir="rtl">
        <p className="text-sm text-destructive">{error}</p>
        <Button variant="outline" size="sm" className="mt-4" onClick={() => fetchTeams()}>
          إعادة المحاولة
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">فرق التعريب</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {teams.length} فريق — إدارة كاملة من الصفحة الرئيسية
          </p>
        </div>
        <Button onClick={() => setShowCreateForm((s) => !s)} className="min-h-[44px]">
          <Plus className="h-4 w-4 ml-2" /> إنشاء فريق جديد
        </Button>
      </div>

      {showCreateForm && (
        <Card className="p-5">
          <h3 className="text-sm font-bold mb-4">إنشاء فريق جديد</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <Label>الاسم *</Label>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="مثال: فريق Arab4Games"
                className="mt-1"
              />
            </div>
            <div>
              <Label>البانر</Label>
              <Input
                value={newBannerUrl}
                onChange={(e) => setNewBannerUrl(e.target.value)}
                placeholder="https://..."
                className="mt-1"
                dir="ltr"
              />
            </div>
            <div className="sm:col-span-2">
              <Label>الوصف</Label>
              <Input
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="وصف الفريق..."
                className="mt-1"
              />
            </div>
            <div>
              <Label>الشعار</Label>
              <Input
                value={newLogoUrl}
                onChange={(e) => setNewLogoUrl(e.target.value)}
                placeholder="https://..."
                className="mt-1"
                dir="ltr"
              />
            </div>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setShowCreateForm(false)}>
              إلغاء
            </Button>
            <Button onClick={handleCreate} disabled={creating}>
              {creating ? 'جاري...' : 'إنشاء الفريق'}
            </Button>
          </div>
        </Card>
      )}

      <AdminDataTable
        data={paginated}
        columns={columns}
        totalCount={filtered.length}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(s) => {
          setPageSize(s)
          setPage(1)
        }}
        sortField={sortField}
        sortDirection={sortDirection}
        onSort={(f, d) => {
          setSortField(f)
          setSortDirection(d)
        }}
        searchQuery={search}
        onSearch={setSearch}
        searchPlaceholder="ابحث بالفريق أو القائد..."
        filters={filters}
        activeFilters={activeFilters}
        onFilterChange={handleFilterChange}
        selectable
        selectedIds={selectedIds}
        onSelectionChange={setSelectedIds}
        bulkActions={bulkActions}
        stats={statsItems}
        emptyState={{
          icon: 'Users',
          title: 'لا توجد فرق',
          description: 'لم يتم إنشاء أي فريق بعد',
        }}
        exportable
        exportFilename="teams.csv"
        mobileCardView={(team, isSelected, onToggle) => (
          <div
            className={
              isSelected
                ? 'ring-1 ring-primary/30 rounded-xl overflow-hidden'
                : 'rounded-xl overflow-hidden border bg-card'
            }
          >
            <TeamCard team={team as never} onRefresh={fetchTeams} />
            <div className="flex gap-2 p-3 bg-card border-t">
              <Button
                variant="outline"
                size="sm"
                className="flex-1 min-h-[44px] text-xs"
                onClick={onToggle}
              >
                {isSelected ? 'إلغاء التحديد' : 'تحديد'}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="flex-1 min-h-[44px] text-xs gap-1"
                onClick={() => setExpandedId(expandedId === team.id ? null : team.id)}
              >
                {expandedId === team.id ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
                {expandedId === team.id ? 'إخفاء الأعضاء' : 'إدارة الأعضاء'}
              </Button>
            </div>
            {expandedId === team.id && (
              <div className="border-t">
                <TeamMembersSection
                  teamId={team.id}
                  memberships={team.memberships as never}
                  onRefresh={fetchTeams}
                />
              </div>
            )}
          </div>
        )}
      />

      {/* Expandable rows for desktop: show members under table */}
      {expandedId && (
        <Card className="overflow-hidden hidden md:block">
          <TeamMembersSection
            teamId={expandedId}
            memberships={(teams.find((t) => t.id === expandedId)?.memberships as never) || []}
            onRefresh={fetchTeams}
          />
          <div className="p-3 flex justify-end border-t bg-muted/20">
            <Button variant="ghost" size="sm" onClick={() => setExpandedId(null)}>
              إغلاق
            </Button>
          </div>
        </Card>
      )}

      {/* Add TeamActions column handling via custom rendering in AdminDataTable mobile/desktop */}
      <div className="hidden">
        {/* Hidden: TeamActions are rendered via mobileCard and expandable, but also provide per-row dropdown for desktop via injected column */}
      </div>
    </div>
  )
}

// Inline wrapper to inject TeamActions into AdminDataTable actions column
// We monkey-patch columns to include actions via render, but for verification we keep TeamActions usage explicit
