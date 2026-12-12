import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { defaultConfig, mergeConfig } from '../src/config.js'
import { buildVersionEntry, formatVersionMarkdown } from '../src/format.js'
import { parseCommit } from '../src/parse.js'
import { preview, release, scrub } from '../src/release.js'
import { DEFAULT_KEEP_TRAILERS, isKeptTrailer, scrubEntries } from '../src/trailers.js'
import type {
  ChangelogConfig,
  CommitNote,
  VersionEntry,
  VersionEntryChange,
  VersionsFile,
} from '../src/types.js'
import { createTempRepo, type TempRepo } from './helpers/temp-repo.js'

// Addresses and session ids in this file are made up. The shapes are the ones
// found in real repositories: a person's mail address, an agent's address on
// an internal host, GitHub's noreply address, and a session URL.
const PERSON = 'Co-authored-by: Jane Doe <jane.doe@mail.example>'
const AGENT = 'Co-authored-by: quietotter.1a2b <quietotter.1a2b@agents.internal.example>'
const SESSION = 'Claude-Session: https://claude.example/code/session_01AbCdEfGh'

/** Trailers that identify a person, a machine or a session. None may be stored. */
const IDENTIFYING_TRAILERS = [
  PERSON,
  'Co-Authored-By: Some Model <noreply@vendor.example>',
  'Signed-off-by: Jane Doe <jane.doe@mail.example>',
  'Reviewed-by: John Roe <john@mail.example>',
  'Acked-by: John Roe <john@mail.example>',
  'Tested-by: John Roe <john@mail.example>',
  'Reported-by: John Roe <john@mail.example>',
  'Helped-by: John Roe <john@mail.example>',
  'Suggested-by: John Roe <john@mail.example>',
  SESSION,
  'Change-Id: I0123456789abcdef0123456789abcdef01234567',
  'Reviewed-on: https://gerrit.internal.example/c/12345',
  'Some-New-Trailer: build-host-17.internal.example',
]

const LEAKS =
  /mail\.example|vendor\.example|internal\.example|claude\.example|session_|I0123456789|Jane Doe|John Roe|quietotter|-by|Claude-Session|Change-Id/i

const readJson = <T>(cwd: string, path: string): T =>
  JSON.parse(readFileSync(join(cwd, path), 'utf8')) as T

const withMarkdown = (extra: Partial<ChangelogConfig> = {}): ChangelogConfig => ({
  ...defaultConfig(),
  repositoryUrl: 'https://github.com/o/r',
  ...extra,
  output: {
    ...defaultConfig().output,
    markdown: { path: 'CHANGELOG.md', preamble: '' },
  },
})

describe('isKeptTrailer', () => {
  it('keeps issue references and breaking footers, in any case', () => {
    for (const title of ['Closes', 'closes', 'FIXES', 'Resolves', 'Refs', 'ref', 'Fixed']) {
      expect(isKeptTrailer(title), title).toBe(true)
    }
    for (const title of ['BREAKING CHANGE', 'BREAKING-CHANGE', 'Breaking Change', 'BREAKING']) {
      expect(isKeptTrailer(title), title).toBe(true)
    }
  })

  it('drops every trailer that is not listed', () => {
    for (const line of IDENTIFYING_TRAILERS) {
      const title = line.slice(0, line.indexOf(':'))
      expect(isKeptTrailer(title), title).toBe(false)
    }
  })

  it('keeps breaking footers even with an empty list', () => {
    expect(isKeptTrailer('BREAKING CHANGE', [])).toBe(true)
    expect(isKeptTrailer('Closes', [])).toBe(false)
  })
})

