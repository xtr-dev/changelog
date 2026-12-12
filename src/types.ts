export type BumpLevel = 'major' | 'minor' | 'patch' | 'none'
export type BumpMode = 'semver' | 'commit-count' | 'custom'

export interface RawCommit {
  hash: string
  shortHash: string
  author: string
  date: string
  subject: string
  body: string
}

export interface CommitNote {
  /** Trailer token, e.g. 'BREAKING CHANGE', 'Closes', 'Refs', 'Co-authored-by' */
  title: string
  text: string
}

export interface ParsedCommit {
  raw: RawCommit
  type: string
  scope: string | null
  description: string
  body: string
  breaking: boolean
  /** Reasons it's a breaking change ('!' marker, BREAKING CHANGE footer) */
  breakingReasons: string[]
  /**
   * Every trailer in the commit's footer block, including ones that are not
   * stored in the changelog (see ChangelogConfig.keepTrailers).
   */
  notes: CommitNote[]
  /** True for `Merge ...` commits — usually filtered out before formatting */
  isMerge: boolean
  /** True for `revert: ...` commits */
  isRevert: boolean
  /** Was the commit unparseable as a conventional commit? */
  unconventional: boolean
}

export interface VersionEntryChange {
  type: string
  scope: string | null
  description: string
  commit: string
  /** Full SHA, used for commit links. Absent in entries written by older versions. */
  hash?: string
  /** Git author name. Written only when ChangelogConfig.includeAuthor is on. */
  author?: string
  breaking: boolean
  /** The commit's trailers that are on the keepTrailers list, plus breaking-change footers. */
  notes: CommitNote[]
}

export interface VersionEntryGroups {
  /** Only present if non-empty. */
  breaking?: VersionEntryChange[]
  features?: VersionEntryChange[]
  fixes?: VersionEntryChange[]
  other?: VersionEntryChange[]
  /** User-defined groups via config. */
  [key: string]: VersionEntryChange[] | undefined
}

export interface VersionEntry {
  version: string
  date: string
  /** Short SHA of the last commit included in this release. */
  commit: string | null
  breaking: boolean
  groups: VersionEntryGroups
}

export interface VersionsFile {
  $schema?: string
  schemaVersion: 2
  versions: VersionEntry[]
}

export interface ArchiveFile {
  $schema?: string
  schemaVersion: 2
  versions: VersionEntry[]
}

export interface GroupDef {
  /** Human-readable title used in markdown headings (e.g. 'Features'). */
  title: string
  /** Stable key in versions.json#groups (e.g. 'features'). */
  key: string
  /** Conventional commit types that fall into this group. */
  types: string[]
}

export interface ChangelogConfig {
  /** Bumping strategy. Default 'semver'. */
  bumpMode: BumpMode

  /** Custom bump function used when bumpMode === 'custom'. */
  customBump?: (commits: ParsedCommit[], current: string) => string

  /** Starting version when no prior tags exist. Default '0.0.0'. */
  initialVersion: string

  /**
   * Cut pre-releases with this identifier (e.g. 'beta' → 1.3.0-beta.0). Unset
   * (the default) for stable releases; running without it from a pre-release
   * graduates the line (1.3.0-beta.2 → 1.3.0).
   */
  prerelease?: string

  /**
   * While the major version is 0, treat breaking changes as minor bumps
   * instead of jumping to 1.0.0. Use `--release-as 1.0.0` to leave 0.x.
   * Default false.
   */
  bumpMinorPreMajor?: boolean

  /** Map commit type → bump level (semver mode). Breaking always wins. */
  bumpMap: Record<string, BumpLevel>

  /** If non-empty, only these types are considered for bumping/output. */
  includeTypes: string[] | null

  /** Always-excluded types (applied after include). */
  excludeTypes: string[]

  /** Groups for output. Order matters — used in markdown sections. */
  groups: GroupDef[]

  /**
   * Commit trailers copied into an entry's `notes`, matched without regard to
   * case. Every other trailer (Co-authored-by, Signed-off-by, Change-Id,
   * session URLs, anything not listed) is left out, and is removed from the
   * entries already in versions.json and archive.json at the next release.
   * Breaking-change footers are always kept. Default: the issue references the
   * markdown links (Closes, Fixes, Resolves, Refs and their variants).
   */
  keepTrailers?: string[]

  /**
   * Store the git author name of each commit as `author` in its change record.
   * Default false: the name is not written, and it is removed from the entries
   * already in versions.json and archive.json at the next release. With true,
   * new entries get it and stored values are left as they are.
   */
  includeAuthor?: boolean

  /** Output targets — all opt-in. */
  output: {
    versionsJson: { path: string; archivePath: string; archiveAfter: number } | false
    markdown: { path: string; preamble: string } | false
    packageJson: { path: string } | false
  }

  /**
   * Base URL of the repository (e.g. https://github.com/o/r), used to link
   * commits, issues and version comparisons in the markdown. Detected from
   * package.json#repository or the origin remote when unset; false disables links.
   */
  repositoryUrl?: string | false

  /** Tag prefix. Default 'v'. */
  tagPrefix: string

  /**
   * Message of the release commit; {version} is substituted. Commits matching
   * it never count toward a release. Default 'chore(release): v{version} [skip ci]'.
   */
  releaseCommitMessage: string

  /**
   * Only consider commits that touch these paths (relative to cwd). Use with a
   * per-package tagPrefix to release one package of a monorepo. Default: all.
   */
  paths?: string[]

  /**
   * Override the markdown formatter for a single version entry.
   * Receives the entry; should return markdown for that section
   * (without the top-level # heading).
   */
  formatter?: (entry: VersionEntry) => string
}

export interface ReleaseInput {
  cwd: string
  config: ChangelogConfig
  /** Override "now" — used in tests. */
  now?: Date
  /** Override the current version (otherwise read from package.json or last tag). */
  currentVersionOverride?: string
  /** Cut a pre-release with this identifier; overrides config.prerelease. */
  preid?: string
  /** Release exactly this version, even with no release-worthy commits. */
  releaseAs?: string
  /**
   * Git steps for `release` to run after writing files. Each implies the ones
   * before it (push → tag → commit). The working tree must be clean.
   */
  git?: {
    commit?: boolean
    tag?: boolean
    push?: boolean
    /** Default 'origin'. */
    remote?: string
    /** Default: the current branch. */
    branch?: string
  }
}

export interface ReleaseResult {
  released: boolean
  previousVersion: string
  /** New version when released; otherwise === previousVersion. */
  version: string
  bumpLevel: BumpLevel
  entry: VersionEntry | null
  /** Files that would be (or were) written. */
  filesWritten: string[]
  /** Commits scanned for this release. */
  commits: ParsedCommit[]
  /**
   * Non-fatal problems with the release setup (e.g. no durable place to record
   * the version, so the next run would re-stamp this one). The CLI prints these
   * to stderr; they never stop a release.
   */
  warnings: string[]
  /** What `release` did in git. All false/null for `preview`. */
  git: {
    committed: boolean
    /** The tag created, if any. */
    tag: string | null
    pushed: boolean
  }
}
