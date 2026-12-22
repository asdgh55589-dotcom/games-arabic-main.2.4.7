import { type NextRequest, NextResponse } from 'next/server'
import { isSessionActive } from '@/lib/session-ledger'

// GET /api/auth/ledger-check — internal liveness check called by the proxy.
// Batch 7: the ledger token is accepted ONLY from the httpOnly
// ga_session_ledger cookie header, never from a URL query parameter
// (query strings land in platform/access logs). The proxy already sends
// exactly that single cookie, so behavior is unchanged for the sole caller.
export async function GET(req: NextRequest) {
  const token = req.cookies.get('ga_session_ledger')?.value || ''
  if (!token) return NextResponse.json({ active: false })
  const active = await isSessionActive(token)
  return NextResponse.json({ active })
}
