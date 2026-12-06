import { NextRequest, NextResponse } from 'next/server'
import { getPayloadInstance } from '@/lib/payload-server'
import { nearestZip } from '@/lib/nearest-zip'
import { RateLimiter, enforceLimit } from '@/lib/rate-limit'

/**
 * Nearest ZIP to the visitor's device location, for the "Use my location"
 * button on the near-me listings and the homepage (2026-12-06).
 *
 * The browser sends its point already rounded to 3 decimals (about 100 m), so
 * nothing finer than a block reaches this server or its logs. The ZIP comes
 * from bundled Census ZIP points (lib/nearest-zip.ts), its city and state from
 * the local zip_codes table: no outbound call.
 *
 * Response shape matches /api/geo/zip: { found, zip, city, state, lat, lng },
 * where lat/lng are the ZIP's centre. Always 200 for an answer; found: false
 * means "no US ZIP near that point", a normal result the UI explains.
 */

// Public and unauthenticated, and it touches the 4-connection pool. One call
// per button press, so 30 a minute is far above real use.
const limiter = new RateLimiter(30, 60 * 1000)

// ZIP centres are fixed geography and the url carries the whole question, so
// the edge can answer repeats. Same policy as /api/geo/zip.
const CACHE_CONTROL = 'public, s-maxage=86400, stale-while-revalidate=604800'

export async function GET(req: NextRequest) {
  const blocked = await enforceLimit(req, limiter, 'geo-reverse')
  if (blocked) return blocked

  const lat = Number(req.nextUrl.searchParams.get('lat'))
  const lng = Number(req.nextUrl.searchParams.get('lng'))

  // A rough US box (Hawaii and Alaska to Maine and Puerto Rico). Junk and
  // points far outside it never reach the pool. A missing param is Number(null)
  // = 0, which fails the box too.
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 15 || lat > 72 || lng < -180 || lng > -64) {
    return NextResponse.json({ found: false }, { headers: { 'Cache-Control': CACHE_CONTROL } })
  }

  try {
    const payload = await getPayloadInstance()
    const hit = await nearestZip(lat, lng, (payload.db as any).pool)
    if (!hit) {
      return NextResponse.json({ found: false }, { headers: { 'Cache-Control': CACHE_CONTROL } })
    }
    return NextResponse.json(
      { found: true, zip: hit.zip, city: hit.city, state: hit.state, lat: hit.lat, lng: hit.lng },
      { headers: { 'Cache-Control': CACHE_CONTROL } },
    )
  } catch {
    // A failed lookup must never be cached at the edge as "no ZIP here".
    return NextResponse.json({ error: 'Lookup failed' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
