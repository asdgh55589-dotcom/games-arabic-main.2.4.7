/**
 * Faithful in-memory stand-in for the Prisma ModComment delegate shapes the
 * comments repository issues: where (equality / null / in / lt / gt / OR /
 * AND / nested relation), orderBy arrays, skip/take, count and groupBy.
 * Records query count and rows returned so perf tests can assert bounded
 * transfer instead of trusting call shapes. Test-only; not a suite.
 */

export type FakeCommentRow = Record<string, any>

export interface FakeCommentStats {
  queries: number
  rowsReturned: number
  calls: { method: string; args: any }[]
}

const OPERATORS = new Set(['in', 'notIn', 'lt', 'gt', 'lte', 'gte', 'not', 'equals', 'contains'])

function timeOf(v: any): any {
  return v instanceof Date ? v.getTime() : v
}

function scalarEquals(a: any, b: any): boolean {
  return timeOf(a) === timeOf(b)
}

function compare(a: any, b: any): number {
  const x = timeOf(a)
  const y = timeOf(b)
  if (x === y) return 0
  if (x === null || x === undefined) return -1
  if (y === null || y === undefined) return 1
  return x < y ? -1 : 1
}

function matchesField(value: any, condition: any): boolean {
  if (condition === null) return value === null || value === undefined
  if (condition instanceof Date || typeof condition !== 'object') {
    return scalarEquals(value, condition)
  }
  const keys = Object.keys(condition)
  if (keys.length > 0 && keys.every((k) => OPERATORS.has(k) || k === 'mode')) {
    for (const [op, operand] of Object.entries(condition)) {
      if (op === 'mode') continue
      if (op === 'in' && !(operand as any[]).some((o) => scalarEquals(value, o))) return false
      if (op === 'notIn' && (operand as any[]).some((o) => scalarEquals(value, o))) return false
      if (op === 'lt' && !(compare(value, operand) < 0)) return false
      if (op === 'gt' && !(compare(value, operand) > 0)) return false
      if (op === 'lte' && !(compare(value, operand) <= 0)) return false
      if (op === 'gte' && !(compare(value, operand) >= 0)) return false
      if (op === 'equals' && !scalarEquals(value, operand)) return false
      if (op === 'not' && scalarEquals(value, operand)) return false
      if (
        op === 'contains' &&
        !String(value ?? '')
          .toLowerCase()
          .includes(String(operand).toLowerCase())
      )
        return false
    }
    return true
  }
  // nested relation filter, e.g. { mod: { authorId } }
  return matchesWhere(value ?? {}, condition)
}

export function matchesWhere(row: FakeCommentRow, where: any): boolean {
  if (!where) return true
  for (const [key, condition] of Object.entries(where)) {
    if (key === 'OR') {
      const branches = Array.isArray(condition) ? condition : [condition]
      if (!branches.some((b) => matchesWhere(row, b))) return false
    } else if (key === 'AND') {
      const branches = Array.isArray(condition) ? condition : [condition]
      if (!branches.every((b) => matchesWhere(row, b))) return false
    } else if (key === 'NOT') {
      const branches = Array.isArray(condition) ? condition : [condition]
      if (branches.some((b) => matchesWhere(row, b))) return false
    } else if (!matchesField(row[key], condition)) {
      return false
    }
  }
  return true
}

function applyOrder(rows: FakeCommentRow[], orderBy: any): FakeCommentRow[] {
  if (!orderBy) return rows
  const specs = Array.isArray(orderBy) ? orderBy : [orderBy]
  const keys = specs.flatMap((s) => Object.entries(s)) as [string, string][]
  return [...rows].sort((a, b) => {
    for (const [field, dir] of keys) {
      const cmp = compare(a[field], b[field])
      if (cmp !== 0) return dir === 'desc' ? -cmp : cmp
    }
    return 0
  })
}

export function createFakeCommentTable(input: FakeCommentRow[], opts: { modId?: string } = {}) {
  const rows = input.map((r) => ({
    modId: opts.modId ?? 'mod-1',
    userId: null,
    guestName: 'زائر',
    guestAvatar: null,
    parentId: null,
    text: '',
    likes: 0,
    dislikes: 0,
    isPinned: false,
    isEdited: false,
    isHidden: false,
    depth: 0,
    rating: null,
    user: null,
    ...r,
  }))
  const stats: FakeCommentStats = { queries: 0, rowsReturned: 0, calls: [] }

  function record(method: string, args: any, returned: number) {
    stats.queries += 1
    stats.rowsReturned += returned
    stats.calls.push({ method, args })
  }

  return {
    rows,
    stats,
    findMany: async (args: any = {}) => {
      let out = applyOrder(
        rows.filter((r) => matchesWhere(r, args.where)),
        args.orderBy,
      )
      if (args.skip) out = out.slice(args.skip)
      if (args.take !== undefined) out = out.slice(0, args.take)
      record('findMany', args, out.length)
      return out
    },
    findFirst: async (args: any = {}) => {
      const out = applyOrder(
        rows.filter((r) => matchesWhere(r, args.where)),
        args.orderBy,
      )
      const first = out[0] ?? null
      record('findFirst', args, first ? 1 : 0)
      return first
    },
    count: async (args: any = {}) => {
      const n = rows.filter((r) => matchesWhere(r, args.where)).length
      record('count', args, 0)
      return n
    },
    groupBy: async (args: any = {}) => {
      const by: string[] = Array.isArray(args.by) ? args.by : [args.by]
      const groups = new Map<string, FakeCommentRow>()
      for (const r of rows.filter((row) => matchesWhere(row, args.where))) {
        const key = by.map((f) => String(r[f])).join('|')
        const existing = groups.get(key)
        if (existing) existing._count._all += 1
        else {
          const group: FakeCommentRow = { _count: { _all: 1 } }
          for (const f of by) group[f] = r[f]
          groups.set(key, group)
        }
      }
      const out = [...groups.values()]
      record('groupBy', args, out.length)
      return out
    },
  }
}
