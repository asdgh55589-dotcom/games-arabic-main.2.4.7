import { PLATFORM_COLORS, PLATFORM_KEY_MAP, type PlatformKey } from '@/lib/constants/platforms'

/**
 * هوية كل منصة على الصفحة الرئيسية — خلفية القسم نفسه تحمل هوية المنصة:
 * عمل فني حقيقي (public/platform-artwork، نفس ملفات قائمة المكتبة في
 * الهيدر) + تدرّج شفاف بلون المنصة فوقه. كل جيل بلايستيشن له درجته
 * الخاصة حتى لا تتشابه الأقسام.
 */
export interface PlatformIdentity {
  /** مفتاح القسم كما يأتي من /api/sections (PC, PS5, X360, NS, ANDROID…) */
  key: string
  canonical: PlatformKey
  /** الاسم العربي الوصفي بجانب اسم القسم القادم من قاعدة البيانات */
  labelAr: string
  /** الاسم اللاتيني القصير لشارة البطاقة */
  labelEn: string
  color: string
  /** طرفا تدرّج خلفية القسم (شفاف فوق العمل الفني) */
  gradientFrom: string
  gradientTo: string
  artwork: string
  artworkPosition: string
  artworkGame: string
}

const IDENTITIES: Record<string, Omit<PlatformIdentity, 'key' | 'canonical' | 'color'>> = {
  PC: {
    labelAr: 'تعريبات الحاسوب',
    labelEn: 'PC',
    gradientFrom: '#2b5f86',
    gradientTo: '#0a1c2c',
    artwork: '/platform-artwork/pc.jpg',
    artworkPosition: '50% 32%',
    artworkGame: 'The Witcher 3: Wild Hunt',
  },
  PS5: {
    labelAr: 'تعريبات بلايستيشن 5',
    labelEn: 'PS5',
    gradientFrom: '#0e6fff',
    gradientTo: '#041a3d',
    artwork: '/platform-artwork/ps5.jpg',
    artworkPosition: '50% 38%',
    artworkGame: 'God of War Ragnarök',
  },
  PS4: {
    labelAr: 'تعريبات بلايستيشن 4',
    labelEn: 'PS4',
    gradientFrom: '#0070d1',
    gradientTo: '#062a4d',
    artwork: '/platform-artwork/ps4.jpg',
    artworkPosition: '50% 42%',
    artworkGame: 'Horizon Zero Dawn',
  },
  PS3: {
    labelAr: 'تعريبات بلايستيشن 3',
    labelEn: 'PS3',
    gradientFrom: '#0e7490',
    gradientTo: '#083344',
    artwork: '/platform-artwork/ps3.jpg',
    artworkPosition: '50% 32%',
    artworkGame: 'The Last of Us',
  },
  PS2: {
    labelAr: 'تعريبات بلايستيشن 2',
    labelEn: 'PS2',
    gradientFrom: '#4f46e5',
    gradientTo: '#1e1b4b',
    artwork: '/platform-artwork/ps2.jpg',
    artworkPosition: '50% 38%',
    artworkGame: 'GTA: San Andreas',
  },
  PS1: {
    labelAr: 'تعريبات بلايستيشن 1',
    labelEn: 'PS1',
    gradientFrom: '#64748b',
    gradientTo: '#1c2431',
    artwork: '/platform-artwork/ps1.jpg',
    artworkPosition: '50% 42%',
    artworkGame: 'Final Fantasy VII',
  },
  X360: {
    labelAr: 'تعريبات إكس بوكس 360',
    labelEn: 'Xbox 360',
    gradientFrom: '#107c10',
    gradientTo: '#052e05',
    artwork: '/platform-artwork/x360.jpg',
    artworkPosition: '50% 42%',
    artworkGame: 'Halo 3',
  },
  NS: {
    labelAr: 'تعريبات نينتندو سويتش',
    labelEn: 'Switch',
    gradientFrom: '#c40010',
    gradientTo: '#38020a',
    artwork: '/platform-artwork/ns.jpg',
    artworkPosition: '50% 36%',
    artworkGame: 'Zelda: Breath of the Wild',
  },
  ANDROID: {
    labelAr: 'تعريبات أندرويد',
    labelEn: 'Android',
    gradientFrom: '#1fae62',
    gradientTo: '#052e1b',
    artwork: '/platform-artwork/android.jpg',
    artworkPosition: '50% 32%',
    artworkGame: 'Genshin Impact',
  },
}

/** هوية منصة من مفتاح القسم أو اسم منصة اللعبة — مع بديل محايد آمن. */
export function getPlatformIdentity(rawKey: string | null | undefined): PlatformIdentity {
  const key = (rawKey || 'PC').toUpperCase()
  const canonical = PLATFORM_KEY_MAP[key] || 'pc'
  const base = IDENTITIES[key] || IDENTITIES.PC
  return {
    ...base,
    key,
    canonical,
    color: PLATFORM_COLORS[canonical],
  }
}
