// Platform brand icons as inline SVGs.
// Source artwork: muarrab.com platform icon set.
// Each component keeps a viewBox that encloses its own ink box, so no mark is
// clipped (the set mixes 24- and 32-unit artwork) and every mark fills its box
// to the same extent, which keeps them reading evenly side by side.
// Monochrome: they inherit the parent's text colour.

import type { ComponentType } from 'react'

interface IconProps {
  className?: string
  width?: number | string
  height?: number | string
  color?: string
}

export function PcIcon({ className, width = 16, height = 16, color }: IconProps) {
  // PC / desktop
  return (
    <svg
      viewBox="1.4 1.4 21.2 21.2"
      width={width}
      height={height}
      className={className}
      fill={color || 'currentColor'}
      aria-hidden="true"
    >
      <path d="M3.5 3h17A1.5 1.5 0 0 1 22 4.5v11a1.5 1.5 0 0 1-1.5 1.5H14.5l.5 2.5H17a.75.75 0 0 1 0 1.5H7a.75.75 0 0 1 0-1.5h2l.5-2.5H3.5A1.5 1.5 0 0 1 2 15.5v-11A1.5 1.5 0 0 1 3.5 3zM4 5v10h16V5z" />
    </svg>
  )
}

export function PlayStationIcon({ className, width = 16, height = 16, color }: IconProps) {
  // PlayStation
  return (
    <svg
      viewBox="-0.96 -0.96 33.92 33.92"
      width={width}
      height={height}
      className={className}
      fill={color || 'currentColor'}
      aria-hidden="true"
    >
      <path d="M0.691 21.955C-0.506 22.793 -0.285 24.238 2.448 25.142c2.732.904 5.908 1.09 8.703.587 0 0 .239 0 .08 0v-2.852l-2.715.923c-1.038.335-2.076.419-3.114.168-.798-.252-.638-.755.32-1.174l5.509-2.013v-3.103L3.486 20.445c-.958.336-1.916.839-2.795 1.51zm18.523-12.58v8.135c3.274 1.677 5.829 0 5.829-4.361 0-4.445-1.517-6.458-5.908-8.052-2.316-.838-4.711-1.593-7.106-2.097V27.24l5.589 1.761V8.62c0-.923 0-1.594.639-1.342.878.252.958 1.174.958 2.097zm10.38 10.651c-2.316-.838-4.791-1.174-7.186-.922-1.33.087-2.579.483-3.832.922v3.271l5.19-2.013c1.038-.335 2.076-.419 3.114-.168.798.252.638.756-.32 1.175l-7.984 3.103v3.187l11.018-4.277c.799-.336 1.517-.755 2.156-1.426.559-.839.319-2.013-2.156-2.852z" />
    </svg>
  )
}

export function Xbox360Icon({ className, width = 16, height = 16, color }: IconProps) {
  // Xbox
  return (
    <svg
      viewBox="-0.67 -0.72 25.44 25.44"
      width={width}
      height={height}
      className={className}
      fill={color || 'currentColor'}
      aria-hidden="true"
    >
      <path d="m24 12c0-3.618-1.606-6.861-4.144-9.054-1.91 1.023-3.548 2.261-4.967 3.713.044.046.087.085.131.132 3.719 4.012 7.106 9.73 6.546 12.471 1.53-1.985 2.452-4.508 2.452-7.246zm-11.409-8.045c1.68-1.104 3.699-1.833 5.872-2.022-1.837-1.21-4.09-1.929-6.511-1.929-2.171 0-4.207.579-5.962 1.591.658.567 2.837.781 5.484 2.4.143.089.316.142.502.142.189 0 .365-.055.513-.149zm-3.425 2.823c.046-.049.093-.09.138-.138-1.17-1.134-2.446-2.174-3.806-3.1-.302-.221-.681-.354-1.091-.354-.146 0-.288.017-.425.049-2.398 2.198-3.896 5.344-3.896 8.84 0 2.909 1.037 5.576 2.762 7.651-1.031-2.547 2.477-8.672 6.419-12.862zm2.918 2.42c-3.962 3.503-9.477 8.73-8.632 11.218 2.174 2.213 5.198 3.584 8.542 3.584 3.493 0 6.637-1.496 8.826-3.883.486-2.618-4.755-7.337-8.744-10.91z" />
    </svg>
  )
}

export function NintendoSwitchIcon({ className, width = 16, height = 16, color }: IconProps) {
  // Nintendo Switch
  return (
    <svg
      viewBox="-0.96 -0.96 33.92 33.92"
      width={width}
      height={height}
      className={className}
      fill={color || 'currentColor'}
      aria-hidden="true"
    >
      <path d="M18.901 32h4.901c4.5 0 8.198-3.698 8.198-8.198v-15.604c0-4.5-3.698-8.198-8.198-8.198h-5c-.099 0-.203.099-.203.198v31.604c0 .099.099.198.302.198zM25 14.401c1.802 0 3.198 1.5 3.198 3.198 0 1.802-1.5 3.198-3.198 3.198-1.802 0-3.198-1.396-3.198-3.198-.104-1.797 1.396-3.198 3.198-3.198zM15.198 0h-7c-4.5 0-8.198 3.698-8.198 8.198v15.604c0 4.5 3.698 8.198 8.198 8.198h7c.099 0 .203-.099.203-.198v-31.604c0-.099-.099-.198-.203-.198zM12.901 29.401h-4.703c-3.099 0-5.599-2.5-5.599-5.599v-15.604c0-3.099 2.5-5.599 5.599-5.599h4.604zM5 9.599c0 1.698 1.302 3 3 3s3-1.302 3-3c0-1.698-1.302-3-3-3s-3 1.302-3 3z" />
    </svg>
  )
}

