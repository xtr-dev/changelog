# @xtr-dev/changelog

[![npm version](https://img.shields.io/npm/v/@xtr-dev/changelog.svg)](https://www.npmjs.com/package/@xtr-dev/changelog)
[![npm downloads](https://img.shields.io/npm/dm/@xtr-dev/changelog.svg)](https://www.npmjs.com/package/@xtr-dev/changelog)
[![license](https://img.shields.io/npm/l/@xtr-dev/changelog.svg)](https://github.com/xtr-dev/changelog/blob/main/LICENSE)

`xtr-changelog` reads the [conventional commits](https://www.conventionalcommits.org) since the last release, derives the next version from them and writes the release: an entry in `changelog/versions.json` and, when configured, `CHANGELOG.md`, the `version` in `package.json`, a release commit, a tag and a push.

It is for a repository that releases one package (or one package of a monorepo per run) and whose commit subjects, or squash-merge titles, follow the convention. It does not publish to npm. [Limits](#limits) lists what else it leaves out.

It comes as a CLI, a GitHub Action and a library. It needs Node 20 or later and `git`, is ESM-only and has no runtime dependencies.

## Quick start

### 1. Install

```bash
npm i -D @xtr-dev/changelog
```

### 2. Create a config

```bash
npx xtr-changelog init
```

```
✓ wrote /path/to/repo/changelog.config.json
```

The file turns on all three outputs: `changelog/versions.json`, `CHANGELOG.md` and the `version` in `package.json`. Without a config file, only `changelog/versions.json` is written.

Commit it, and tag the commit with the version the package has now (1.0.0 in this example):

```bash
git add -A
git commit -m "chore: add changelog config"
git tag v1.0.0
```

The commit is needed because `release` refuses to create a release commit while the working tree has uncommitted or untracked files. The tag is where the next release starts, so skip it when the repository already has `v<version>` tags. Without any such tag, the first release lists every conventional commit in the history.

### 3. Preview the next release

To try it, add three commits:

```bash
git commit --allow-empty -m "feat(api): add /healthz endpoint"
git commit --allow-empty -m "fix(cli): handle empty input"
git commit --allow-empty -m "docs: add README example"
```

```bash
npx xtr-changelog preview
```

```
▸ next release  1.0.0 → 1.1.0 (minor)

  Features (1)
    • api: add /healthz endpoint (dc08121)

  Fixes (1)
    • cli: handle empty input (4ebd61e)

  Other (1)
    • add README example (7d1a9c0)
```

`preview` writes nothing.

### 4. Release

```bash
npx xtr-changelog release --push
```

```
✓ released 1.0.0 → 1.1.0 (minor)
  • wrote /path/to/repo/changelog/versions.json
  • wrote /path/to/repo/CHANGELOG.md
  • wrote /path/to/repo/package.json
  • wrote /path/to/repo/package-lock.json
  • commit
  • tag v1.1.0
  • pushed
```

The files are committed as `chore(release): v1.1.0 [skip ci]`, the commit is tagged `v1.1.0`, and both are pushed to `origin`.

`release` without flags is a dry run that prints the preview. `--execute` writes the files and stops there, `--commit` also commits them, `--tag` also tags, and `--push` also pushes.

### 5. Release from CI

In `.github/workflows/release.yml`:

```yaml
name: Release
on:
  push:
    branches: [main]

permissions:
  contents: write

jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with: { fetch-depth: 0 }
      - uses: xtr-dev/changelog@v0
        with:
          github-release: true   # optional: also create a GitHub Release
```

Every push to `main` now cuts a release when a commit since the last release calls for one. `fetch-depth: 0` is required, because a shallow clone has no tags.

The release commit does not start the workflow again, because GitHub starts no workflow for a push made with the default `GITHUB_TOKEN`, and it skips `push` workflows when the head commit message contains `[skip ci]`.

`@v0` is a tag that moves to the latest 0.x release. To pin one release, use its tag, for example `@v0.0.29`. [GitHub Action](#github-action) lists the inputs and outputs.

## Limits

- Only commits with a conventional subject (`type(scope): description`) count. Merge commits and other subjects are skipped without a warning, so with squash merges the pull request title decides what is released.
- Trailers such as `BREAKING CHANGE:` are read from the last paragraph of the commit message only. A `BREAKING CHANGE:` line followed by a blank line and a `Co-authored-by:` line is not seen, and the commit is not treated as breaking. See [Trailers](#trailers).
- In `commit-count` mode the version says how many commits were released, not what kind. See [Bump modes](#bump-modes).
- One run releases one package, and nothing updates the packages that depend on it.
- The tool does not publish to npm. Only the GitHub Action can create a GitHub Release.
- With `versions.json` on, `CHANGELOG.md` is rebuilt on every release. Edits made in it are lost, and so is a `CHANGELOG.md` that existed before the first release. See [`CHANGELOG.md`](#changelogmd).
- Every release also removes trailers and author names that the config does not store from the entries of earlier releases. See [Entries written by older versions](#entries-written-by-older-versions).
- `preview --json` and `release --json` print the full message, all trailers and the author name of every scanned commit, and the GitHub Action echoes that into the workflow log. See [`--json` output](#--json-output).
- Links in `CHANGELOG.md` use GitHub's URL layout (`/commit/<sha>`, `/issues/<n>`, `/compare/<a>...<b>`), and release dates are UTC dates.
- A `changelog.config.ts` is not loaded. See [Config](#config).

## CLI

```
xtr-changelog — conventional-commits-driven releases

Usage
  xtr-changelog <command> [options]

Commands
  preview                     Show what the next release would contain (no writes)
  release                     Apply the release
  unreleased                  Print the would-be next entry as JSON
  notes [version]             Print a release's notes as markdown (default: newest)
  scrub                       Remove dropped trailers and author names from stored entries
  init                        Scaffold config
  help                        Show this help

Common options
  --cwd <path>                Working directory (default: process.cwd)
  --json                      Emit JSON instead of human-readable text
  --no-color                  Disable colored output
  -v, --version               Print the xtr-changelog version

Versioning options (preview, unreleased, release)
  --preid <id>                Cut a pre-release, e.g. beta → 1.3.0-beta.0
  --release-as <version>      Release exactly this version (e.g. 1.0.0)

Release options
  --execute                   Actually write files (default: dry-run; also for scrub)
  --commit                    Create a release commit (implies --execute)
  --tag                       Create an annotated tag (implies --commit)
  --push                      Push commit + tag (implies --tag)
  --remote <name>             Remote to push to (default: origin)
  --branch <name>             Branch to push (default: current branch)
  --message <tpl>             Commit message template; {version} is substituted

Exit codes
  0  success (released or nothing to do)
  1  error
```

This is the output of `xtr-changelog help`. `-h` and `--help` print the same text after any command. There is no help per command.

- `release` without `--execute`, `--commit`, `--tag` or `--push` is the same as `preview`. When no commit calls for a release it prints `nothing to release` and exits 0.
- `--commit`, `--tag` and `--push` need a clean working tree. With uncommitted or untracked files `release` exits with `working tree must be clean before committing a release`. `--execute` alone has no such check.
- `--push` runs `git push --atomic --follow-tags <remote> <branch>`.
- `--message` sets `releaseCommitMessage` for one run.
- `unreleased` prints the entry that the next release would write as one line of JSON, or `{"released":false}` when there is nothing to release.
- `notes` prints the changes of a recorded release without the version heading, for use as a GitHub Release body. The version may carry the tag prefix (`v1.1.0`). It exits 1 when that version is not recorded.
- `init` exits 1 when `changelog.config.json` exists.
- An unknown command, an unknown flag (`--exceute`) or a flag that does not apply to the command (`preview --push`) is an error.
- Colors and the symbols `▸ • ✓` are used when stdout is a terminal. Otherwise the output is plain text with `> * OK`. `--no-color`, `--json`, a non-empty `NO_COLOR` or `FORCE_COLOR=0` turn colors off, and `FORCE_COLOR=1` turns them on.

### `--json` output

| Command | What `--json` prints to stdout |
| --- | --- |
| `preview`, `release` | The whole result: `released`, `previousVersion`, `version`, `bumpLevel`, `entry`, `filesWritten`, `commits`, `warnings` and `git` (`committed`, `tag`, `pushed`). |
| `unreleased` | The entry only, indented. |
| `notes` | `{ "version": "...", "markdown": "..." }`. |
| `scrub` | `{ "removed": 0, "authorsRemoved": 0, "filesWritten": [] }`. |

`commits` holds every scanned commit as parsed: its subject and body, every trailer (including `Co-authored-by` lines with their addresses) and the git author name. `keepTrailers` and `includeAuthor` apply to `entry` and to the files, and do not filter `commits`. To get the entry alone, use `unreleased`.

Warnings go to stderr in every mode.

## Config

The config is the first of these found in the working directory:

1. `changelog.config.js`, `changelog.config.mjs` or `changelog.config.cjs` (the default export, or `module.exports`)
2. `changelog.config.json`
3. the `"changelog"` key in `package.json`

A `changelog.config.ts` or `changelog.config.mts` stops the run with an error, even when one of the other files exists. Compile it to JavaScript or use JSON.

The config is checked when it is loaded. An unknown key (`bumpmode`) or a wrong type (`"bumpMap": { "feat": "huge" }`) fails, and the error lists every problem found. A JSON config can point at the published schema for completion in an editor, as the file from `init` does:

```json
{ "$schema": "https://unpkg.com/@xtr-dev/changelog/schema/config.schema.json" }
```

All options are optional.

| Option | Type | Default | What it does |
| --- | --- | --- | --- |
| `bumpMode` | `'semver'`, `'commit-count'` or `'custom'` | `'semver'` | How the next version is derived. See [Bump modes](#bump-modes). |
| `customBump` | `(commits, current) => string` | unset | Required when `bumpMode` is `'custom'`. JavaScript configs only. |
| `initialVersion` | semver string | `'0.0.0'` | The previous version when no tag, `package.json` version or `versions.json` entry gives one. |
| `tagPrefix` | string | `'v'` | Prefix of release tags. Tags are read and created as `<tagPrefix><version>`. |
| `releaseCommitMessage` | string | `'chore(release): v{version} [skip ci]'` | Message of the release commit. `{version}` is replaced. Commits whose subject matches the template never count toward a release, so after changing it, release commits written with the old message count as ordinary commits. |
| `prerelease` | string of letters, digits and `-` | unset | Cut every release as a pre-release with this identifier. See [Pre-releases](#pre-releases). |
| `bumpMinorPreMajor` | boolean | `false` | While the major version is 0, a breaking change bumps the minor version. See [Leaving 0.x](#leaving-0x). |
| `bumpMap` | object of type → `'major'`, `'minor'`, `'patch'` or `'none'` | see [Bump modes](#bump-modes) | Bump level per commit type in `semver` mode. Merged over the defaults, so set a type to `'none'` to stop it from causing a release. |
| `includeTypes` | array of types, or `null` | `null` | When set, only commits of these types count. `null` means all types and an empty array means none. |
| `excludeTypes` | array of types | `[]` | Commits of these types never count. Applied after `includeTypes`. |
| `groups` | array of `{ title, key, types }` | Features (`feat`), Fixes (`fix`, `perf`), Other (the remaining default types) | The groups of an entry, in the order they appear in the markdown. `key` is the property name in `versions.json`, `title` the markdown heading. Replaces the defaults. A type in no group goes to `other`. |
| `keepTrailers` | array of trailer names | `Closes`, `Close`, `Closed`, `Fixes`, `Fix`, `Fixed`, `Resolves`, `Resolve`, `Resolved`, `Refs`, `Ref` | The trailers stored in an entry. Replaces the defaults. See [Trailers](#trailers). |
| `includeAuthor` | boolean | `false` | Store each commit's git author name in the entry. See [Author names](#author-names). |
| `output.versionsJson` | `{ path, archivePath, archiveAfter }` or `false` | `{ path: 'changelog/versions.json', archivePath: 'changelog/archive.json', archiveAfter: 10 }` | Where entries are stored. `versions.json` keeps the newest `archiveAfter` entries, older ones move to `archive.json`. All three keys are required when you set it. |
| `output.markdown` | `{ path, preamble }` or `false` | `false` | Write `CHANGELOG.md`. `preamble` is optional text placed under the `# Changelog` title, above the newest version. |
| `output.packageJson` | `{ path }` or `false` | `false` | Set `version` in `package.json`, and the root version in a `package-lock.json` next to it. |
| `repositoryUrl` | string or `false` | detected from `repository` in `package.json`, then from the `origin` remote | Base URL for links in `CHANGELOG.md`. `false` turns links off. |
| `paths` | array of paths | unset (all paths) | Only commits that touch these paths count. Relative to the working directory. See [Monorepos](#monorepos). |
| `formatter` | `(entry) => string` | unset | Replaces the markdown of one version section. JavaScript configs only. See [`CHANGELOG.md`](#changelogmd). |

Output paths are relative to the working directory. At least one output has to be on.

### Where the previous version comes from

In this order:

1. `currentVersionOverride`, which only the library accepts.
2. The highest version among the tags that start with `tagPrefix` and are reachable from `HEAD`. Tags on other branches are ignored, so a hotfix on `main` is not based on a `v2.0.0` that exists only on `next`.
3. Without such a tag, the higher of `version` in `package.json` (read even when `output.packageJson` is off) and the newest entry in `versions.json`.
4. Otherwise `initialVersion`.

The commits of the next release are the ones after that tag. Without a tag they are the ones after the commit that the newest `versions.json` entry records. If that commit is no longer in the history of `HEAD`, the tool warns and scans the whole history. A repository with neither a tag nor a `versions.json` entry also gets its whole history in the first release.

With no tag, `output.versionsJson` off and `output.packageJson` off, nothing records the released version. Every run then releases the same version again, and the tool prints a warning.

The CLI and its error messages call the previous version the "current version".

### Bump modes

**`semver`** (the default) takes the highest level among the commits. A breaking change is `major`. Other commits get the level `bumpMap` gives their type:

| Level | Types by default |
| --- | --- |
| `minor` | `feat` |
| `patch` | `fix`, `perf`, `refactor`, `revert`, `docs`, `style`, `test`, `build`, `ci`, `chore`, `a11y`, `i18n`, `security` |

A type that is not in `bumpMap` (say `wip`) causes no release, but its commits are listed in the entry when another commit does.

**`commit-count`** adds one to the patch version for every commit that counts: 4 commits take `0.0.3` to `0.0.7`. `bumpMap` is not used, so a `feat` and a `docs` commit weigh the same, and a squash merge counts as one commit. A breaking change still gives one major bump for the whole release. The version tells a reader how many commits went in and nothing about compatibility, which fits a project that releases on every push and makes no promise yet about its API.

**`custom`** calls your `customBump` with the parsed commits and the previous version. It returns the next version, or the previous version to skip the release. It needs a JavaScript config, for example `changelog.config.mjs`:

```js
/** @type {Partial<import('@xtr-dev/changelog').ChangelogConfig>} */
export default {
  bumpMode: 'custom',
  customBump: (commits, current) =>
    commits.some((c) => c.scope === 'api') ? '2.0.0' : current,
}
```

In every mode, a commit and its revert that fall in the same release cancel each other, provided the revert's body has git's `This reverts commit <sha>` line. A revert of a commit that was already released counts as type `revert`, also with git's own `Revert "…"` subject.

### Pre-releases

```bash
npx xtr-changelog release --push --preid beta   # 1.2.3 and a feat → 1.3.0-beta.0
npx xtr-changelog release --push --preid beta   # after a fix       → 1.3.0-beta.1
npx xtr-changelog release --push                # after another fix → 1.3.0
```

A pre-release already stands for the bump that started it. On `1.3.0-beta.1` a fix or a feature moves the counter to `1.3.0-beta.2`, and a breaking change starts `2.0.0-beta.0`. A run without `--preid` releases the stable version.

Each of these runs needs at least one new commit. To release `1.3.0` from `1.3.0-beta.1` with no commit in between, pass `--release-as 1.3.0`.

Set `prerelease: 'beta'` in the config of a branch that only cuts pre-releases.

### Leaving 0.x

A breaking change on 0.x releases 1.0.0. With `bumpMinorPreMajor: true` it bumps the minor version as long as the major version is 0, and you leave 0.x when you choose to:

```bash
npx xtr-changelog release --push --release-as 1.0.0
```

`--release-as` releases exactly that version, also when no commit calls for a release. The version has to be higher than the previous one.

### Monorepos

To release one package of a monorepo, give it its own config with `paths` and a `tagPrefix` of its own. In `packages/a/changelog.config.json`:

```json
{ "tagPrefix": "pkg-a@v", "paths": ["."], "releaseCommitMessage": "chore(release): pkg-a@v{version} [skip ci]" }
```

```bash
npx xtr-changelog release --cwd packages/a --push
```

Only commits that touch `packages/a` count, the tag is `pkg-a@v1.2.0`, and the output files are written inside `packages/a`. Each package is released by its own run. To release several packages together and keep their dependency ranges in step, use a tool built for that, such as changesets.

## Trailers

Trailers are read from the last paragraph of a commit message, the lines after its last blank line:

```
fix(api): handle empty input

Reject requests without a body instead of crashing.

BREAKING CHANGE: an empty body is now a 400
Closes #12
Co-authored-by: Jane Doe <jane@example.com>
Signed-off-by: Jane Doe <jane@example.com>
```

Every line of that paragraph has to be a trailer: `Name: value` or `Name #123`, with a name that starts with a capital letter. An indented line continues the trailer above it. If one line is anything else, the paragraph is taken as body text and the commit has no trailers.

A trailer named `BREAKING CHANGE`, `BREAKING-CHANGE` or `BREAKING` makes the commit a breaking change, and its text is printed in the Breaking section of the markdown.

Because only the last paragraph is read, this commit is released as an ordinary fix:

```
fix(api): handle empty input

BREAKING CHANGE: an empty body is now a 400

Co-authored-by: Jane Doe <jane@example.com>
```

A `!` in the subject (`fix(api)!: handle empty input`) marks a breaking change wherever the trailers are. Other things that are not read as trailers are a lower-case `closes #12` and a `Closes #12` on the last line of a body paragraph.

### Which trailers are stored

`versions.json` is a published file, so an entry gets only the trailers named in `keepTrailers`. The default list holds the issue references that the markdown links: `Closes`, `Fixes`, `Resolves`, `Refs` and their variants `Close`, `Closed`, `Fix`, `Fixed`, `Resolve`, `Resolved` and `Ref`. The three breaking-change trailers are always stored. Names are compared without regard to case.

Every other trailer is left out: `Co-authored-by`, `Signed-off-by`, `Reviewed-by`, `Change-Id` and anything else that is not on the list. Whether a commit is breaking does not depend on the list.

To store one more trailer, write out the whole list, because it replaces the default:

```json
{ "keepTrailers": ["Closes", "Fixes", "Resolves", "Refs", "Reviewed-by"] }
```

The commit subject and the text of a stored trailer are stored as written. The commit body is not stored.

### Author names

The git author name of a commit is not stored by default, because it names a person or a machine account in a published file. Set `includeAuthor` to store it as `author` in each change (the name only, never the address):

```json
{ "includeAuthor": true }
```

With the option off, no entry has an `author`: not in the files, not in the output of `unreleased`, and not in the entry a `formatter` gets. The default markdown never prints the author. `customBump` gets parsed commits, where `commit.raw.author` is always the git author name.

### Entries written by older versions

Versions up to 0.0.27 stored every trailer and the author name. `release` cleans the entries already in `versions.json` and `archive.json` each time it writes a release: it removes the trailers that are not stored, and the `author` fields unless `includeAuthor` is on. Versions, dates, descriptions, hashes and the order of entries stay as they are, and so do fields the tool does not know. Taking a name off `keepTrailers` removes that trailer from stored entries at the next release in the same way.

`scrub` does this cleaning without a release:

```bash
npx xtr-changelog scrub            # count what would be removed
npx xtr-changelog scrub --execute  # rewrite versions.json and archive.json
```

```
▸ 3 trailers and 2 author names would be removed — pass --execute to write files
```

`scrub` writes those two files and nothing else. It runs no git command and leaves `CHANGELOG.md` alone, so commit the result yourself.

## `CHANGELOG.md`

```markdown
# Changelog

## [2.0.0](https://github.com/o/r/compare/v1.4.1...v2.0.0) - 2026-12-12

### Breaking
- **api:** remove legacy fields ([983d454](https://github.com/o/r/commit/983d4545ef1c99fa33b2076d8d97e13d93d9f604)), refs [#7](https://github.com/o/r/issues/7)
  The v1 endpoints are gone; use /v2.

### Features
- **cli:** support --json output ([#12](https://github.com/o/r/issues/12)) ([77a35d8](https://github.com/o/r/commit/77a35d8e704ab77f681d38a717a2e67a08460586)), closes [#9](https://github.com/o/r/issues/9)
```

- A breaking change is listed once, under Breaking, with the text of its breaking-change trailer.
- `#123` in a description becomes an issue link, and so do the numbers in `Closes`, `Fixes`, `Resolves` and `Refs` trailers (and their variants). Links need a repository URL. Without one the same text is written without links.
- The heading of a version links to a comparison with the version below it. The oldest version in the file has no such link.
- With `output.versionsJson` on, the whole file is rebuilt from `versions.json` and `archive.json` on each release. To change an old line, edit the entry in `versions.json`, because an edit in `CHANGELOG.md` is overwritten. A `CHANGELOG.md` from before the first release is overwritten too, so move it to another file first if you want to keep it.
- With `output.versionsJson` off, the new section is inserted above the newest one and the rest of the file is kept.
- `formatter(entry)` returns the markdown of one version section, heading included, in place of the default. The entry is what `versions.json` holds, so it has no `author` unless `includeAuthor` is on.

## `versions.json` schema

The entry behind the markdown above:

```json
{
  "$schema": "https://unpkg.com/@xtr-dev/changelog/schema/versions.schema.json",
  "schemaVersion": 2,
  "versions": [
    {
      "version": "2.0.0",
      "date": "2026-12-12",
      "commit": "983d454",
      "breaking": true,
      "groups": {
        "breaking": [
          {
            "type": "feat",
            "scope": "api",
            "description": "remove legacy fields",
            "commit": "983d454",
            "hash": "983d4545ef1c99fa33b2076d8d97e13d93d9f604",
            "breaking": true,
            "notes": [
              { "title": "BREAKING CHANGE", "text": "The v1 endpoints are gone; use /v2." },
              { "title": "Refs", "text": "#7" }
            ]
          }
        ],
        "features": [
          {
            "type": "feat",
            "scope": "api",
            "description": "remove legacy fields",
            "commit": "983d454",
            "hash": "983d4545ef1c99fa33b2076d8d97e13d93d9f604",
            "breaking": true,
            "notes": [
              { "title": "BREAKING CHANGE", "text": "The v1 endpoints are gone; use /v2." },
              { "title": "Refs", "text": "#7" }
            ]
          },
          {
            "type": "feat",
            "scope": "cli",
            "description": "support --json output (#12)",
            "commit": "77a35d8",
            "hash": "77a35d8e704ab77f681d38a717a2e67a08460586",
            "breaking": false,
            "notes": [{ "title": "Closes", "text": "9" }]
          }
        ]
      }
    }
  ]
}
```

- `versions` is newest first. An entry's `commit` is the short hash of the newest commit in the release, or `null` for a `--release-as` release without commits, which also has empty `groups`.
- `groups` has one key per group that has changes, plus `breaking` when the release has a breaking change. A breaking change is in `groups.breaking` and also in the group of its type, so skip the changes with `"breaking": true` outside `groups.breaking` when you render a list.
- `notes` holds the stored trailers of the commit (see [Which trailers are stored](#which-trailers-are-stored)). The text is what followed the name: `Refs: #7` gives `"#7"`, `Closes #9` gives `"9"`.
- With `includeAuthor: true` each change also has `"author"`, the git author name.

`archive.json` has the same shape. Both validate against [`schema/versions.schema.json`](schema/versions.schema.json), published at `https://unpkg.com/@xtr-dev/changelog/schema/versions.schema.json`.

To use the next entry at build time, before it is released:

```bash
npx xtr-changelog unreleased > whats-new.json
```

## GitHub Action

```yaml
permissions:
  contents: write

steps:
  - uses: actions/checkout@v6
    with: { fetch-depth: 0 }
  - uses: xtr-dev/changelog@v0
    id: release
    with:
      github-release: true
  - if: steps.release.outputs.released == 'true'
    run: echo "released ${{ steps.release.outputs.version }}"
```

The action sets up Node, sets the git committer, installs the CLI from npm and runs `xtr-changelog release --execute --json` with the flags the inputs ask for. It prints that JSON in the workflow log (see [`--json` output](#--json-output) for what it contains). It does not publish to npm.

| Input | Default | What it does |
| --- | --- | --- |
| `node-version` | `22` | Node.js version to set up. |
| `cwd` | `.` | Working directory. |
| `package-version` | the version of the action's own ref | npm version of `@xtr-dev/changelog` to install. `local` installs nothing and runs `npx --no-install xtr-changelog` in `cwd`. |
| `commit` | `true` | Create the release commit. |
| `tag` | `true` | Create the tag. Also creates the commit, whatever `commit` says. |
| `push` | `true` | Push the commit and the tag. Also commits and tags, whatever `commit` and `tag` say. |
| `remote` | `origin` | Remote to push to. |
| `branch` | the current branch | Branch to push. |
| `message` | `chore(release): v{version} [skip ci]` | Release commit message. `{version}` is replaced. |
| `preid` | empty | Cut a pre-release with this identifier, for example `beta`. |
| `release-as` | empty | Release exactly this version. |
| `github-release` | `false` | Create a GitHub Release for the new tag, with the output of `notes` as its body. Needs `tag` and `push`, and is skipped with a warning without them. A version with a `-` in it is marked as a pre-release. |
| `github-token` | `github.token` | Token used to create the GitHub Release. Needs `contents: write`. |
| `git-user-name` | `github-actions[bot]` | Git committer name. |
| `git-user-email` | `41898282+github-actions[bot]@users.noreply.github.com` | Git committer email. |

To write the files without any git step, set `commit`, `tag` and `push` all to `false`.

| Output | Value |
| --- | --- |
| `released` | `true` when a release was cut, otherwise `false`. |
| `version` | The new version, or the previous version when nothing was released. |
| `previous-version` | The previous version. |
| `tag` | The tag that was created, or empty. |
| `changes-json` | The new entry as JSON, or empty when nothing was released. |
| `release-url` | URL of the GitHub Release, when one was created. |

Inputs reach the scripts as environment variables, so a `message` with quotes or `$(...)` in it is used as written and never executed.

## Library

```ts
import { loadConfig, preview, release } from '@xtr-dev/changelog'

const cwd = process.cwd()
const config = await loadConfig(cwd)

const next = await preview({ cwd, config })
if (next.released) console.log(`${next.previousVersion} -> ${next.version}`)

// Writes the output files, then commits and tags. `push: true` would also push.
const result = await release({ cwd, config, git: { tag: true } })
console.log(result.filesWritten, result.git)
```

`preview` and `release` take `{ cwd, config, preid?, releaseAs?, currentVersionOverride?, now? }` and return the result that `--json` prints. `release` also takes `git: { commit?, tag?, push?, remote?, branch? }`. Without `git` it writes the files and runs no git step. It throws when a git step is asked for and the working tree is not clean.

| Export | What it does |
| --- | --- |
| `preview`, `release` | The `preview` and `release` commands. |
| `releaseNotes` | Markdown of a recorded version without its heading, or `null`. The `notes` command. |
| `scrub` | The `scrub` command. |
| `loadConfig`, `mergeConfig`, `defaultConfig` | Load the config of a directory, merge a partial config over a full one (and validate it), and get the defaults. `DEFAULT_BUMP_MAP`, `DEFAULT_GROUPS` and `DEFAULT_KEEP_TRAILERS` are the default values. |
| `parseCommit` | Turn `{ hash, shortHash, author, date, subject, body }` into a `ParsedCommit`. `ParsedCommit.notes` lists every trailer of the commit, stored or not. |
| `filterCommits`, `cancelReverts` | Drop merge commits, commits without a conventional subject and excluded types. `filterCommits` calls `cancelReverts`, which removes a commit together with its revert. |
| `computeNextVersion`, `deriveSemverBump`, `maxBump` | The next version for a list of parsed commits, and the bump levels behind it. |
| `buildVersionEntry` | Build the entry for a version from parsed commits. |
| `formatVersionMarkdown`, `buildChangelogMarkdown`, `insertChangelogSection` | Render one entry, render a whole `CHANGELOG.md`, or insert one entry into an existing file. |
| `isKeptTrailer`, `keptNotes`, `scrubEntries` | Decide which trailers are stored, and remove the others (and author names, unless `includeAuthor` is passed) from existing entries. |
| `readVersionsFile`, `readArchiveFile`, `emptyVersionsFile`, `emptyArchiveFile`, `rotate`, `writeJson` | Read, rotate and write `versions.json` and `archive.json`. |
| `normalizeRepositoryUrl` | Turn `git@github.com:o/r.git`, `github:o/r` and similar into an `https://` base URL. |
| `releaseCommitPattern` | The regular expression that recognises release commits for a message template. |
| `parseSemver`, `formatSemver`, `isValidSemver`, `compareSemver`, `inc`, `incPatchBy` | The semver helpers the tool uses. |

The function that reads commits from git is not exported. A flow built from these parts has to read the log itself and pass each commit to `parseCommit`.

The types `ChangelogConfig`, `ReleaseInput`, `ReleaseResult`, `VersionEntry`, `VersionEntryChange`, `ParsedCommit` and the others in [`src/types.ts`](src/types.ts) are exported. `ChangelogConfig` is the full config with every required option set, so type a config file as `Partial<ChangelogConfig>`.

## Troubleshooting

- **`no release`, or a release that starts from the wrong version.** The previous version is the highest tag with `tagPrefix` that is reachable from `HEAD`. In CI the tags have to be fetched: `actions/checkout` needs `with: { fetch-depth: 0 }`.
- **The same version is released again and again.** No tag was found, and neither `output.versionsJson` nor `output.packageJson` is on, so nothing records the version. The tool prints a warning to stderr when this happens. Turn one of those outputs on or tag the releases (`--tag`).
- **`working tree must be clean before committing a release`.** Commit or ignore every changed and untracked file first, including build output and `node_modules`.
- **A `BREAKING CHANGE:` line did not give a major version.** It was not in the last paragraph of the commit message, or that paragraph has a line that is not a trailer. See [Trailers](#trailers).
- **The release commit starts another release run.** This can happen when the push uses a personal access token and `message` no longer contains `[skip ci]`. That run releases nothing, because release commits never count. To stop it from starting, keep `[skip ci]` in the message or add `if: "!contains(github.event.head_commit.message, 'chore(release)')"` to the job.
- **The branch requires signed commits.** The action does not sign the release commit. Set `commit`, `tag` and `push` to `false`, and commit, sign and push the written files in a step of your own.

## Development

```bash
npm ci
npm run check          # lint (Biome), typecheck (src and tests) and tests
npm run test:coverage
npm run build
```

## License

MIT
