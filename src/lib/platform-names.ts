/**
 * Platform display names (P2).
 * Database + form values stay English codes (PC, PS5, …).
 * Use these labels for DISPLAY ONLY — Arabic in parentheses.
 */
export const PLATFORM_DISPLAY_NAMES: Record<string, string> = {
  PC: 'PC ARABIC',
  PS1: 'PS1 ARABIC',
  PS2: 'PS2 ARABIC',
  PS3: 'PS3 ARABIC',
  PS4: 'PS4 ARABIC',
  PS5: 'PS5 ARABIC',
  X360: 'XBOX 360 ARABIC',
  XONE: 'XBOX ONE ARABIC',
  XSX: 'XBOX SERIES ARABIC',
  NS: 'NS ARABIC',
  Android: 'ANDROID ARABIC',
  ANDROID: 'ANDROID ARABIC',
  iOS: 'IOS ARABIC',
}

/** Display label for a platform code — falls back to the raw code. */
export function platformDisplayName(code: string): string {
  return PLATFORM_DISPLAY_NAMES[code] ?? code
}
