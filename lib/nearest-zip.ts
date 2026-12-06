import type { ZipCentroid } from './zip-lookup'
import { ZCTA_POINTS } from './zcta-points'

/**
 * The visitor's ZIP from their device location, for the "Use my location"
 * button (2026-12-06). Only /api/geo/reverse imports this, so the 33k-point
 * table below loads in that route alone, on its first call.
 *
 * Why not simply the nearest zip_codes centre (the first version): GeoNames
 * also lists PO Box and single-building ZIPs, and their centres sit right in
 * town. Katy, TX gave 77491 (PO boxes); Times Square gave 10112 (Rockefeller
 * Center) and "No clinics in 10112". The Census ZCTA points in zcta-points.ts
 * leave both kinds out, and each point lies inside its own ZIP area.
 */

/** Farther than this from every ZIP point counts as outside the US (abroad, at sea). */
const MAX_MILES = 25

/** Nearest points checked against zip_codes for a city/state label. */
const CANDIDATES = 5

let table: { zips: string[]; lat: Float64Array; lng: Float64Array } | null = null

function points() {
  if (table) return table
  const lines = ZCTA_POINTS.trim().split('\n')
  const zips: string[] = []
  const lat = new Float64Array(lines.length)
  const lng = new Float64Array(lines.length)
  for (const line of lines) {
    const [zip, a, b] = line.split(',')
    lat[zips.length] = Number(a)
    lng[zips.length] = Number(b)
    zips.push(zip)
  }
  table = { zips, lat, lng }
  return table
}

/**
 * Nearest real ZIP to a point, with its city and state from zip_codes (and
 * that table's centre as lat/lng, the same shape /api/geo/zip returns). Null
 * when no ZIP point is within MAX_MILES, or none of the nearest few is in
 * zip_codes (Puerto Rico: Census has its ZIPs, our data and clinics do not).
 *
 * THROWS on a database error, so the route can tell "there is no ZIP here"
 * (safe to cache) from "the lookup failed" (must not be cached).
 */
export async function nearestZip(lat: number, lng: number, pool: any): Promise<ZipCentroid | null> {
  const t = points()
  const cosLat = Math.cos((lat * Math.PI) / 180)
  const maxDeg = MAX_MILES / 69
  const near: { zip: string; miles: number }[] = []
  for (let i = 0; i < t.zips.length; i++) {
    const dLat = t.lat[i] - lat
    if (dLat > maxDeg || dLat < -maxDeg) continue
    const miles = 69 * Math.hypot(dLat, (t.lng[i] - lng) * cosLat)
    if (miles <= MAX_MILES) near.push({ zip: t.zips[i], miles })
  }
  if (!near.length) return null
  near.sort((a, b) => a.miles - b.miles)
  const picks = near.slice(0, CANDIDATES).map((n) => n.zip)

  // Unique index on zip. Blank-state rows are military APO/FPO entries.
  const res = await pool.query(
    `SELECT zip, city, state, lat, lng FROM zip_codes WHERE zip = ANY($1::text[]) AND state <> ''`,
    [picks],
  )
  const byZip = new Map<string, any>(res.rows.map((r: any) => [String(r.zip), r]))
  const zip = picks.find((z) => byZip.has(z))
  if (!zip) return null
  const r = byZip.get(zip)
  return {
    zip,
    city: String(r.city),
    state: String(r.state),
    lat: Number(r.lat),
    lng: Number(r.lng),
    label: `${zip}, ${r.city}, ${r.state}`,
  }
}
