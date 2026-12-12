import { describe, expect, it } from 'vitest'

import { computeNextVersion, deriveSemverBump, maxBump } from '../src/bump.js'
import { defaultConfig } from '../src/config.js'
import { parseCommit } from '../src/parse.js'
import type { ChangelogConfig, ParsedCommit, RawCommit } from '../src/types.js'

const raw = (subject: string, body = ''): RawCommit => ({
  hash: 'h',
  shortHash: 'h',
  author: 'A',
  date: '',
  subject,
  body,
})
const c = (s: string, body = ''): ParsedCommit => parseCommit(raw(s, body))

describe('maxBump', () => {
  it('returns the higher level', () => {
    expect(maxBump('patch', 'minor')).toBe('minor')
    expect(maxBump('major', 'minor')).toBe('major')
    expect(maxBump('none', 'patch')).toBe('patch')
  })
})

describe('deriveSemverBump', () => {
  const cfg = defaultConfig()
  it('returns none for empty', () => {
    expect(deriveSemverBump([], cfg.bumpMap)).toBe('none')
  })
  it('feat → minor', () => {
    expect(deriveSemverBump([c('feat: x')], cfg.bumpMap)).toBe('minor')
  })
  it('fix → patch', () => {
    expect(deriveSemverBump([c('fix: x')], cfg.bumpMap)).toBe('patch')
  })
  it('breaking → major', () => {
    expect(deriveSemverBump([c('feat!: x')], cfg.bumpMap)).toBe('major')
    expect(deriveSemverBump([c('fix: x', 'BREAKING CHANGE: nope')], cfg.bumpMap)).toBe('major')
  })
  it('takes the max', () => {
    expect(deriveSemverBump([c('fix: x'), c('feat: y'), c('docs: z')], cfg.bumpMap)).toBe('minor')
  })
})

describe('computeNextVersion', () => {
  const cfg = defaultConfig()
  it('no commits → no release', () => {
    expect(computeNextVersion('1.0.0', [], cfg)).toEqual({ next: '1.0.0', level: 'none' })
  })
  it('feat from 0.1.0 → 0.2.0', () => {
    expect(computeNextVersion('0.1.0', [c('feat: x')], cfg)).toEqual({
      next: '0.2.0',
      level: 'minor',
    })
  })
  it('breaking change always → major', () => {
    expect(computeNextVersion('1.2.3', [c('feat!: x')], cfg)).toEqual({
      next: '2.0.0',
      level: 'major',
    })
  })
})

describe('computeNextVersion - removed bump options', () => {
  // A config object built by hand never passes through mergeConfig, so the
  // casts stand in for a JavaScript caller that still sets the old options.
  const withRemoved = (extra: Record<string, unknown>): ChangelogConfig =>
    ({ ...defaultConfig(), ...extra }) as ChangelogConfig

  it('treats bumpMode "semver" as a no-op', () => {
    expect(
      computeNextVersion('0.1.0', [c('feat: x')], withRemoved({ bumpMode: 'semver' })),
    ).toEqual({ next: '0.2.0', level: 'minor' })
  })

  it('stops on the removed modes instead of deriving a semver version', () => {
    for (const bumpMode of ['commit-count', 'custom']) {
      expect(() =>
        computeNextVersion('0.0.3', [c('fix: a'), c('fix: b')], withRemoved({ bumpMode })),
      ).toThrow(new RegExp(`bumpMode "${bumpMode}" is not supported.*bumpMap.*--release-as`))
    }
  })

  it('stops on a customBump function', () => {
    expect(() =>
      computeNextVersion('1.0.0', [c('feat: x')], withRemoved({ customBump: () => '9.9.9' })),
    ).toThrow(/customBump is not supported.*bumpMap.*--release-as/)
  })

  it('stops before a forced version too', () => {
    expect(() =>
      computeNextVersion('1.0.0', [], withRemoved({ bumpMode: 'commit-count' }), {
        releaseAs: '2.0.0',
      }),
    ).toThrow(/bumpMode "commit-count" is not supported/)
  })
})

describe('computeNextVersion options', () => {
  it('uses config.prerelease or the preid option', () => {
    const cfg: ChangelogConfig = { ...defaultConfig(), prerelease: 'beta' }
    expect(computeNextVersion('1.2.3', [c('feat: x')], cfg).next).toBe('1.3.0-beta.0')
    expect(computeNextVersion('1.2.3', [c('feat: x')], defaultConfig(), { preid: 'rc' }).next).toBe(
      '1.3.0-rc.0',
    )
  })

  it('caps breaking changes at minor before 1.0 when bumpMinorPreMajor is on', () => {
    const cfg: ChangelogConfig = { ...defaultConfig(), bumpMinorPreMajor: true }
    expect(computeNextVersion('0.4.2', [c('feat!: x')], cfg)).toEqual({
      next: '0.5.0',
      level: 'minor',
    })
    expect(computeNextVersion('1.4.2', [c('feat!: x')], cfg)).toEqual({
      next: '2.0.0',
      level: 'major',
    })
    expect(computeNextVersion('0.0.12', [c('feat!: x')], cfg).next).toBe('0.1.0')
  })

  it('releaseAs forces a version, even with no commits', () => {
    expect(computeNextVersion('0.9.3', [], defaultConfig(), { releaseAs: '1.0.0' })).toEqual({
      next: '1.0.0',
      level: 'major',
    })
    expect(() => computeNextVersion('1.0.0', [], defaultConfig(), { releaseAs: '0.9.0' })).toThrow(
      /must be greater/,
    )
    expect(() => computeNextVersion('1.0.0', [], defaultConfig(), { releaseAs: 'nope' })).toThrow()
  })
})
