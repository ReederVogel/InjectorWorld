'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

/**
 * Visitor ZIP + coordinates for the near-me listing (2026-09-10).
 *
 * Used by exactly three listings -- /brands/<brand>, /services/<service> and
 * /clinics -- where the visitor has chosen no location. On a state or city page
 * they HAVE chosen one, and overriding that with their IP would be wrong, so
 * those pages never call this. See docs/ZIP-NEAR-ME-LISTING-2026-09-10.md.
 *
 * Resolution order, first that works wins:
 *   1. localStorage -- synchronous, no network, no wait for a repeat visitor.
 *   2. GET /api/geo/ip -- one request, given up on after RESOLVE_TIMEOUT_MS.
 *   3. nothing: the page keeps its national fallback list.
 * A press of "Use my location" (locate, 2026-12-06) or a typed ZIP (setZip)
 * replaces whatever these found and is saved for step 1 next time.
 *
 * The ZIP never enters the URL and nothing here navigates. All of this is
 * post-hydration, so the served HTML is unchanged and a crawler (which has no
 * IP geo anyway) sees the same national list it saw before.
 */

export type NearMeStatus =
  /**
   * Server render and the first client render, before any resolution has run.
   *
   * This value exists so the served HTML and the first client render agree:
   * both show the real fallback list. Starting at 'resolving' would put the
   * loading skeleton into the server-rendered HTML, which is exactly what the
   * fallback-list rule forbids, and would make the first client render
   * disagree with the markup it is hydrating.
   */
  | 'idle'
  /** Waiting on /api/geo/ip. The listings show a skeleton in this state. */
  | 'resolving'
  /** A ZIP and coordinates are available. */
  | 'ready'
  /** Nothing could be resolved (non-US, VPN, blocked, timed out). */
  | 'none'

export type NearMeSource = 'saved' | 'ip' | 'gps' | 'none'

/** How a "Use my location" press ended (2026-12-06). */
export type LocateResult =
  /** Located; the listing moves to the device point and its ZIP. */
  | 'ok'
  /** The visitor blocked or dismissed the browser's prompt. */
  | 'denied'
  /** No fix in time, no geolocation, or the ZIP lookup failed. */
  | 'unavailable'
  /** Located, but no US ZIP is near that point. */
  | 'outside'

export type NearMePlace = {
  zip: string
  city: string | null
  stateCode: string | null
  lat: number
  lng: number
}

export type NearMeState = {
  status: NearMeStatus
  zip: string | null
  city: string | null
  stateCode: string | null
  lat: number | null
  lng: number | null
  source: NearMeSource
  /** Resolves false when the ZIP is not in the dataset; state is left alone. */
  setZip: (zip: string) => Promise<boolean>
  /** Device location from a click. State is left alone unless it returns 'ok'. */
  locate: () => Promise<LocateResult>
  clear: () => void
}

const STORAGE_KEY = 'iw:near-me'

/**
 * A visitor on a slow connection must never be left looking at a skeleton. Past
 * this, give up on geo and show the fallback list, which is a complete, useful
 * page in its own right.
 */
const RESOLVE_TIMEOUT_MS = 1200

/**
 * Runs before paint on the client and degrades to useEffect on the server,
 * where useLayoutEffect warns and does nothing. Before-paint matters: a
 * returning visitor's saved ZIP is read here, and reading it after paint is
 * what would make the skeleton flash for someone who should never see it.
 */
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * Every read and write is wrapped: private mode, blocked site data and a few
 * embedded webviews all throw on access, and the page must render correctly
 * with no stored value rather than break.
 *
 * Exported for the homepage (FeaturedClinicsSection, HeroSearch), so a place
 * the visitor chose on any page is the place every page uses.
 */
export function readSavedNearMe(): NearMePlace | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<NearMePlace>
    if (typeof parsed?.zip !== 'string' || !/^\d{5}$/.test(parsed.zip)) return null
    if (!isFiniteNumber(parsed.lat) || !isFiniteNumber(parsed.lng)) return null
    return {
      zip: parsed.zip,
      city: typeof parsed.city === 'string' ? parsed.city : null,
      stateCode: typeof parsed.stateCode === 'string' ? parsed.stateCode : null,
      lat: parsed.lat,
      lng: parsed.lng,
    }
  } catch {
    return null
  }
}

function writeSaved(place: NearMePlace) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(place))
  } catch {
    /* storage unavailable: the ZIP still applies for this page view */
  }
}

function clearSaved() {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* nothing to do */
  }
}

type ZipCentre = { lat: number; lng: number; city: string | null; stateCode: string | null }

/**
 * The geo request NearMeBoot started during HTML parse, if any. Taken once:
 * a second mount (a remount, React's dev double-run) asks the network itself
 * rather than reusing an answer another instance already consumed.
 */