describe('trailers in a release', () => {
  let repo: TempRepo
  beforeEach(() => {
    repo = createTempRepo()
  })
  afterEach(() => {
    repo.cleanup()
  })

  it('stores none of the trailers that identify people, machines or sessions', async () => {
    for (const [i, trailer] of IDENTIFYING_TRAILERS.entries()) {
      repo.commit(`fix: change ${i}`, `What changed and why.\n\n${trailer}`)
    }
    repo.commit('feat: everything at once', `Body.\n\n${IDENTIFYING_TRAILERS.join('\n')}`)

    const cfg = withMarkdown()
    const r = await release({ cwd: repo.cwd, config: cfg })
    expect(r.version).toBe('0.1.0')

    const json = readFileSync(join(repo.cwd, 'changelog/versions.json'), 'utf8')
    const md = readFileSync(join(repo.cwd, 'CHANGELOG.md'), 'utf8')
    expect(json).not.toMatch(LEAKS)
    expect(md).not.toMatch(LEAKS)

    const entry = (JSON.parse(json) as VersionsFile).versions[0]!
    const changes = Object.values(entry.groups).flatMap((g) => g ?? [])
    expect(changes).toHaveLength(IDENTIFYING_TRAILERS.length + 1)
    expect(changes.every((c) => c.notes.length === 0)).toBe(true)
    // preview/unreleased print the same entry.
    expect(JSON.stringify(r.entry)).not.toMatch(LEAKS)
  })

  it('keeps issue references that share a trailer block with dropped trailers', async () => {
    repo.commit('fix(api): handle empty input', `Body.\n\nCloses #12\nRefs: #7, #8\n${PERSON}`)
    await release({ cwd: repo.cwd, config: withMarkdown() })

    const entry = readJson<VersionsFile>(repo.cwd, 'changelog/versions.json').versions[0]!
    expect(entry.groups.fixes?.[0]?.notes).toEqual([
      { title: 'Closes', text: '12' },
      { title: 'Refs', text: '#7, #8' },
    ])
    const md = readFileSync(join(repo.cwd, 'CHANGELOG.md'), 'utf8')
    expect(md).toContain('closes [#12](https://github.com/o/r/issues/12)')
    expect(md).toContain('refs [#7](https://github.com/o/r/issues/7)')
    expect(md).not.toMatch(LEAKS)
  })

  it('keeps the bump and the Breaking section of a breaking footer next to a co-author', async () => {
    repo.commit('feat: first')
    const cfg = withMarkdown()
    repo.tag(`v${(await release({ cwd: repo.cwd, config: cfg })).version}`)

    const breaking = 'BREAKING CHANGE: the legacy option is gone\n  use the new one'
    repo.commit('fix(api): tidy options', `Body.\n\n${breaking}\n${PERSON}\n${SESSION}`)
    const withCoAuthor = await preview({ cwd: repo.cwd, config: cfg })

    // The same commit without the trailers that are dropped: bump, breaking
    // flag and Breaking section must not differ.
    const plain = createTempRepo()
    try {
      plain.commit('feat: first')
      plain.tag(`v${(await release({ cwd: plain.cwd, config: cfg })).version}`)
      plain.commit('fix(api): tidy options', `Body.\n\n${breaking}`)
      const withoutCoAuthor = await preview({ cwd: plain.cwd, config: cfg })

      expect(withCoAuthor.version).toBe('1.0.0')
      expect(withCoAuthor.bumpLevel).toBe('major')
      expect(withCoAuthor.version).toBe(withoutCoAuthor.version)
      expect(withCoAuthor.bumpLevel).toBe(withoutCoAuthor.bumpLevel)

      const stripHashes = (md: string) => md.replace(/[0-9a-f]{7,40}/g, 'HASH')
      const sectionWith = stripHashes(formatVersionMarkdown(withCoAuthor.entry!, cfg, '0.1.0'))
      const sectionWithout = stripHashes(
        formatVersionMarkdown(withoutCoAuthor.entry!, cfg, '0.1.0'),
      )
      expect(sectionWith).toBe(sectionWithout)
      expect(sectionWith).toContain('### Breaking')
      expect(sectionWith).toContain('  the legacy option is gone\n  use the new one')
    } finally {
      plain.cleanup()
    }

    expect(withCoAuthor.entry!.breaking).toBe(true)
    expect(withCoAuthor.entry!.groups.breaking?.[0]?.notes).toEqual([
      { title: 'BREAKING CHANGE', text: 'the legacy option is gone\nuse the new one' },
    ])
    expect(JSON.stringify(withCoAuthor.entry)).not.toMatch(LEAKS)
  })

  it('stores nothing of a squash-merge body as GitHub writes it', async () => {
    // GitHub's squash body: the PR description or the list of folded commits,
    // a blank line, then one Co-authored-by line per other author.
    const foldedCommits = [
      '* feat(preview): add the preview field',
      '',
      '* fix: review feedback from jane.doe@mail.example',
      '',
      'Signed-off-by: Jane Doe <jane.doe@mail.example>',
      '',
      '* docs: mention the preview',
      '',
      '---------',
      '',
      PERSON,
      AGENT,
    ].join('\n')
    repo.commit('feat(preview): preview of a stored email (#197)', foldedCommits)

    const description = [
      '## Why',
      '',
      'Reported by jane.doe@mail.example, see the session at',
      'https://claude.example/code/session_01AbCdEfGh.',
      '',
      '## Changes',
      '',
      '- adds the field',
      '',
      AGENT,
      'Co-authored-by: Some Model <noreply@vendor.example>',
    ].join('\n')
    repo.commit('fix(send): retry once (#198)', description)

    // A body without a blank line before the trailers is not parsed as a
    // trailer block at all. Nothing of it is stored either way.
    repo.commit('fix: one more (#199)', `A single paragraph.\n${PERSON}`)

    const r = await release({ cwd: repo.cwd, config: withMarkdown() })
    expect(r.released).toBe(true)
    const json = readFileSync(join(repo.cwd, 'changelog/versions.json'), 'utf8')
    const md = readFileSync(join(repo.cwd, 'CHANGELOG.md'), 'utf8')
    expect(json).not.toMatch(LEAKS)
    expect(md).not.toMatch(LEAKS)
    expect(md).toContain('preview of a stored email ([#197](https://github.com/o/r/issues/197))')
  })

  it('keepTrailers replaces the default list', async () => {
    const body = `Body.\n\nCloses #3\nReviewed-by: John Roe <john@mail.example>\n${PERSON}`
    repo.commit('fix: a', body)

    const custom = await preview({
      cwd: repo.cwd,
      config: mergeConfig(defaultConfig(), { keepTrailers: ['reviewed-by'] }),
    })
    expect(custom.entry!.groups.fixes?.[0]?.notes).toEqual([
      { title: 'Reviewed-by', text: 'John Roe <john@mail.example>' },
    ])

    const none = await preview({
      cwd: repo.cwd,
      config: mergeConfig(defaultConfig(), { keepTrailers: [] }),
    })
    expect(none.entry!.groups.fixes?.[0]?.notes).toEqual([])

    // A config object built by hand, without the option, gets the default.
    const { keepTrailers: _dropped, ...handBuilt } = defaultConfig()
    const fallback = await preview({ cwd: repo.cwd, config: handBuilt })
    expect(fallback.entry!.groups.fixes?.[0]?.notes).toEqual([{ title: 'Closes', text: '3' }])
  })

  it('does not let keepTrailers change the version', async () => {
    repo.commit('feat: first')
    repo.tag(`v${(await release({ cwd: repo.cwd, config: defaultConfig() })).version}`)
    repo.commit('fix: a', `Body.\n\nBREAKING CHANGE: gone\n${PERSON}`)
    repo.commit('feat: b', `Body.\n\nCloses #3\n${SESSION}`)

    const versions = await Promise.all(
      [undefined, [], ['Co-authored-by'], [...DEFAULT_KEEP_TRAILERS]].map(async (keepTrailers) => {
        const config = { ...defaultConfig(), ...(keepTrailers ? { keepTrailers } : {}) }
        const r = await preview({ cwd: repo.cwd, config })
        return `${r.version} ${r.bumpLevel} ${r.entry!.groups.breaking?.length}`
      }),
    )
    expect(new Set(versions)).toEqual(new Set(['1.0.0 major 1']))
  })
})

