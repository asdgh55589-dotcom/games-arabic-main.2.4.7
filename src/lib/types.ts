// Updated for new API response format
// Shared API response types — single source of truth for backend → frontend contract.

/**
 * API Response Shapes:
 * - Single resource:  { data: T }
 * - Paginated list:   { data: T[], pagination: { page, limit, total, totalPages } }
 * - Paginated object: { data: { ...fields }, pagination: { page, limit, total, totalPages } }
 * - Error:            { error: { code: string, message: string, details?: unknown } }
 *
 * Note: ok(value) wraps ANY value in { data: value }.
 * okPaginated(data, pagination) wraps data + adds pagination.
 * The shape of 'data' depends on what the route returns (array vs object).
 */

export interface Author {
  id: string
  username: string
  displayName?: string | null
  email?: string
  avatarUrl: string | null
  bannerUrl: string | null
  bio: string | null
  role: string // member | creator | publisher | moderator | admin | manager | owner
  tier: number
  specialRoles: string
  qualityScore: number
  joinedAt: string | Date
  /** عدد التعريبات المنشورة للناشر — يوفّره مسار الرئيسية فقط (اختياري). */
  publishedCount?: number
}

export interface GameSummary {
  id: string
  slug: string
  name: string
  tagline: string
  thumbnailUrl: string
  bannerUrl: string
  logoUrl: string | null
  category: string
  platform: string // PC | PS1 | PS2 | PS3 | PS4
  releaseYear: number
  modCount: number
  totalDownloads: number
  totalEndorsements: number
  featured: boolean
  createdAt: string | Date
  updatedAt: string | Date
}

export interface GameDetail extends GameSummary {
  description: string
  categories: Category[]
}

export interface Category {
  id: string
  name: string
  slug: string
}

export interface ModSummary {
  id: string
  slug: string
  name: string
  headline: string
  summary: string
  thumbnailUrl: string
  imageUrl: string
  galleryUrls: string
  version: string
  fileSize: string
  fileFormat: string
  downloads: number
  endorsements: number
  /**
   * الأعداد الحقيقية (غير المُبذَّرة) = العدّاد - الـ baseline.
   * الـ baseline هو الجزء المُلفَّق الذي زرعه سكربت البيانات، لذا هذه الحقول
   * هي وحدها التي تعكس تفاعل الزوار فعلياً. اختيارية حتى لا تنكسر
   * Consumptions التي لا تُعيد baseline.
   */
  realViews?: number
  realDownloads?: number
  realEndorsements?: number
  reactions?: { fire: number; sparkle: number; thumbsup: number; thumbsdown: number }
  views: number
  comments: number
  rating: number
  ratingCount: number
  /**
   * Percentage of raters recommending the mod (0-100). Optional because the
   * detail endpoint does not return it yet; when absent the UI must not
   * render the recommend pill.
   */
  recommendPct?: number
  tags: string
  series: string // اسم السلسلة (مثل God of War)
  translationTeam: string // فريق التعريب أو المترجم المستقل
  translationType: string // official | unofficial
  isOriginalWork?: boolean
  originalSource?: string | null
  originalAuthor?: string | null
  isFeatured: boolean
  isTrending: boolean
  isLatest: boolean
  // حقول نظام الشارات التلقائي (اختيارية — تُملأ من الـ APIs المحدّثة)
  featuredLevel?: number | null
  featuredUntil?: string | Date | null
  trendingUntil?: string | Date | null
  popularUntil?: string | Date | null
  hiddenBadges?: string | null
  scheduledAt?: string | Date | null
  workflowStatus?: string
  releaseDate: string | Date
  updatedAt: string | Date
  createdAt: string | Date
  author: Author
  game: { name: string; slug: string; platform: string }
  // Matches the Category interface above — the home route's raw-SQL mapper
  // selects c."id" alongside name/slug, so the runtime object carries all
  // three. A narrower inline copy here silently drops `id` from the contract.
  category: Category | null
}

// ===== أنواع البيانات الجديدة للـ relations =====
export interface ModFileLink {
  id: string
  url: string
  label: string | null
  order: number
  /** عدد نقرات التحميل الحقيقية لهذا الرابط (تُجمع server-side، صفر عند التعذر). */
  downloadsCount?: number
}

