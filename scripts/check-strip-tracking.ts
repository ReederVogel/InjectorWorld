// Self-check for stripTracking() in lib/import/helpers.ts. Run: npx tsx scripts/check-strip-tracking.ts
// Every case below is a shape found in real clinic data on 2026-12-06.
import assert from 'node:assert/strict'
import { stripTracking } from '../lib/import/helpers'

const cases: Array<[string | undefined | null, string | undefined | null]> = [
  ['https://a.com/?utm_source=gbp&utm_medium=organic', 'https://a.com/'],
  ['https://a.com/x?loc=5&utm_medium=gbp#top', 'https://a.com/x?loc=5#top'],
  ['https://a.com/x?utm_a=1&y_source=Z&rsid=4', 'https://a.com/x?rsid=4'],
  ['https://a.com/?gclid=1&page=2', 'https://a.com/?page=2'],
  ['https://a.com/?b=9?utm_source=g&utm_medium=o', 'https://a.com/?b=9'],
  ['https://a.com/?utm_source=g&amp;amp;utm_medium=o', 'https://a.com/'],
  ['https://a.com/?utm_campai.....gn=gbp', 'https://a.com/'],
  ['https://a.com/?keywordutm_source=google', 'https://a.com/'],
  ['https://a.com/%3Futm_source%3Dgbp%26utm_medium%3Dorganic', 'https://a.com/'],
  ['https://a.com/loc/x%3Futm_source%3Dgmb%26utm_medium%3Dyext', 'https://a.com/loc/x'],
  ['https://a.com/?%3Futm_campaign=gmb&utm_medium=organic', 'https://a.com/'],
  ['http://a.com/utm_source=google&utm_medium=organic', 'http://a.com/'],
  ['https://a.com/spa.htmlutm_source=GBP&utm_id=spa', 'https://a.com/spa.html'],
  ['http://a.com/#utm_source=GMB&utm_term=x', 'http://a.com/'],
  ['https://a.com/t/utm_source=google&?utm_medium=organic', 'https://a.com/t/'],
  // untouched
  ['https://utm-clinic.com/', 'https://utm-clinic.com/'],
  ['https://a.com/?x=1&amp;y=2', 'https://a.com/?x=1&amp;y=2'],
  ['https://a.com/about#team', 'https://a.com/about#team'],
  ['https://na1.meevo.com/x?tenantId=2&rwg_token=AB%3D%3D', 'https://na1.meevo.com/x?tenantId=2&rwg_token=AB%3D%3D'],
  [undefined, undefined],
  [null, null],
]
for (const [input, want] of cases) assert.equal(stripTracking(input), want, String(input))
console.log(`stripTracking: ${cases.length}/${cases.length} OK`)