describe('mergeConfig keepTrailers', () => {
  it('defaults to the issue references and validates the type', () => {
    expect(defaultConfig().keepTrailers).toEqual([...DEFAULT_KEEP_TRAILERS])
    expect(mergeConfig(defaultConfig(), {}).keepTrailers).toEqual([...DEFAULT_KEEP_TRAILERS])
    expect(() =>
      mergeConfig(defaultConfig(), { keepTrailers: 'Closes' } as unknown as ChangelogConfig),
    ).toThrow(/keepTrailers must be an array of strings/)
  })
})

/** An entry as versions older than this allow-list wrote it. */
function storedEntry(version: string): VersionEntry {
  const change = (
    description: string,
    breaking: boolean,
    notes: CommitNote[],
  ): VersionEntryChange => ({
    type: 'fix',
    scope: null,
    description,
    commit: 'abc1234',
    hash: 'abc1234'.padEnd(40, '0'),
    author: 'Jane',
    breaking,
    notes,
  })
  const breakingChange = change('drop the legacy option', true, [
    { title: 'BREAKING CHANGE', text: 'the legacy option is gone' },
    { title: 'Co-authored-by', text: 'Jane Doe <jane.doe@mail.example>' },
  ])
  return {
    version,
    date: '2026-05-09',
    commit: 'abc1234',
    breaking: true,
    groups: {
      breaking: [breakingChange],
      fixes: [
        breakingChange,
        change('handle empty input', false, [
          { title: 'Closes', text: '12' },
          { title: 'Co-Authored-By', text: 'Some Model <noreply@vendor.example>' },
          { title: 'Claude-Session', text: 'https://claude.example/code/session_01AbCdEfGh' },
        ]),
        change('no trailers', false, []),
      ],
    },
  }
}

