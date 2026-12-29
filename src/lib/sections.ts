import { PLATFORM_COLORS } from '@/lib/constants/platforms'

/**
 * Shared platform-section model for Design V2.
 *
 * The navbar and home views previously duplicated this fallback list, which
 * allowed labels, ordering, icons, and colours to drift. API-provided
 * sections still replace the fallback on the home page; this module only
 * centralises the static identity used before that request settles.
 */
export interface SectionItem {
  id: string
  slug: string
  name: string
  /** Compact header label; section headings keep the full `name`. */
  shortLabel?: string
  nameEn: string
  key: string
  icon: string
  color: string
  order: number
}

export const FALLBACK_SECTIONS: SectionItem[] = [
  {
    id: '1',
    slug: 'pc',
    name: 'PC ARABIC',
    shortLabel: 'PC',
    nameEn: 'PC Arabic',
    key: 'PC',
    icon: 'PcIcon',
    color: PLATFORM_COLORS.pc,
    order: 1,
  },
  {
    id: '2',
    slug: 'xbox-360',
    name: 'XBOX 360 ARABIC',
    shortLabel: 'XBOX 360',
    nameEn: 'Xbox 360 Arabic',
    key: 'X360',
    icon: 'Xbox360Icon',
    color: PLATFORM_COLORS.xbox360,
    order: 2,
  },
  {
    id: '3',
    slug: 'ns',
    name: 'NS ARABIC',
    shortLabel: 'NS',
    nameEn: 'NS Arabic',
    key: 'NS',
    icon: 'NintendoSwitchIcon',
    color: PLATFORM_COLORS.switch,
    order: 3,
  },
  {
    id: '4',
    slug: 'ps4',
    name: 'PS4 ARABIC',
    shortLabel: 'PS4',
    nameEn: 'PS4 Arabic',
    key: 'PS4',
    icon: 'PlayStationIcon',
    color: PLATFORM_COLORS.ps4,
    order: 4,
  },
  {
    id: '5',
    slug: 'ps3',
    name: 'PS3 ARABIC',
    shortLabel: 'PS3',
    nameEn: 'PS3 Arabic',
    key: 'PS3',
    icon: 'PlayStationIcon',
    color: PLATFORM_COLORS.ps3,
    order: 5,
  },
  {
    id: '6',
    slug: 'ps2',
    name: 'PS2 ARABIC',
    shortLabel: 'PS2',
    nameEn: 'PS2 Arabic',
    key: 'PS2',
    icon: 'PlayStationIcon',
    color: PLATFORM_COLORS.ps2,
    order: 6,
  },
  {
    id: '7',
    slug: 'ps1',
    name: 'PS1 ARABIC',
    shortLabel: 'PS1',
    nameEn: 'PS1 Arabic',
    key: 'PS1',
    icon: 'PlayStationIcon',
    color: PLATFORM_COLORS.ps1,
    order: 7,
  },
  {
    id: '8',
    slug: 'ps5',
    name: 'PS5 ARABIC',
    shortLabel: 'PS5',
    nameEn: 'PS5 Arabic',
    key: 'PS5',
    icon: 'PlayStationIcon',
    color: PLATFORM_COLORS.ps5,
    order: 8,
  },
  {
    id: '9',
    slug: 'android',
    name: 'ANDROID ARABIC',
    shortLabel: 'ANDROID',
    nameEn: 'Android Arabic',
    key: 'ANDROID',
    icon: 'Smartphone',
    color: PLATFORM_COLORS.android,
    order: 9,
  },
]