export interface ModFile {
  id: string
  modId: string
  title: string
  description: string | null
  alert: string | null
  version: string
  releaseDate: string | Date
  updatedAt: string | Date
  fileSize: string
  fileFormat: string
  order: number
  links: ModFileLink[]
  /** Real per-file download clicks (aggregated server-side, 0 when unavailable). */
  downloadsCount?: number
  /** ملفات إضافية متداخلة داخل هذا الملف. */
  children?: ModFile[]
  /** عنوان قسم الملفات الإضافية داخل هذا الملف (null = الافتراضي). */
  extrasLabel?: string | null
}

/** موقع تحميل متوافق — يُستخدم للتحقق عند "جلب الرابط". */
export interface CompatibleSite {
  id: string
  name: string
  domains: string[]
  logoUrl: string | null
  notes: string | null
  enabled: boolean
  order: number
  createdAt: string | Date
  updatedAt: string | Date
}

/** رابط موقع متوافق كإضافة للمود (خارجي أو متداخل داخل ملف). */
export interface ModSiteLink {
  id: string
  modId: string
  fileId: string | null
  url: string
  siteName: string | null
  pageTitle: string | null
  domain: string | null
  order: number
  createdAt: string | Date
}

export interface ModTeamMember {
  id: string
  modId: string
  name: string
  avatarUrl: string | null
  role: string
  contribution: string | null
  order: number
}

export interface ModContactLink {
  id: string
  modId: string
  type: string
  label: string
  url: string
  order: number
}

export interface ModVideo {
  id: string
  groupId: string
  title: string
  url: string
  thumbnail: string | null
  duration: string | null
  description: string | null
  views: number
  likes: number
  commentsCount: number
  channel: string | null
  publishedAt: string | null
  order: number
}

export interface ModVideoGroup {
  id: string
  modId: string
  name: string
  order: number
  videos: ModVideo[]
}

export interface ModCustomTab {
  id: string
  modId: string
  name: string
  slug: string
  content: string
  order: number
  visible: boolean
}

export interface ModCommentType {
  id: string
  modId: string
  userId: string | null
  guestName: string
  guestAvatar: string | null
  parentId: string | null
  text: string
  likes: number
  // تُكشف انتقائياً: محذوفة من الـGET العام (غير مستخدمة)، موجودة في الإدارة
  dislikes?: number
  isPinned: boolean
  isEdited: boolean
  // تُكشف انتقائياً: موجودة في لوحات الإشراف، محذوفة من الـGET العام
  isHidden?: boolean
  depth?: number
  canReply?: boolean
  parent?: { id: string; text: string } | null
  parentExcerpt?: string | null
  /** Star value when this comment is a written review; null for ordinary comments. */
  rating?: number | null
  createdAt: string | Date
  updatedAt: string | Date
  user?: {
    id: string
    username: string
    avatarUrl: string | null
    role?: string | null
    tier?: number | null
    specialRoles?: string | null
  } | null
  replyCount?: number
}

export interface ModChangelogEntry {
  id: string
  type: string
  title: string
  description: string
  changedByRole: string
  createdAt: string | Date
  changedBy: {
    id: string
    username: string
    avatarUrl: string | null
    role: string
  }
}

export interface ModDetail extends ModSummary {
  description: string
  changelog: string
  installGuide: string
  arabicTitle: string
  translationScope: string
  compatibility: string
  // Platform-specific localization fields (all optional, per-platform)
  translationMethod?: string | null
  platformGameId?: string | null
  cusaId?: string | null
  ppsaId?: string | null
  titleId?: string | null
  mediaId?: string | null
  supportedFormat?: string | null
  systemFirmware?: string | null
  gameUpdateVersion?: string | null
  deviceModel?: string | null
  installType?: string | null
  cpuArch?: string | null
  gameVersion?: string | null
  minAndroidVersion?: string | null
  author: Author
  game: GameSummary
  category: Category | null
  seriesRelation?: { id: string; name: string; slug: string } | null
  teamRelation?: { id: string; name: string; slug: string; logoUrl: string | null } | null
  sectionRelation?: { id: string; name: string; slug: string; key: string } | null
  changelogs?: ModChangelogEntry[]
  files: ModFile[]
  /** روابط مواقع متوافقة خارجية (fileId null) — قسم الإضافات أسفل التبويبة. */
  siteLinks?: ModSiteLink[]
  /** عنوان قسم الإضافات الخارجية (null = الافتراضي). */
  extrasLabel?: string | null
  /** رابط التريلر (YouTube/Vimeo). */
  trailerUrl?: string | null
  /** رابط دعم الفريق. */
  supportUrl?: string | null
  reactions?: { fire: number; sparkle: number; thumbsup: number; thumbsdown: number }
  userReaction?: string | null
  teamMembers: ModTeamMember[]
  contactLinks: ModContactLink[]
  videoGroups: ModVideoGroup[]
  customTabs: ModCustomTab[]
}