describe('scrubEntries', () => {
  it('removes dropped trailers and nothing else, and is idempotent', () => {
    const entries = [storedEntry('0.2.0'), storedEntry('0.1.0')]
    const before = structuredClone(entries)

    const first = scrubEntries(entries)
    expect(first.removed).toBe(8)
    expect(first.authorsRemoved).toBe(8)
    expect(entries).toEqual(before) // the input is not mutated
    expect(JSON.stringify(first.entries)).not.toMatch(LEAKS)

    // Apart from the removed notes and author names, the result must equal
    // the input exactly.
    const expected = structuredClone(before)
    for (const entry of expected) {
      for (const changes of Object.values(entry.groups)) {
        for (const c of changes ?? []) {
          c.notes = c.notes.filter((n) => ['BREAKING CHANGE', 'Closes'].includes(n.title))
          delete c.author
        }
      }
    }
    expect(first.entries).toEqual(expected)
    expect(Object.keys(first.entries[0]!.groups)).toEqual(['breaking', 'fixes'])

    const second = scrubEntries(first.entries)
    expect(second.removed).toBe(0)
    expect(second.authorsRemoved).toBe(0)
    expect(second.entries).toBe(first.entries)
  })

  it('returns untouched entries as the same objects and tolerates old shapes', () => {
    const clean: VersionEntry = {
      version: '0.0.1',
      date: '2026-01-01',
      commit: null,
      breaking: false,
      groups: { other: [{ type: 'chore', scope: null, description: 'x', commit: 'a' } as never] },
    }
    const dirty = storedEntry('0.2.0')
    const result = scrubEntries([dirty, clean], undefined, { includeAuthor: true })
    expect(result.entries[1]).toBe(clean)
    expect(result.entries[0]).not.toBe(dirty)
    expect(result.entries[0]!.groups.fixes?.[2]).toBe(dirty.groups.fixes?.[2])
  })
})

