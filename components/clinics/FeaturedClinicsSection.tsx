'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { DirectoryClinicCard } from '@/components/shared/DirectoryClinicCard'
import {
  locateVisitor,
  readSavedNearMe,
  useCanLocate,
  type LocateResult,
} from '@/components/shared/useNearMe'
import { WIDE_CARD_SIZES } from '@/lib/card-sizes'
import type { TopClinicRow } from '@/lib/home-queries'

type ClinicCardData = TopClinicRow & { distanceMiles?: number }

type Where = { lat: number; lng: number; label: string | null }

/** Shown under the heading when "Use my location" did not work. The list is left as it was. */
const LOCATE_ERRORS: Record<Exclude<LocateResult, 'ok'>, string> = {
  denied: 'Location was not shared.',
  unavailable: 'We could not get your location.',
  outside: 'We could not find a US ZIP near your location.',
}

/**
 * Turns a geo-IP result into a human label, e.g. "Houston, TX 77098".
 * Returns null when there isn't enough to name a place, so the caller falls
 * back to the generic heading instead of showing a half-empty location.
 */
function placeLabel(geo: { city?: unknown; stateCode?: unknown; zip?: unknown }): string | null {
  const city = typeof geo.city === 'string' && geo.city ? geo.city : null
  const stateCode = typeof geo.stateCode === 'string' && geo.stateCode ? geo.stateCode : null
  const zip = typeof geo.zip === 'string' && geo.zip ? geo.zip : null
  if (!city) return null
  const cityState = stateCode ? `${city}, ${stateCode}` : city
  return zip ? `${cityState} ${zip}` : cityState
}

/** The clinics nearest a point, or null when there are none or the request failed. */
async function fetchNearby(where: Where): Promise<ClinicCardData[] | null> {
  const data = await fetch(`/api/home/nearby-clinics?lat=${where.lat}&lng=${where.lng}`).then((r) => r.json())
  return Array.isArray(data?.clinics) && data.clinics.length > 0 ? data.clinics : null
}

export function FeaturedClinicsSection({ fallback }: { fallback: TopClinicRow[] }) {
  const [clinics, setClinics] = useState<ClinicCardData[]>(fallback)
  const [isNearby, setIsNearby] = useState(false)
  const [place, setPlace] = useState<string | null>(null)
  const { canLocate, recheck } = useCanLocate()
  const [locating, setLocating] = useState(false)
  const [locateError, setLocateError] = useState<string | null>(null)
  const locatedRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    // A place the visitor chose (a typed ZIP or "Use my location", here or on a
    // listing) wins over the IP guess, so every page agrees on where they are.
    const saved = readSavedNearMe()
    const where: Promise<Where | null> = saved
      ? Promise.resolve({ lat: saved.lat, lng: saved.lng, label: placeLabel(saved) })
      : fetch('/api/geo/ip?centre=1')
          .then((r) => r.json())
          .then((geo) => {
            if (geo.lat == null || geo.lng == null) return null
            // Measured from the centre of the ZIP the heading names, same as the
            // listings (2026-09-12). The raw IP point when there is no US ZIP.
            const c = geo.centre
            const fromCentre = c && Number.isFinite(c.lat) && Number.isFinite(c.lng)
            return { lat: fromCentre ? c.lat : geo.lat, lng: fromCentre ? c.lng : geo.lng, label: placeLabel(geo) }
          })
    where
      .then((w) => (cancelled || !w ? null : fetchNearby(w).then((rows) => (rows ? { rows, label: w.label } : null))))
      .then((res) => {
        if (cancelled || !res || locatedRef.current) return
        setClinics(res.rows)
        setIsNearby(true)
        setPlace(res.label)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  async function locateMe() {
    if (locating) return
    setLocating(true)
    setLocateError(null)
    try {
      const { result, place: located } = await locateVisitor()
      if (result !== 'ok' || !located) {
        setLocateError(LOCATE_ERRORS[result === 'ok' ? 'unavailable' : result])
        if (result === 'denied') recheck()
        return
      }
      const label = placeLabel(located)
      const rows = await fetchNearby({ lat: located.lat, lng: located.lng, label })
      if (!rows) {
        setLocateError('No clinics found near your location.')
        return
      }
      // A slow IP answer from the mount effect must not replace this list.
      locatedRef.current = true
      setClinics(rows)
      setIsNearby(true)
      setPlace(label)
    } catch {
      setLocateError('We could not get your location.')
    } finally {
      setLocating(false)
    }
  }

  if (clinics.length === 0) return null

  return (
    <section className="section-pad bg-surface-warm border-y border-border">
      <div className="max-canvas">
        {/* Heading owns its own line; the subtitle row carries the "View all"
            link beside it, so the link never crowds the headline on mobile. */}
        <div className="mb-8">
          <h2 className="font-serif text-h2-m md:text-h2 text-ink-primary">
            {isNearby ? (place ? `Clinics near ${place}` : 'Clinics near you') : 'Featured Clinics'}
          </h2>
          <div className="mt-1 flex items-center justify-between gap-4">
            <p className="text-overline uppercase tracking-widest font-semibold text-ink-secondary">
              {isNearby ? 'Based on your location' : 'Top aesthetic clinics'}
            </p>
            <Link
              href="/clinics"
              className="text-body-sm md:text-body-lg text-brand-accent font-semibold hover:underline flex items-center gap-1.5 flex-shrink-0"
            >
              View all clinics
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </Link>
          </div>
          {/* "Use my location" (2026-12-06): the browser prompt appears on this
              click, never on page load. Ink, not mint: the link above is the accent. */}
          {canLocate && (
            <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <button
                type="button"
                onClick={locateMe}
                disabled={locating}
                className="py-0.5 text-body-sm font-medium text-ink-secondary hover:text-ink-primary hover:underline disabled:opacity-60"
              >
                {locating ? 'Locating...' : 'Use my location'}
              </button>
              {locateError && (
                <p className="text-body-sm text-state-error" role="status">
                  {locateError}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-5">
          {clinics.map((c) => (
            <DirectoryClinicCard key={c.id} c={c} dist={isNearby ? c.distanceMiles ?? null : null} sizes={WIDE_CARD_SIZES} />
          ))}
        </div>
      </div>
    </section>
  )
}
