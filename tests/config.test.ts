import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { defaultConfig, loadConfig, mergeConfig } from '../src/config.js'
import type { ChangelogConfig } from '../src/types.js'

const merge = (user: unknown) => mergeConfig(defaultConfig(), user as Partial<ChangelogConfig>)

describe('mergeConfig validation', () => {
  it('accepts the defaults and a $schema key', () => {
    const cfg = merge({ $schema: 'https://example.com/schema.json' })
    expect('$schema' in cfg).toBe(false)
    expect(cfg).toEqual(defaultConfig())
  })

  it('accepts bumpMode "semver" as a no-op and leaves it out of the result', () => {
    const cfg = merge({ bumpMode: 'semver', bumpMinorPreMajor: true })
    expect('bumpMode' in cfg).toBe(false)
    expect(cfg).toEqual({ ...defaultConfig(), bumpMinorPreMajor: true })
  })

  it('stops on the removed bump modes and says what replaces them', () => {
    for (const bumpMode of ['commit-count', 'custom']) {
      let message = ''
      try {
        merge({ bumpMode })
      } catch (err) {
        message = (err as Error).message
      }
      expect(message).toMatch(/^Invalid config:/)
      expect(message).toContain(`bumpMode "${bumpMode}" is not supported`)
      expect(message).toContain('removed the commit-count and custom bump modes')
      expect(message).toContain('bumpMap')
      expect(message).toContain('--release-as')
    }
  })

  it('stops on customBump, with or without a bumpMode', () => {
    const customBump = (_commits: unknown, current: string) => current
    expect(() => merge({ customBump })).toThrow(
      /customBump is not supported.*removed the custom bump mode.*bumpMap.*--release-as/,
    )
    expect(() => merge({ bumpMode: 'semver', customBump })).toThrow(/customBump is not supported/)
    let message = ''
    try {
      merge({ bumpMode: 'custom', customBump })
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toContain('bumpMode "custom" is not supported')
    expect(message).toContain('customBump is not supported')
  })

  it('rejects unknown keys', () => {
    expect(() => merge({ bumpmode: 'semver' })).toThrow(/unknown key "bumpmode"/)
    expect(() => merge({ output: { markdwon: false } })).toThrow(/unknown output "markdwon"/)
    expect(() => merge({ output: { markdown: { path: 'x.md', preface: '' } } })).toThrow(
      /unknown key "output.markdown.preface"/,
    )
  })

  it('rejects wrong types and reports every problem at once', () => {
    let message = ''
    try {
      merge({
        bumpMode: 'fast',
        bumpMap: { feat: 'huge' },
        initialVersion: '1.0',
        excludeTypes: 'chore',
      })
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toMatch(/bumpMode must be 'semver' or left out \(got "fast"\)/)
    expect(message).toMatch(/bumpMap.feat must be one of/)
    expect(message).toMatch(/initialVersion must be a semver string/)
    expect(message).toMatch(/excludeTypes must be an array of strings/)
  })

  it('validates output shapes', () => {
    expect(() =>
      merge({
        output: { versionsJson: { path: 'v.json', archivePath: 'a.json', archiveAfter: 0 } },
      }),
    ).toThrow(/archiveAfter must be a positive integer/)
    expect(() => merge({ output: { packageJson: true } })).toThrow(
      /output.packageJson must be an object or false/,
    )
  })

  it('still requires at least one output', () => {
    expect(() => merge({ output: { versionsJson: false } })).toThrow(/At least one output/)
  })
})

describe('loadConfig', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'xtr-changelog-config-'))
    execFileSync('git', ['init', '-q'], { cwd: dir })
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('reads changelog.config.json', async () => {
    writeFileSync(join(dir, 'changelog.config.json'), JSON.stringify({ tagPrefix: 'release-' }))
    expect((await loadConfig(dir)).tagPrefix).toBe('release-')
  })

  it('reads package.json#changelog', async () => {
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ changelog: { bumpMinorPreMajor: true } }),
    )
    expect((await loadConfig(dir)).bumpMinorPreMajor).toBe(true)
  })

  it('loads an .mjs config with functions', async () => {
    writeFileSync(
      join(dir, 'changelog.config.mjs'),
      "export default { formatter: (entry) => '## ' + entry.version }\n",
    )
    const cfg = await loadConfig(dir)
    expect(typeof cfg.formatter).toBe('function')
  })

  it('stops on a removed bump mode in package.json#changelog', async () => {
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ changelog: { bumpMode: 'commit-count' } }),
    )
    await expect(loadConfig(dir)).rejects.toThrow(/bumpMode "commit-count" is not supported/)
  })

  it('stops on customBump in an .mjs config', async () => {
    writeFileSync(
      join(dir, 'changelog.config.mjs'),
      "export default { bumpMode: 'custom', customBump: (_c, v) => v }\n",
    )
    await expect(loadConfig(dir)).rejects.toThrow(/customBump is not supported/)
  })

  it('refuses TypeScript configs with a clear message', async () => {
    writeFileSync(join(dir, 'changelog.config.ts'), 'export default {}\n')
    await expect(loadConfig(dir)).rejects.toThrow(/TypeScript configs are not loaded/)
  })

  it('detects the repository URL from package.json, then the origin remote', async () => {
    expect((await loadConfig(dir)).repositoryUrl).toBeUndefined()

    execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:o/from-remote.git'], {
      cwd: dir,
    })
    expect((await loadConfig(dir)).repositoryUrl).toBe('https://github.com/o/from-remote')

    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ repository: { type: 'git', url: 'git+https://github.com/o/from-pkg.git' } }),
    )
    expect((await loadConfig(dir)).repositoryUrl).toBe('https://github.com/o/from-pkg')
  })

  it('leaves links off when repositoryUrl is false', async () => {
    execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:o/r.git'], { cwd: dir })
    writeFileSync(join(dir, 'changelog.config.json'), JSON.stringify({ repositoryUrl: false }))
    expect((await loadConfig(dir)).repositoryUrl).toBe(false)
  })
})
