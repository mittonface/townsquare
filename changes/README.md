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

### Notes for hosters

A change that someone running their own copy must act on (a new or renamed
environment variable, a migration that needs a step by hand, a changed port
or volume) says so in its fragment, in a sentence starting `Hosters:` at the
end of the bullet, for example:

    - Avatars can be stored on disk (#150). Hosters: set AVATAR_DIR to a mounted volume to keep them across restarts.

so the GitHub Release lists it with the change.

## Cutting a release

Cut a `release/<YYYY-MM-DD-HHMM>` branch (UTC) from develop, and on it run

    npm run changelog:release

It moves every fragment (this README excepted) into a new section of
`CHANGELOG.md` named after the branch, `### Version YYYY.MM.DD-HHMM`, at the
top, newest first: highest number first, then by file name for equal numbers,
and files with no number last. Entries still under `### Unreleased` move into
it too, and the fragment files are deleted. Running it again on the same
branch (a fix merged during the release) adds to the same section. Commit the
result in the release pull request (release branch into main). The `Enforce
Changelog Update` check accepts a pull request that edits `CHANGELOG.md`.
Elsewhere than on a release branch it uses `### Unreleased`, unless given the
release's date and time (`npm run changelog:release -- 2026-12-19-0243`).

When the release pull request merges, the Release workflow
(`.github/workflows/release.yml`) tags the merge commit `vYYYY.MM.DD-HHMM`,
publishes the self-host image to GHCR with that tag and `latest` (linux/amd64
and linux/arm64), and makes a GitHub Release whose text is that section. The
release pull request's own run builds the image without pushing it and shows
the Release text in its summary. `package.json`'s `version` is not the release
version.