describe('existing versions.json and archive.json', () => {
  let repo: TempRepo
  beforeEach(() => {
    repo = createTempRepo()
  })
  afterEach(() => {
    repo.cleanup()
  })

  const cfg = (archiveAfter = 2): ChangelogConfig => {
    const config = withMarkdown()
    config.output.versionsJson = {
      path: 'changelog/versions.json',
      archivePath: 'changelog/archive.json',
      archiveAfter,
    }
    return config
  }

  function seed(): void {
    mkdirSync(join(repo.cwd, 'changelog'), { recursive: true })
    const file = (versions: VersionEntry[]) =>
      `${JSON.stringify({ $schema: 'x', schemaVersion: 2, versions }, null, 2)}\n`
    writeFileSync(
      join(repo.cwd, 'changelog/versions.json'),
      file([storedEntry('0.3.0'), storedEntry('0.2.0')]),
    )
    writeFileSync(join(repo.cwd, 'changelog/archive.json'), file([storedEntry('0.1.0')]))
    repo.git(['add', 'changelog'])
    repo.git(['commit', '-m', 'chore(release): v0.3.0 [skip ci]'])
    repo.tag('v0.3.0')
  }

  const scrubbedBy = (entry: VersionEntry): VersionEntry => scrubEntries([entry]).entries[0]!

  it('release cleans stored entries, in the archive too, and changes nothing else', async () => {
    seed()
    repo.commit('fix: next', `Body.\n\n${PERSON}`)
    const r = await release({ cwd: repo.cwd, config: cfg(), now: new Date('2026-06-01') })
    expect(r.version).toBe('0.3.1')

    const versions = readJson<VersionsFile>(repo.cwd, 'changelog/versions.json')
    const archive = readJson<VersionsFile>(repo.cwd, 'changelog/archive.json')
    expect(versions.versions.map((v) => v.version)).toEqual(['0.3.1', '0.3.0'])
    expect(archive.versions.map((v) => v.version)).toEqual(['0.2.0', '0.1.0'])
    expect(versions.versions[1]).toEqual(scrubbedBy(storedEntry('0.3.0')))
    expect(archive.versions).toEqual([
      scrubbedBy(storedEntry('0.2.0')),
      scrubbedBy(storedEntry('0.1.0')),
    ])
    expect(JSON.stringify([versions, archive])).not.toMatch(LEAKS)
    expect(readFileSync(join(repo.cwd, 'CHANGELOG.md'), 'utf8')).not.toMatch(LEAKS)
  })

  it('release rewrites the archive when only the archive holds dropped trailers', async () => {
    seed()
    // archiveAfter 10: nothing rotates, so only the scrub can touch the archive.
    const config = cfg(10)
    repo.commit('fix: next')
    const first = await release({ cwd: repo.cwd, config })
    expect(first.filesWritten.some((f) => f.endsWith('archive.json'))).toBe(true)
    expect(readFileSync(join(repo.cwd, 'changelog/archive.json'), 'utf8')).not.toMatch(LEAKS)
    repo.tag(`v${first.version}`)

    // Clean now: the next release leaves the archive alone.
    repo.commit('fix: again')
    const second = await release({ cwd: repo.cwd, config })
    expect(second.filesWritten.some((f) => f.endsWith('archive.json'))).toBe(false)
  })

  it('scrub counts by default, writes with execute, and never touches git or CHANGELOG.md', async () => {
    seed()
    const before = readFileSync(join(repo.cwd, 'changelog/versions.json'), 'utf8')
    const head = repo.git(['rev-parse', 'HEAD'])

    const dry = await scrub({ cwd: repo.cwd, config: cfg() })
    expect(dry).toEqual({ removed: 12, authorsRemoved: 12, filesWritten: [] })
    expect(readFileSync(join(repo.cwd, 'changelog/versions.json'), 'utf8')).toBe(before)

    const done = await scrub({ cwd: repo.cwd, config: cfg(), execute: true })
    expect(done.removed).toBe(12)
    expect(done.filesWritten.map((f) => f.slice(repo.cwd.length + 1))).toEqual([
      'changelog/versions.json',
      'changelog/archive.json',
    ])
    const versions = readJson<VersionsFile>(repo.cwd, 'changelog/versions.json')
    expect(versions.versions).toEqual([
      scrubbedBy(storedEntry('0.3.0')),
      scrubbedBy(storedEntry('0.2.0')),
    ])
    expect(versions.$schema).toBe('x')
    expect(repo.git(['rev-parse', 'HEAD'])).toBe(head)
    expect(repo.git(['tag', '--list']).trim()).toBe('v0.3.0')
    expect(repo.git(['status', '--porcelain', '--no-renames']).split('\n').filter(Boolean)).toEqual(
      [' M changelog/archive.json', ' M changelog/versions.json'],
    )

    const again = await scrub({ cwd: repo.cwd, config: cfg(), execute: true })
    expect(again).toEqual({ removed: 0, authorsRemoved: 0, filesWritten: [] })
  })
})

