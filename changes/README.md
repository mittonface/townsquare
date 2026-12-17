# Changelog fragments

Pull requests do not edit `CHANGELOG.md`: every open pull request would then
conflict whenever one merges. Instead, each pull request adds one file here:

    changes/<issue-or-pr-number>-<short-slug>.md

for example `changes/173-ci-faster-flow.md`. The file holds the entry as one
Markdown bullet (it may be a long line), in the style of `CHANGELOG.md`:

    - Deploys are faster: ... (#173)

Rules:

- One bullet per file; use several files for several entries.
- Start with the number of the issue (or pull request) the change belongs to,
  so file names are unique and entries sort predictably.
- A change that needs no entry (CI-only tweaks, typos) takes the `no changelog`
  label instead.
- Dependabot's pull requests skip the check. When a dependency update changes
  something players or storytellers notice, the pull request of our own that
  carries it (or follows it) adds the fragment.

## Cutting a release

When preparing the release pull request (develop into main), run

    npm run changelog:release

It moves every fragment (this README excepted) into the `### Unreleased`
section of `CHANGELOG.md`, newest first: highest number first, then by file
name for equal numbers, and files with no number last. The new entries go above
the ones already under "Unreleased" and the fragment files are deleted. Commit
the result in the release pull request. The `Enforce Changelog Update` check
accepts a pull request that edits `CHANGELOG.md`.
