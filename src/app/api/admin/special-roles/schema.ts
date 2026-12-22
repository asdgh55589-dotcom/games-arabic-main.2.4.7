import { z } from 'zod'

/**
 * Batch 6 validation for the admin special-roles cluster.
 * Contract preserved from the pre-zod handlers:
 * - POST: key/name/nameEn are required strings (nameEn may be '' — the
 *   admin UI sends it empty); icon/color/description are optional and
 *   null/''/missing fall back to the handler defaults (Star/#6b7280/'').
 * - PUT: partial update — every field optional, absent fields are left
 *   untouched by Prisma (undefined), empty strings are stored as-is.
 * - Unknown fields are stripped/ignored, as before.
 * Only previously-500 payloads change: wrong types, missing required
 * fields, oversized strings and malformed JSON now return 422.
 */
export const specialRoleCreateSchema = z.object({
  key: z.string().min(1).max(100),
  name: z.string().min(1).max(200),
  nameEn: z.string().max(200),
  icon: z.string().max(100).nullish(),
  color: z.string().max(50).nullish(),
  description: z.string().max(2000).nullish(),
})

export const specialRoleUpdateSchema = z.object({
  name: z.string().max(200).optional(),
  nameEn: z.string().max(200).optional(),
  icon: z.string().max(100).optional(),
  color: z.string().max(50).optional(),
  description: z.string().max(2000).optional(),
  isActive: z.boolean().optional(),
})