export function NintendoIcon({ className, width = 16, height = 16, color }: IconProps) {
  // Nintendo
  return (
    <svg
      viewBox="1.4 1.4 21.2 21.2"
      width={width}
      height={height}
      className={className}
      fill={color || 'currentColor'}
      aria-hidden="true"
    >
      <path d="M7 2h10a2 2 0 012 2v16a2 2 0 01-2 2H7a2 2 0 01-2-2V4a2 2 0 012-2zm0 2v7h10V4H7zm0 9v7h10v-7H7zm2 2h2v1H9v-1zm4 0h2v1h-2v-1z" />
    </svg>
  )
}

export function AndroidIcon({ className, width = 16, height = 16, color }: IconProps) {
  // Android
  return (
    <svg
      viewBox="-0.72 -0.72 25.44 25.44"
      width={width}
      height={height}
      className={className}
      fill={color || 'currentColor'}
      aria-hidden="true"
    >
      <path d="M17.523 15.3414c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.551 0 .9993.4482.9993.9993.0001.5511-.4482.9997-.9993.9997m-11.046 0c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4482.9993.9993 0 .5511-.4482.9997-.9993.9997m11.4045-6.02l1.9973-3.4592a.416.416 0 00-.1521-.5676.416.416 0 00-.5676.1521l-2.0223 3.503C15.5802 8.3999 13.8402 8 12 8s-3.5802.3999-5.1368.9497L4.8409 5.4467a.4161.4161 0 00-.5677-.1521.4157.4157 0 00-.1521.5676l1.9973 3.4592C2.6889 11.1867.3432 14.6589 0 18.761h24c-.3432-4.1021-2.6889-7.5743-6.1185-9.4396" />
    </svg>
  )
}

export function IosIcon({ className, width = 16, height = 16, color }: IconProps) {
  // iOS
  return (
    <svg
      viewBox="1.38 1.4 21.2 21.2"
      width={width}
      height={height}
      className={className}
      fill={color || 'currentColor'}
      aria-hidden="true"
    >
      <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 4.88c.63-.77 1.06-1.84.95-2.88-.92.04-2.03.62-2.68 1.39-.58.68-1.09 1.76-.95 2.8 1.03.08 2.06-.54 2.68-1.31" />
    </svg>
  )
}

export function EaIcon({ className, width = 16, height = 16 }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={width}
      height={height}
      className={className}
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M16.5 4H7.1L3 11.3 7.1 20h9.4l4.1-7-4.1-9zM9.2 8.6h5.8l-1.4 2.4H7.8l1.4-2.4zm-1.8 3.1h5.8L9.2 16.8l-1.8-5.1zm7.3 5.1l-1.8-5.1 1.4-2.4 3.5 6.1h-3.1l-.0 1.4z" />
    </svg>
  )
}

/** Map a platform key ("PC", "PS5", "X360", "NS", "ANDROID"…) to its brand mark. */
export function getPlatformIcon(platform?: string | null): ComponentType<IconProps> | null {
  if (!platform) return null
  switch (platform.toUpperCase()) {
    case 'PC':
      return PcIcon
    case 'PS5':
    case 'PS4':
    case 'PS3':
    case 'PS2':
    case 'PS1':
    case 'PLAYSTATION':
      return PlayStationIcon
    case 'X360':
    case 'XBOX':
    case 'XBOX360':
      return Xbox360Icon
    case 'NS':
    case 'SWITCH':
      return NintendoSwitchIcon
    case 'NINTENDO':
      return NintendoIcon
    case 'ANDROID':
      return AndroidIcon
    case 'IOS':
      return IosIcon
    default:
      return null
  }
}

/**
 * One platform brand mark, inline with a label.
 * Inherits the surrounding text colour unless `color` is given, so it can sit
 * white inside a brand-coloured chip or in brand colour beside a neutral label.
 */
const PS_GENERATION_DIGIT: Record<string, string> = {
  PS1: '1',
  PS2: '2',
  PS3: '3',
  PS4: '4',
  PS5: '5',
}

/**
 * PlayStation mark with its generation digit, so PS1…PS5 do not all read as the
 * same icon in a list. Same single-colour glyph, no tile or background.
 */
export function PlayStationGenMark({
  generation,
  className,
  width = 16,
  height = 16,
  color,
}: IconProps & { generation: string }) {
  const digit = PS_GENERATION_DIGIT[generation.toUpperCase()]
  if (!digit) return <PlayStationIcon className={className} width={width} height={height} color={color} />
  const h = typeof height === 'number' ? height : 16
  const w = typeof width === 'number' ? width : 16
  return (
    <span
      dir="ltr"
      className={`inline-flex items-center gap-[1px] ${className ?? ''}`}
      style={{ color: color || 'currentColor', width, height }}
    >
      <PlayStationIcon
        width={Math.round(w * 0.78)}
        height={Math.round(h * 0.78)}
        color={color}
        className="shrink-0"
      />
      <span className="font-bold leading-none tabular-nums" style={{ fontSize: Math.max(7, Math.round(h * 0.54)) }}>
        {digit}
      </span>
    </span>
  )
}

export function PlatformMark({
  platform,
  size = 12,
  color,
  className,
}: {
  platform?: string | null
  size?: number
  color?: string
  className?: string
}) {
  const generation = platform ? PS_GENERATION_DIGIT[platform.toUpperCase()] : undefined
  if (generation) {
    return (
      <PlayStationGenMark
        generation={platform as string}
        width={size}
        height={size}
        color={color}
        className={className}
      />
    )
  }
  const Icon = getPlatformIcon(platform)
  if (!Icon) return null
  return <Icon width={size} height={size} color={color} className={className} />
}
