/**
 * Client-side helpers for the omnibox (Phase 13).
 *
 * Thin fetch wrappers around /api/search and /api/search/suggest, shared by the
 * homepage Hero and the header search bar so debounced calls + shapes stay
 * consistent. All failures resolve to empty (never throw into the UI).
 */

import { NEAR_ME_PHRASES } from './search-synonyms'

export type Suggestion = {
  type: 'service' | 'brand' | 'location' | 'clinic' | 'zip'
  label: string
  sublabel?: string
  /** Where selecting this suggestion navigates. */
  href: string
}

/**
 * Brand/Treatment suggestions are search modifiers, not a distinct page to jump
 * to -- picking one should run a search (like the "Popular" pills do), not
 * navigate to the brand/service hub page. Provider/Clinic/Location/ZIP
 * suggestions each have their own real destination page, so those still
 * navigate via `suggestion.href` directly.
 */
export function isSearchModifierSuggestion(type: Suggestion['type']): boolean {
  return type === 'service' || type === 'brand'
}

export async function fetchSuggest(
  q: string,
  signal?: AbortSignal,
  type?: 'service' | 'location' | 'all',
): Promise<Suggestion[]> {
  const term = q.trim()
  if (term.length < 2) return []
  try {
    const p = new URLSearchParams({ q: term })
    if (type && type !== 'all') p.set('type', type)
    const res = await fetch(`/api/search/suggest?${p.toString()}`, { signal })
    if (!res.ok) return []
    const data = await res.json()
    return Array.isArray(data.suggestions) ? data.suggestions : []
  } catch {
    return []
  }
}

export type ApiSearchResults = {
  providers: any[]
  clinics: any[]
  providerTotal: number
  clinicTotal: number
  serviceLabel?: string
  brandLabel?: string
  locationLabel?: string
  center?: { lat: number; lng: number } | null
}

export async function fetchSearchResults(
  opts: { q?: string; location?: string; at?: string; lat?: number; lng?: number; limit?: number; geo?: boolean },
  signal?: AbortSignal,
): Promise<ApiSearchResults | null> {
  const p = new URLSearchParams()
  if (opts.q) p.set('q', opts.q)
  if (opts.location) p.set('location', opts.location)
  if (opts.at) p.set('at', opts.at)
  if (opts.lat != null) p.set('lat', String(opts.lat))
  if (opts.lng != null) p.set('lng', String(opts.lng))
  if (opts.limit) p.set('limit', String(opts.limit))
  if (opts.geo) p.set('geo', '1')
  try {
    const res = await fetch(`/api/search?${p.toString()}`, { signal })
    if (!res.ok) return null
    return (await res.json()) as ApiSearchResults
  } catch {
    return null
  }
}

/** Build the /search URL for a single free-text omnibox submit. */
export function searchHref(q: string): string {
  const term = q.trim()
  return term ? `/search?q=${encodeURIComponent(term)}` : '/search'
}

/**
 * Build the /search URL for the two-field (what + where) hero search. `at` is
 * the saved place's point (see withSavedPlace), sent only with its own ZIP.
 */
export function searchHrefTwoField(what: string, where: string, at?: string): string {
  const p = new URLSearchParams()
  if (what.trim()) p.set('q', what.trim())
  if (where.trim()) p.set('location', where.trim())
  if (at && where.trim()) p.set('at', at)
  const qs = p.toString()
  return qs ? `/search?${qs}` : '/search'
}

/** A place the visitor chose, as saved in `iw:near-me` (NearMePlace in useNearMe.ts). */
type SavedPlace = { zip: string; city: string | null; stateCode: string | null; lat: number; lng: number }

/** "ZIP, City, ST", the form every Where field shows a saved place in. */
export function placeLabel(place: SavedPlace): string {
  return [place.zip, place.city, place.stateCode].filter(Boolean).join(', ')
}

/** True when the text says "near me", on whole words, the phrases the server reads. */
export function saysNearMe(text: string): boolean {
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  return NEAR_ME_PHRASES.some((phrase) => words.some((_, i) => phrase.every((w, k) => words[i + k] === w)))
}

/**
 * Run a search from the visitor's saved place ("Use my location" or a typed
 * ZIP, 2026-12-06):
 *   - Where empty and the query says "near me": the saved place;
 *   - Where already holds the saved ZIP (prefilled, or the location button):
 *     that place.
 * `at` is the saved point (the device point for "Use my location", the ZIP
 * centre for a typed ZIP): /search measures distances from it, like the
 * near-me listings. Any other Where is left exactly as typed, and with nothing
 * saved a "near me" search still falls back to the IP on the server.
 */
export function withSavedPlace(
  what: string,
  where: string,
  saved: SavedPlace | null,
): { where: string; at?: string } {
  const typed = where.trim()
  if (!saved) return { where: typed }
  const usesSaved = typed ? new RegExp(`(^|\\D)${saved.zip}(\\D|$)`).test(typed) : saysNearMe(what)
  if (!usesSaved) return { where: typed }
  return {
    where: typed || placeLabel(saved),
    at: `${Number(saved.lat.toFixed(4))},${Number(saved.lng.toFixed(4))}`,
  }
}
