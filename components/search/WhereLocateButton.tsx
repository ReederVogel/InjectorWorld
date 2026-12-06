'use client'

import { useState } from 'react'
import { locateVisitor, useCanLocate, type LocateResult, type NearMePlace } from '@/components/shared/useNearMe'

/** Shown under the search bar when "Use my location" did not work. The field is left as it was. */
const LOCATE_ERRORS: Record<Exclude<LocateResult, 'ok'>, string> = {
  denied: 'Location was not shared. Enter your ZIP instead.',
  unavailable: 'We could not get your location. Enter your ZIP instead.',
  outside: 'We could not find a US ZIP near your location. Enter your ZIP instead.',
}

/**
 * "Use my location" inside a search form's Where field: the homepage hero and
 * /search (2026-12-06). The browser prompt appears on this click only, never on
 * page load. On success the place is saved in `iw:near-me` like everywhere
 * else and handed back for the field; the form then sends its point with the
 * search (withSavedPlace in lib/search-client.ts), so /search measures from the
 * device. Hidden in the served HTML and once the browser has blocked location.
 */
export function WhereLocateButton({
  onLocated,
  onError,
}: {
  onLocated: (place: NearMePlace) => void
  /** A message to show, or null to clear the last one. */
  onError: (message: string | null) => void
}) {
  const { canLocate, recheck } = useCanLocate()
  const [locating, setLocating] = useState(false)
  if (!canLocate) return null

  async function locate() {
    if (locating) return
    setLocating(true)
    onError(null)
    try {
      const { result, place } = await locateVisitor()
      if (result === 'ok' && place) return onLocated(place)
      onError(LOCATE_ERRORS[result === 'ok' ? 'unavailable' : result])
      // A block cannot be asked again: hide the button, keep the message.
      if (result === 'denied') recheck()
    } catch {
      onError(LOCATE_ERRORS.unavailable)
    } finally {
      setLocating(false)
    }
  }

  return (
    <button
      type="button"
      onClick={locate}
      disabled={locating}
      aria-label={locating ? 'Locating' : 'Use my location'}
      title="Use my location"
      className="flex-shrink-0 w-9 h-9 inline-flex items-center justify-center rounded-full text-ink-secondary hover:text-ink-primary hover:bg-surface transition disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent"
    >
      {locating ? (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="animate-spin" aria-hidden>
          <path d="M21 12a9 9 0 1 1-9-9" />
        </svg>
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <circle cx="12" cy="12" r="7" />
          <circle cx="12" cy="12" r="2" fill="currentColor" />
          <line x1="12" y1="1" x2="12" y2="5" /><line x1="12" y1="19" x2="12" y2="23" />
          <line x1="1" y1="12" x2="5" y2="12" /><line x1="19" y1="12" x2="23" y2="12" />
        </svg>
      )}
    </button>
  )
}