describe('author names', () => {
  let repo: TempRepo
  beforeEach(() => {
    repo = createTempRepo()
  })
  afterEach(() => {
    repo.cleanup()
  })

  const changesOf = (file: VersionsFile): VersionEntryChange[] =>
    file.versions.flatMap((v) => Object.values(v.groups).flatMap((g) => g ?? []))

  /** versions.json and archive.json as a version that always stored `author` wrote them. */
  function seed(): void {
    mkdirSync(join(repo.cwd, 'changelog'), { recursive: true })
    const file = (versions: VersionEntry[]) =>
      `${JSON.stringify({ $schema: 'x', schemaVersion: 2, versions }, null, 2)}\n`
    writeFileSync(join(repo.cwd, 'changelog/versions.json'), file([storedEntry('0.3.0')]))
    writeFileSync(join(repo.cwd, 'changelog/archive.json'), file([storedEntry('0.1.0')]))
    repo.git(['add', 'changelog'])
    repo.git(['commit', '-m', 'chore(release): v0.3.0 [skip ci]'])
    repo.tag('v0.3.0')
  }

  it('is not stored by default, and not printed by unreleased or preview', async () => {
    repo.commit('feat: a')
    repo.commit('fix!: b')
    const cfg = withMarkdown()
    expect((await preview({ cwd: repo.cwd, config: cfg })).entry).not.toHaveProperty(
      'groups.features.0.author',
    )
    const r = await release({ cwd: repo.cwd, config: cfg })
    const changes = changesOf(readJson<VersionsFile>(repo.cwd, 'changelog/versions.json'))
    expect(changes).toHaveLength(3) // the breaking fix is listed in two groups
    expect(changes.every((c) => !('author' in c))).toBe(true)
    expect(readFileSync(join(repo.cwd, 'changelog/versions.json'), 'utf8')).not.toContain('author')
    // The parsed commits handed to customBump still carry the git author name.
    expect(r.commits.map((c) => c.raw.author)).toEqual(['Test', 'Test'])
  })

  it('is stored with includeAuthor, and a formatter sees it only then', async () => {
    repo.commit('feat: a')
    const seen: Array<string | undefined> = []
    const formatter = (entry: VersionEntry): string => {
      seen.push(entry.groups.features?.[0]?.author)
      return `## [${entry.version}]\n`
    }
    const on = mergeConfig(defaultConfig(), { includeAuthor: true })
    const p = await preview({ cwd: repo.cwd, config: on })
    expect(p.entry!.groups.features?.[0]?.author).toBe('Test')

    formatVersionMarkdown(p.entry!, { ...on, formatter })
    const off = await preview({ cwd: repo.cwd, config: defaultConfig() })
    formatVersionMarkdown(off.entry!, { ...defaultConfig(), formatter })
    expect(seen).toEqual(['Test', undefined])

    await release({ cwd: repo.cwd, config: on })
    const changes = changesOf(readJson<VersionsFile>(repo.cwd, 'changelog/versions.json'))
    expect(changes.map((c) => c.author)).toEqual(['Test'])
    expect(() =>
      mergeConfig(defaultConfig(), { includeAuthor: 'yes' } as unknown as ChangelogConfig),
    ).toThrow(/includeAuthor must be a boolean/)
  })

  it('release removes it from stored entries, in the archive too, and nothing else', async () => {
    seed()
    repo.commit('fix: next')
    // archiveAfter 10 (the default): nothing rotates, so only the clean-up can touch the archive.
    const r = await release({ cwd: repo.cwd, config: withMarkdown() })
    expect(r.filesWritten.some((f) => f.endsWith('archive.json'))).toBe(true)

    const versions = readJson<VersionsFile>(repo.cwd, 'changelog/versions.json')
    const archive = readJson<VersionsFile>(repo.cwd, 'changelog/archive.json')
    expect([...changesOf(versions), ...changesOf(archive)].some((c) => 'author' in c)).toBe(false)

    // Each stored entry is the original minus dropped notes and author, key order kept.
    const expected = (version: string): VersionEntry => {
      const entry = storedEntry(version)
      for (const changes of Object.values(entry.groups)) {
        for (const c of changes ?? []) {
          c.notes = c.notes.filter((n) => ['BREAKING CHANGE', 'Closes'].includes(n.title))
          delete c.author
        }
      }
      return entry
    }
    expect(JSON.stringify(versions.versions[1])).toBe(JSON.stringify(expected('0.3.0')))
    expect(JSON.stringify(archive.versions)).toBe(JSON.stringify([expected('0.1.0')]))

    repo.tag(`v${r.version}`)
    repo.commit('fix: again')
    const second = await release({ cwd: repo.cwd, config: withMarkdown() })
    expect(second.filesWritten.some((f) => f.endsWith('archive.json'))).toBe(false)
  })

  it('release and scrub leave stored author names alone with includeAuthor', async () => {
    seed()
    const on = { ...withMarkdown(), includeAuthor: true }

    const scrubbed = await scrub({ cwd: repo.cwd, config: on, execute: true })
    expect(scrubbed.removed).toBe(8)
    expect(scrubbed.authorsRemoved).toBe(0)

    repo.git(['commit', '-am', 'scrub stored entries'])
    repo.commit('fix: next')
    await release({ cwd: repo.cwd, config: on })
    const versions = readJson<VersionsFile>(repo.cwd, 'changelog/versions.json')
    const archive = readJson<VersionsFile>(repo.cwd, 'changelog/archive.json')
    expect(changesOf(versions).map((c) => c.author)).toEqual(['Test', ...Array(4).fill('Jane')])
    expect(changesOf(archive).map((c) => c.author)).toEqual(Array(4).fill('Jane'))
  })

  it('scrub removes it when only author names are left to remove', async () => {
    seed()
    await scrub({
      cwd: repo.cwd,
      config: { ...withMarkdown(), includeAuthor: true },
      execute: true,
    })

    const dry = await scrub({ cwd: repo.cwd, config: withMarkdown() })
    expect(dry).toEqual({ removed: 0, authorsRemoved: 8, filesWritten: [] })
    const done = await scrub({ cwd: repo.cwd, config: withMarkdown(), execute: true })
    expect(done.authorsRemoved).toBe(8)
    expect(done.filesWritten).toHaveLength(2)
    expect(readFileSync(join(repo.cwd, 'changelog/versions.json'), 'utf8')).not.toContain('author')
    expect(await scrub({ cwd: repo.cwd, config: withMarkdown(), execute: true })).toEqual({
      removed: 0,
      authorsRemoved: 0,
      filesWritten: [],
    })
  })
})