export interface PaginatedResponse<T> {
  data: T
  pagination: {
    page: number
    limit: number
    total: number
    totalPages: number
  }
}
export type PaginatedMods = PaginatedResponse<ModSummary[]>

export interface SearchResponse {
  mods: ModSummary[]
  games: GameSummary[]
}

export interface SiteStats {
  games: number
  mods: number
  downloads: number
  endorsements: number
  users: number
}

export interface SeriesSummary {
  name: string
  slug?: string
  count: number
  downloads: number
  endorsements: number
  thumbnailUrl: string
}

export interface HomeData {
  stats: SiteStats
  featuredGames: GameSummary[]
  trendingMods: ModSummary[]
  latestMods: ModSummary[]
  topEndorsed: ModSummary[]
  topSeries: SeriesSummary[]
  modsByPlatform: Record<string, ModSummary[]>
}

export interface EndorseResponse {
  data: {
    endorsed: boolean
    reaction: string | null
    endorsements: number
    reactions: { fire: number; sparkle: number; thumbsup: number; thumbsdown: number }
  }
}

export interface DownloadResponse {
  data: {
    downloads: number
  }
}

export interface AuthorModsResponse {
  author: Author
  mods: ModSummary[]
}

export interface ApiError {
  error: {
    code: string
    message: string
    details?: unknown
  }
}

// ===== Notification types =====

export interface NotificationActor {
  id: string
  username: string
  avatarUrl: string | null
}

export interface Notification {
  id: string
  type: string
  title: string
  message: string | null
  link: string | null
  targetType?: string | null
  targetId?: string | null
  targetSlug?: string | null
  targetTitle?: string | null
  targetUrl?: string | null
  actorUsername?: string | null
  actorAvatarUrl?: string | null
  readAt: string | null
  createdAt: string | Date
  actor: NotificationActor | null
}

export interface NotificationsResponse {
  data: Notification[]
  pagination: {
    page: number
    limit: number
    total: number
    totalPages: number
  }
  meta: {
    unreadCount: number
  }
}

// ===== Team types =====

export interface TeamMember {
  id: string
  name: string
  avatarUrl: string | null
  role: string
  bio: string | null
  joinedAt?: string
  username?: string | null
}

export interface TeamMod {
  id: string
  name: string
  slug: string
  thumbnailUrl: string
  downloads: number
  endorsements: number
  views: number
  game: { platform: string; name: string } | null
}

export interface TeamContactLink {
  type: string
  label: string
  url: string
}

export interface TeamCustomTab {
  id: string
  title: string
  content: string
  order: number
  visible: boolean
}

export interface TeamStats {
  modCount: number
  totalDownloads: number
  totalEndorsements: number
  totalViews: number
  profileViews: number
  memberCount: number
  followersCount: number
  platforms: Record<string, number>
  roleBreakdown: Record<string, number>
  /** متوسط تقييمات تعريبات الفريق قبل التقريب (0-5) */
  rating?: number
  /** النسبة المئوية من المتوسط قبل التقريب */
  ratingPercent?: number
  /** عدد التقييمات الفردية */
  ratingCount?: number
}

export interface TeamDetail {
  id: string
  slug: string
  name: string
  description: string
  logoUrl: string
  bannerUrl: string
  websiteUrl: string
  telegramUrl: string
  /** أعمدة قديمة في جدول Team — تُعرض كأزرار تواصل إن كانت مملوءة */
  discordUrl?: string
  updatedAt?: string
  isFeatured: boolean
  isOfficial: boolean
  ownerId?: string | null
  hiddenTabs: string
  createdAt: string
  memberships: TeamMember[]
  mods: TeamMod[]
  contactLinks: TeamContactLink[]
  customTabs: TeamCustomTab[]
  /** إنجازات الفريق من TeamAchievement + Achievement */
  achievements?: TeamAchievementItem[]
  /** نقاط الفريق ومستواه من TeamPoints */
  points?: { points: number; level: number } | null
  stats: TeamStats
}

export interface TeamAchievementItem {
  id: string
  earnedAt: string
  progress?: number
  achievement?: {
    id?: string
    name?: string
    nameAr?: string
    description?: string
    descriptionAr?: string
    icon?: string
    category?: string
    points?: number
  } | null
}
