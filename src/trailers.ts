/**
 * Which commit trailers reach the changelog.
 *
 * A commit's trailer block mixes lines the changelog uses (`BREAKING CHANGE`,
 * `Closes #12`) with lines that identify people, machines and sessions
 * (`Co-authored-by: Name <address>`, `Signed-off-by`, `Change-Id`, session
 * URLs). versions.json is a published file, so only an allow-list of trailers
 * is stored: a kind of trailer nobody has thought of yet is dropped rather
 * than copied into it.
 */

import type { CommitNote, VersionEntry, VersionEntryChange, VersionEntryGroups } from './types.js'

/** Footers that mark a breaking change. Compared in upper case. */
export const BREAKING_TRAILERS: ReadonlySet<string> = new Set([
  'BREAKING CHANGE',
  'BREAKING-CHANGE',
  'BREAKING',
])

/**
 * Trailers the markdown turns into issue links. Compared in lower case. The
 * ones starting with "ref" render as "refs #N", the others as "closes #N".
 */
export const ISSUE_TRAILERS: ReadonlySet<string> = new Set([
  'closes',
  'close',
  'closed',
  'fixes',
  'fix',
  'fixed',
  'resolves',
  'resolve',
  'resolved',
  'refs',
  'ref',
])

/** Default for `keepTrailers`: exactly the trailers the markdown renders. */
export const DEFAULT_KEEP_TRAILERS: readonly string[] = [
  'Closes',
  'Close',
  'Closed',
  'Fixes',
  'Fix',
  'Fixed',
  'Resolves',
  'Resolve',
  'Resolved',
  'Refs',
  'Ref',
]

/**
 * True when a trailer with this title is stored in the changelog. Titles are
 * compared without regard to case. Breaking-change footers are always kept,
 * whatever the list says: they carry the text of the Breaking section.
 */
export function isKeptTrailer(
  title: string,
  keepTrailers: readonly string[] = DEFAULT_KEEP_TRAILERS,
): boolean {
  if (BREAKING_TRAILERS.has(title.toUpperCase())) return true
  const wanted = title.toLowerCase()
  return keepTrailers.some((t) => t.toLowerCase() === wanted)
}

/** The notes of a commit that are stored, in their original order. */
export function keptNotes(
  notes: readonly CommitNote[],
  keepTrailers: readonly string[] = DEFAULT_KEEP_TRAILERS,
): CommitNote[] {
  return notes.filter((n) => isKeptTrailer(n.title, keepTrailers))
}

export interface ScrubResult {
  /** The entries, with dropped trailers removed from every change's notes. */
  entries: VersionEntry[]
  /** How many notes were removed. 0 means `entries` is the input, untouched. */
  removed: number
}

/**
 * Remove trailers that are not kept from entries that are already stored
 * (versions.json and archive.json written before the allow-list existed).
 *
 * Only `notes` arrays are filtered. Versions, dates, descriptions, hashes,
 * the order of entries, groups and changes, and any field this version does
 * not know about are carried over as they are, and an entry with nothing to
 * remove is returned as the same object. Running it again removes nothing.
 */
export function scrubEntries(
  entries: readonly VersionEntry[],
  keepTrailers: readonly string[] = DEFAULT_KEEP_TRAILERS,
): ScrubResult {
  let removed = 0

  const scrubChange = (change: VersionEntryChange): VersionEntryChange => {
    if (!Array.isArray(change?.notes)) return change
    const notes = change.notes.filter(
      (n) => typeof n?.title !== 'string' || isKeptTrailer(n.title, keepTrailers),
    )
    if (notes.length === change.notes.length) return change
    removed += change.notes.length - notes.length
    return { ...change, notes }
  }

  const scrubbed = entries.map((entry) => {
    if (!entry?.groups || typeof entry.groups !== 'object') return entry
    let changed = false
    const groups: VersionEntryGroups = {}
    for (const [key, changes] of Object.entries(entry.groups)) {
      if (!Array.isArray(changes)) {
        groups[key] = changes
        continue
      }
      const next = changes.map(scrubChange)
      if (next.some((c, i) => c !== changes[i])) changed = true
      groups[key] = next
    }
    return changed ? { ...entry, groups } : entry
  })

  return removed === 0
    ? { entries: entries as VersionEntry[], removed }
    : { entries: scrubbed, removed }
}
