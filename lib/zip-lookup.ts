/**
 * Offline ZIP code resolution against the zip_codes table (seeded from GeoNames).
 * Used in search-queries.ts as the first-pass resolver before the network geocoder.
 */

export type ZipCentroid = {
  zip: string
  city: string
  state: string
  lat: number
  lng: number
  label: string
}

/**
 * Resolve a 5-digit ZIP to its GeoNames centroid via the local zip_codes table.
 * Returns null if the ZIP is not in the dataset (fall back to geocoder).
 */
export async function lookupZip(zip: string, pool: any): Promise<ZipCentroid | null> {
  if (!/^\d{5}$/.test(zip)) return null
  try {
    const res = await pool.query(
      `SELECT zip, city, state, lat, lng FROM zip_codes WHERE zip = $1 LIMIT 1`,
      [zip],
    )
    if (!res.rows.length) return null
    const r = res.rows[0]
    return {
      zip: String(r.zip),
      city: String(r.city),
      state: String(r.state),
      lat: Number(r.lat),
      lng: Number(r.lng),
      label: `${r.zip}, ${r.city}, ${r.state}`,
    }
  } catch {
    return null
  }
}

/**
 * How far away the nearest ZIP centre may be before a point counts as "not
 * near any US ZIP" (abroad, at sea). 99.8% of clinics sit within 25 miles of
 * their own ZIP centre (NEAR_ME_ZIP_REACH_MILES), so a real US location is
 * always well inside this.
 */
const NEAREST_ZIP_MAX_MILES = 25

/**
 * The ZIP whose centre is nearest a point, for the "Use my location" button
 * (2026-12-06). Null when no ZIP centre is within NEAREST_ZIP_MAX_MILES.
 *
 * Unlike lookupZip this THROWS on a database error, so the route can tell
 * "there is no ZIP here" (a stable answer, safe to cache) from "the lookup
 * failed" (must not be cached).
 *
 * Skips the 511 military APO/FPO rows (blank state): their coordinates are
 * parked on real places (34040 "APO AA" sits on San Juan), so they would name
 * a ZIP nobody lives in.
 *
 * zip_codes has no lat/lng index: this is a seq scan of 41k small rows, 19 to 73 ms
 * on staging (2026-12-06), once per button press and edge-cached by url. No index is added, since db-push drops any index the
 * Payload schema does not declare.
 *
 * Nearest CENTRE, not the ZIP area the point is in (we have no ZIP shapes). In
 * dense downtowns that can name a single-building ZIP: Times Square gives 10112
 * (0.29 mi) over 10036 (0.37 mi). Distances are unaffected, they are measured
 * from the device point.
 */
export async function nearestZip(lat: number, lng: number, pool: any): Promise<ZipCentroid | null> {
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180))
  const dLat = NEAREST_ZIP_MAX_MILES / 69
  const dLng = NEAREST_ZIP_MAX_MILES / (69 * cosLat)
  const res = await pool.query(
    `SELECT zip, city, state, lat, lng FROM zip_codes
      WHERE lat BETWEEN $1 AND $2 AND lng BETWEEN $3 AND $4
        AND state <> ''
      ORDER BY (lat - $5) ^ 2 + ((lng - $6) * $7) ^ 2
      LIMIT 1`,
    [lat - dLat, lat + dLat, lng - dLng, lng + dLng, lat, lng, cosLat],
  )
  if (!res.rows.length) return null
  const r = res.rows[0]
  // The box corners reach ~35 miles; trim to a true 25-mile circle.
  const miles = 69 * Math.hypot(Number(r.lat) - lat, (Number(r.lng) - lng) * cosLat)
  if (miles > NEAREST_ZIP_MAX_MILES) return null
  return {
    zip: String(r.zip),
    city: String(r.city),
    state: String(r.state),
    lat: Number(r.lat),
    lng: Number(r.lng),
    label: `${r.zip}, ${r.city}, ${r.state}`,
  }
}

/**
 * Prefix-match on ZIP digits: returns up to `limit` ZIPs whose code starts
 * with the given prefix. Used by the /api/search/suggest endpoint.
 */
export async function suggestZips(
  prefix: string,
  pool: any,
  limit = 5,
): Promise<{ zip: string; city: string; state: string }[]> {
  if (!prefix || !/^\d+$/.test(prefix)) return []
  try {
    const res = await pool.query(
      `SELECT zip, city, state FROM zip_codes
       WHERE zip LIKE $1
       ORDER BY zip
       LIMIT $2`,
      [`${prefix}%`, limit],
    )
    return res.rows.map((r: any) => ({
      zip: String(r.zip),
      city: String(r.city),
      state: String(r.state),
    }))
  } catch {
    return []
  }
}