function takeEarlyGeo(): Promise<any> | null {
  try {
    const w = window as unknown as { __iwNearMeGeo?: Promise<any> }
    const p = w.__iwNearMeGeo ?? null
    delete w.__iwNearMeGeo
    return p
  } catch {
    return null
  }
}

/** The `centre` block /api/geo/ip adds when asked with ?centre=1. */
function readCentre(data: any): ZipCentre | null {
  const c = data?.centre
  if (!c || !isFiniteNumber(c.lat) || !isFiniteNumber(c.lng)) return null
  return {
    lat: c.lat,
    lng: c.lng,
    city: typeof c.city === 'string' ? c.city : null,
    stateCode: typeof c.state === 'string' ? c.state : null,
  }
}

/**
 * The centre of a ZIP from our own zip_codes table, via /api/geo/zip. Null for
 * an unknown ZIP, a network failure or an abort; callers decide the fallback.
 */
async function fetchZipCentre(zip: string, signal?: AbortSignal): Promise<ZipCentre | null> {
  try {
    const res = await fetch(`/api/geo/zip?zip=${encodeURIComponent(zip)}`, { signal })
    if (!res.ok) return null
    const data = (await res.json()) as any
    if (!data?.found || !isFiniteNumber(data.lat) || !isFiniteNumber(data.lng)) return null
    return {
      lat: data.lat,
      lng: data.lng,
      city: typeof data.city === 'string' ? data.city : null,
      stateCode: typeof data.state === 'string' ? data.state : null,
    }
  } catch {
    return null
  }
}

/**
 * Device location -> the nearest ZIP, for the "Use my location" button
 * (2026-12-06, founder call).
 *
 * Only ever called from a click. The browser's permission prompt is never
 * shown on page load: a visitor who blocks it can never be asked again, so the
 * one chance is the moment they ask for it.
 *
 * The saved place keeps the DEVICE point, not the ZIP centre, so distances on
 * the cards are measured from where the visitor is (founder call: the GPS
 * point when the visitor allowed it; a typed ZIP or the IP still measure from
 * the ZIP centre). Rounded to 3 decimals, about 100 m: finer than the 0.1 mile
 * a card prints, coarse enough that a home address never lands in a request
 * url or log. Saved exactly like a typed ZIP, so it stays until the visitor
 * changes or clears it, and NearMeBoot uses it on the next visit.
 */
export async function locateVisitor(): Promise<{ result: LocateResult; place: NearMePlace | null }> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return { result: 'unavailable', place: null }

  let coords: GeolocationCoordinates
  try {
    coords = (
      await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 5 * 60 * 1000,
        }),
      )
    ).coords
  } catch (err) {
    // 1 = PERMISSION_DENIED (blocked, or the prompt dismissed); 2 and 3 = no fix, timed out.
    return { result: (err as GeolocationPositionError)?.code === 1 ? 'denied' : 'unavailable', place: null }
  }

  const lat = Number(coords.latitude.toFixed(3))
  const lng = Number(coords.longitude.toFixed(3))
  let data: any = null
  try {
    const res = await fetch(`/api/geo/reverse?lat=${lat}&lng=${lng}`)
    data = res.ok ? await res.json() : null
  } catch {
    /* network failure: reported as unavailable below */
  }
  if (!data) return { result: 'unavailable', place: null }
  if (!data.found || typeof data.zip !== 'string' || !/^\d{5}$/.test(data.zip)) return { result: 'outside', place: null }

  const place: NearMePlace = {
    zip: data.zip,
    city: typeof data.city === 'string' ? data.city : null,
    stateCode: typeof data.state === 'string' ? data.state : null,
    lat,
    lng,
  }
  writeSaved(place)
  return { result: 'ok', place }
}

/**
 * Whether to offer "Use my location": the browser has geolocation and has not
 * blocked it for this site. False in the served HTML and the first client
 * render (decided after mount), so hydration always matches. `recheck` hides
 * the button once a press ends in a block, since it could only fail again.
 */
export function useCanLocate(enabled = true): { canLocate: boolean; recheck: () => void } {
  const [canLocate, setCanLocate] = useState(false)

  const recheck = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return setCanLocate(false)
    // Older Safari has no Permissions API: offer the button and let the click decide.
    if (!navigator.permissions?.query) return setCanLocate(true)
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((s) => setCanLocate(s.state !== 'denied'))
      .catch(() => setCanLocate(true))
  }, [])

  useEffect(() => {
    if (enabled) recheck()
  }, [enabled, recheck])

  return { canLocate: enabled && canLocate, recheck }
}

