import {
  CircleDot,
  Disc,
  Gamepad2,
  HardDrive,
  Headphones,
  Hexagon,
  Laptop,
  type LucideIcon,
  Monitor,
  Smartphone,
  Square,
  Tablet,
  Tv,
  Watch,
} from 'lucide-react'
import {
  AndroidIcon,
  IosIcon,
  NintendoIcon,
  NintendoSwitchIcon,
  PcIcon,
  PlayStationGenMark,
  PlayStationIcon,
  Xbox360Icon,
} from '@/components/platform-icons'

type SectionIconComponent =
  | LucideIcon
  | React.ComponentType<{ className?: string; width?: number; height?: number; color?: string }>

// Map icon name strings (from DB) to React components
const ICON_MAP: Record<string, SectionIconComponent> = {
  Monitor,
  Gamepad2,
  Smartphone,
  Laptop,
  Tv,
  Headphones,
  Watch,
  Tablet,
  HardDrive,
  Disc,
  CircleDot,
  Square,
  Hexagon,
  PcIcon,
  PlayStationIcon,
  NintendoSwitchIcon,
  Xbox360Icon,
  NintendoIcon,
  AndroidIcon,
  IosIcon,
}

// The sections table stores generic lucide names ("Monitor", "Gamepad", "Smartphone"),
// so several platforms share one name. The section slug is the reliable key: it maps
// each platform to its own brand mark, with the icon-name map kept as a fallback.
/** PlayStation generations: same brand glyph, own digit, so no two sections share an icon. */
const psGeneration =
  (generation: string): SectionIconComponent =>
  (props) => <PlayStationGenMark generation={generation} {...props} />

const SLUG_MAP: Record<string, SectionIconComponent> = {
  pc: PcIcon,
  ps5: psGeneration('PS5'),
  ps4: psGeneration('PS4'),
  ps3: psGeneration('PS3'),
  ps2: psGeneration('PS2'),
  ps1: psGeneration('PS1'),
  playstation: PlayStationIcon,
  ns: NintendoSwitchIcon,
  switch: NintendoSwitchIcon,
  nintendo: NintendoIcon,
  x360: Xbox360Icon,
  xbox: Xbox360Icon,
  xbox360: Xbox360Icon,
  android: AndroidIcon,
  ios: IosIcon,
}

export function getSectionIcon(iconName: string, slug?: string) {
  if (slug) {
    const bySlug = SLUG_MAP[slug.toLowerCase()]
    if (bySlug) return bySlug
  }
  return ICON_MAP[iconName] || Monitor
}
