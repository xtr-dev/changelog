/**
 * Which commit trailers reach the changelog.
 *
 * A commit's trailer block mixes lines the changelog uses (`BREAKING CHANGE`,
 * `Closes #12`) with lines that identify people, machines and sessions
 * (`Co-authored-by: Name <address>`, `Signed-off-by`, `Change-Id`, session
 * URLs). versions.json is a published file, so only an allow-list of trailers
 * is stored: a kind of trailer nobody has thought of yet is dropped rather
 * than copied into it. The git author name is left out for the same reason,
 * unless the config asks for it (`includeAuthor`).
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
  /** The entries, without dropped trailers and, unless kept, without author names. */
  entries: VersionEntry[]
  /** How many notes were removed. */
  removed: number
  /**
   * How many change records lost their `author`. When this and `removed` are
   * both 0, `entries` is the input, untouched.
   */
  authorsRemoved: number
}

export interface ScrubOptions {
  /**
   * Leave the `author` of stored change records in place. Pass the config's
   * `includeAuthor`. Default false: author names are removed.
   */
  includeAuthor?: boolean
}

/**
 * Remove what is no longer stored from entries that already are (versions.json
 * and archive.json written by versions that stored every trailer and the git
 * author name): trailers that are not kept and, unless `includeAuthor` is set,
 * the `author` of each change record.
 *
 * Nothing else changes. Versions, dates, descriptions, hashes, the order of
 * entries, groups, changes and keys, and any field this version does not know
 * about are carried over as they are, and an entry with nothing to remove is
 * returned as the same object. Running it again removes nothing.
 */
export function scrubEntries(
  entries: readonly VersionEntry[],
  keepTrailers: readonly string[] = DEFAULT_KEEP_TRAILERS,
  options: ScrubOptions = {},
): ScrubResult {
  let removed = 0
  let authorsRemoved = 0

  const scrubChange = (change: VersionEntryChange): VersionEntryChange => {
    if (!change || typeof change !== 'object') return change
    let next = change
    if (Array.isArray(change.notes)) {
      const notes = change.notes.filter(
        (n) => typeof n?.title !== 'string' || isKeptTrailer(n.title, keepTrailers),
      )
      if (notes.length !== change.notes.length) {
        removed += change.notes.length - notes.length
        next = { ...next, notes }
      }
    }
    if (!options.includeAuthor && 'author' in next) {
      const { author: _author, ...withoutAuthor } = next
      authorsRemoved++
      next = withoutAuthor
    }
    return next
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

  return removed === 0 && authorsRemoved === 0
    ? { entries: entries as VersionEntry[], removed, authorsRemoved }
    : { entries: scrubbed, removed, authorsRemoved }
}