describe('snapshot of a real squash-merge commit', () => {
  // Subject, body and trailer kinds of xtr-dev/payload-mailing 2701f4e (#197),
  // and the body shape of its #136. Addresses and the session id are replaced.
  const cfg: ChangelogConfig = { ...defaultConfig(), repositoryUrl: 'https://github.com/o/r' }
  const commits = [
    parseCommit({
      hash: '2701f4e'.padEnd(40, '0'),
      shortHash: '2701f4e',
      author: 'Bas',
      date: '2026-12-11T10:00:00+01:00',
      subject: 'feat: preview of a stored email in the admin panel (#197)',
      body: [
        "Adds a sandboxed preview of the stored html to the emails collection (ui field htmlPreview, component @xtr-dev/payload-mailing/client#EmailPreview), the emailPreviewField helper for a host's own collection, adminPreview as { templates, emails }, and a preview of the saved template for users who can read but not edit templates.",
        '',
        'Co-Authored-By: Some Model 1.0 <noreply@vendor.example>',
        SESSION,
      ].join('\n'),
    }),
    parseCommit({
      hash: '55f1059'.padEnd(40, '0'),
      shortHash: '55f1059',
      author: 'Bas',
      date: '2026-11-02T10:00:00+01:00',
      subject: 'fix(templates)!: refuse an unknown slug in renderTemplate (#136)',
      body: [
        '## Why',
        '',
        'The documented `renderTemplate` helper delegates its slug lookup.',
        '',
        '## Not in this PR',
        '',
        '- The equivalent send path.',
        '',
        'BREAKING CHANGE: renderTemplate throws for an unknown slug',
        'Closes #120',
        AGENT,
        'Co-authored-by: Some Model 1.0 <noreply@vendor.example>',
      ].join('\n'),
    }),
  ]
  const entry = buildVersionEntry({ version: '0.12.0', date: '2026-12-11', commits, config: cfg })

  it('versions.json entry', () => {
    expect(JSON.stringify(entry)).not.toMatch(LEAKS)
    expect(entry).toMatchInlineSnapshot(`
      {
        "breaking": true,
        "commit": "2701f4e",
        "date": "2026-12-11",
        "groups": {
          "breaking": [
            {
              "breaking": true,
              "commit": "55f1059",
              "description": "refuse an unknown slug in renderTemplate (#136)",
              "hash": "55f1059000000000000000000000000000000000",
              "notes": [
                {
                  "text": "renderTemplate throws for an unknown slug",
                  "title": "BREAKING CHANGE",
                },
                {
                  "text": "120",
                  "title": "Closes",
                },
              ],
              "scope": "templates",
              "type": "fix",
            },
          ],
          "features": [
            {
              "breaking": false,
              "commit": "2701f4e",
              "description": "preview of a stored email in the admin panel (#197)",
              "hash": "2701f4e000000000000000000000000000000000",
              "notes": [],
              "scope": null,
              "type": "feat",
            },
          ],
          "fixes": [
            {
              "breaking": true,
              "commit": "55f1059",
              "description": "refuse an unknown slug in renderTemplate (#136)",
              "hash": "55f1059000000000000000000000000000000000",
              "notes": [
                {
                  "text": "renderTemplate throws for an unknown slug",
                  "title": "BREAKING CHANGE",
                },
                {
                  "text": "120",
                  "title": "Closes",
                },
              ],
              "scope": "templates",
              "type": "fix",
            },
          ],
        },
        "version": "0.12.0",
      }
    `)
  })

  it('CHANGELOG.md section', () => {
    expect(formatVersionMarkdown(entry, cfg, '0.11.0')).toMatchInlineSnapshot(`
      "## [0.12.0](https://github.com/o/r/compare/v0.11.0...v0.12.0) - 2026-12-11

      ### Breaking
      - **templates:** refuse an unknown slug in renderTemplate ([#136](https://github.com/o/r/issues/136)) ([55f1059](https://github.com/o/r/commit/55f1059000000000000000000000000000000000)), closes [#120](https://github.com/o/r/issues/120)
        renderTemplate throws for an unknown slug

      ### Features
      - preview of a stored email in the admin panel ([#197](https://github.com/o/r/issues/197)) ([2701f4e](https://github.com/o/r/commit/2701f4e000000000000000000000000000000000))
      "
    `)
  })
})