export function useNearMe(): NearMeState {
  const [status, setStatus] = useState<NearMeStatus>('idle')
  const [place, setPlace] = useState<NearMePlace | null>(null)
  const [source, setSource] = useState<NearMeSource>('none')

  // Set once the visitor picks a ZIP by hand, so a late-arriving IP answer
  // cannot overwrite a choice they made while it was in flight.
  const overriddenRef = useRef(false)

  useIsomorphicLayoutEffect(() => {
    const saved = readSavedNearMe()
    if (saved) {
      setPlace(saved)
      setSource('saved')
      setStatus('ready')
      return
    }

    setStatus('resolving')

    const controller = new AbortController()
    // The IP's own answer, kept in case the ZIP-centre lookup is slow.
    let ipPlace: NearMePlace | null = null
    let settled = false
    // Set on unmount (and on React's dev double-run), so a request aborted by
    // cleanup cannot write 'none' over the run that replaced it.
    let cancelled = false
    let timer = 0

    function settle(next: NearMePlace | null) {
      if (settled || cancelled || overriddenRef.current) return
      settled = true
      window.clearTimeout(timer)
      if (next) {
        setPlace(next)
        setSource('ip')
        setStatus('ready')
      } else {
        setStatus('none')
      }
    }

    timer = window.setTimeout(() => {
      controller.abort()
      // Out of time. If the IP answered but the ZIP centre did not, the IP's
      // point is still the visitor's area, and a local list beats none.
      settle(ipPlace)
    }, RESOLVE_TIMEOUT_MS)

    void (async () => {
      try {
        // One request: the IP's ZIP and that ZIP's centre together (?centre=1),
        // ideally already in flight since HTML parse (NearMeBoot).
        const early = takeEarlyGeo()
        const data: any = early
          ? await early
          : await fetch('/api/geo/ip?centre=1', { signal: controller.signal }).then((r) =>
              r.ok ? r.json() : null,
            )
        if (!isFiniteNumber(data?.lat) || !isFiniteNumber(data?.lng) || typeof data?.zip !== 'string' || !data.zip) {
          // Coordinates without a ZIP cannot label the heading, and the heading
          // is half of what makes this feature readable. Treat as unresolved.
          settle(null)
          return
        }
        // Belt and braces with the country check in /api/geo/ip: never derive a
        // ZIP by cutting digits off something that is not one. A value that is
        // not exactly five digits means we do not know the visitor's ZIP, and
        // the page falls back to the national list with the Set your ZIP
        // control. See docs/LISTING-FIX-PLAN-2026-09-19.md TASK 2.
        const zip = String(data.zip)
        if (!/^\d{5}$/.test(zip)) {
          settle(null)
          return
        }
        ipPlace = {
          zip,
          city: typeof data.city === 'string' ? data.city : null,
          stateCode: typeof data.stateCode === 'string' ? data.stateCode : null,
          lat: data.lat,
          lng: data.lng,
        }

        /**
         * Measure from the centre of the ZIP the heading names, not from the
         * IP's own point (2026-09-12).
         *
         * The IP point is wherever the geo provider pins that address block. It
         * is not the visitor and it is not the ZIP, so distances measured from
         * it cannot be checked against anything the page shows. Founder checked
         * them on the map and they were off: a VPN exit in Houston produced
         * Mosaic Dermatology 0.2 mi and Westlake Dermatology 0.3 mi, which only
         * reproduce from the point 29.73,-95.41 (the IP point, rounded). From the
         * 77098 centre Westlake is 0.6 mi.
         *
         * The centre is also what the manual "Change" path already uses, so
         * both ways into the listing now measure from the same kind of point.
         */
        const centre = readCentre(data) ?? (await fetchZipCentre(zip, controller.signal))
        settle(
          centre
            ? {
                zip,
                city: centre.city ?? ipPlace.city,
                stateCode: centre.stateCode ?? ipPlace.stateCode,
                lat: centre.lat,
                lng: centre.lng,
              }
            : ipPlace,
        )
      } catch {
        settle(ipPlace)
      }
    })()

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [])

  const setZip = useCallback(async (zip: string): Promise<boolean> => {
    const clean = zip.trim()
    if (!/^\d{5}$/.test(clean)) return false

    const centre = await fetchZipCentre(clean)
    if (!centre) return false

    const next: NearMePlace = {
      zip: clean,
      city: centre.city,
      stateCode: centre.stateCode,
      lat: centre.lat,
      lng: centre.lng,
    }
    overriddenRef.current = true
    writeSaved(next)
    setPlace(next)
    setSource('saved')
    setStatus('ready')
    return true
  }, [])

  const locate = useCallback(async (): Promise<LocateResult> => {
    const { result, place: next } = await locateVisitor()
    if (next) {
      // Same as a typed ZIP: a late IP answer must not overwrite it.
      overriddenRef.current = true
      setPlace(next)
      setSource('gps')
      setStatus('ready')
    }
    return result
  }, [])

  const clear = useCallback(() => {
    clearSaved()
    overriddenRef.current = true
    setPlace(null)
    setSource('none')
    setStatus('none')
  }, [])

  return {
    status,
    zip: place?.zip ?? null,
    city: place?.city ?? null,
    stateCode: place?.stateCode ?? null,
    lat: place?.lat ?? null,
    lng: place?.lng ?? null,
    source,
    setZip,
    locate,
    clear,
  }
}
