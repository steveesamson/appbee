# Releasing appbee

Releases are made by two GitHub Actions workflows. You never edit the version by hand.

1. **Prepare release** ([`prepare-release.yml`](.github/workflows/prepare-release.yml)). In the repository's **Actions** tab, choose _Prepare release_ → _Run workflow_ and pick `patch`, `minor` or `major`. It:
   1. checks that `package.json` is at the version npm has;
   2. checks the bump is allowed (see below), and stops if it is too small;
   3. bumps `package.json`;
   4. adds `src/doc-versions/vX.Y.Z/` for the new version (see [Docs versions](#docs-versions));
   5. formats `README.md`, regenerates the new version's docs page from it and rebuilds the docs site in `docs/` (with `BASE_PATH=/appbee`), so the site shows the new version;
   6. runs `check`, `lint` and `test`;
   7. opens a **Release vX.Y.Z** pull request. Its description has the compatibility report.
2. **Publish** ([`publish.yml`](.github/workflows/publish.yml)). Merging the release pull request starts it. Only that merge publishes: the workflow looks up the pull request each change to `package.json` on `main` came from, and does nothing unless it is a `release/vX.Y.Z` pull request from this repository with `package.json` at that version. A version bumped by hand, or a dependency update, never publishes. It checks the bump again, runs the checks, publishes to npm with provenance, then tags `vX.Y.Z` and creates the GitHub Release with generated notes. GitHub Pages serves `docs/` from `main`, so the docs site updates at the same time.

## Which bump is allowed

`scripts/release-check.mjs` works out the smallest bump the changes since the last release allow. You can always choose a bigger one, never a smaller one. It looks at:

| Check                                                                                                      | Smallest bump                   |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Only documentation (`*.md`, `docs/`, `src/routes/`, `src/doc-versions/`, `static/`) and formatting changed | patch (nothing else is checked) |
| An export of the last release was removed                                                                  | major                           |
| An export's type changed so that existing code may not compile (see below)                                 | major                           |
| A commit since the last release is marked breaking                                                         | major                           |
| A test from the last release fails against the new code                                                    | major                           |
| New exports were added                                                                                     | minor                           |
| None of the above                                                                                          | patch                           |

You can run it locally, which downloads the last release from npm to compare:

```bash
TEST=true node scripts/release-check.mjs --bump minor
```

### Types

The public types of the last release (from npm) and the current code (built with `svelte-package`) are compared export by export, from `dist/index.d.ts`:

- **Values** (functions such as `serve`, `Route` and the `define*` helpers): the new one must be usable wherever the old one was.
- **Types** (interfaces, type aliases) are checked both ways: as **output**, values the library returns must still fit code typed with the old type; as **input**, values users build with the old type must still be accepted.

So a type change that is safe for callers but breaks code implementing or building the type still counts as major.

### The old tests

The tests of the last release (its `*.test.ts` files) are copied in next to the current code with a `.compat` infix and run against it, then removed. They run with `TEST=true`, like the regular tests, so the test app's `.ts` files load.

### Marking a change breaking

Not every breaking change shows in the types or the old tests. Mark such a commit with a line in its message:

```text
BREAKING: SQL update no longer accepts $set; put the values in data
```

A conventional-commit subject with `!` (e.g. `feat(models)!: ...`) works too.

### Accepting a reported change

If the check reports a change you have decided is not breaking in practice, record it in `.release/compat-exceptions.json`, keyed by the last release's version so it stops applying after the next release. The file is reviewed like any other change:

```json
{
	"2.0.0": {
		"api": [{ "export": "AppConfig", "check": "input", "reason": "Why this is safe" }],
		"tests": [{ "name": "Full test name from the report", "reason": "Why this is safe" }],
		"commits": [
			{ "sha": "Commit marked breaking (7 characters or more)", "reason": "Why this is safe" }
		]
	}
}
```

`check` is `value`, `output` or `input`, as shown in the report.

## Checks on every push

The CI workflow ([`ci.yml`](.github/workflows/ci.yml)) runs on pull requests and pushes to `main`: lint, the type check, the unit tests and the package build in one job, and the integration tests against SQLite, PostgreSQL, MySQL, MongoDB and Redis in another.

## Docs versions

The docs site keeps the docs of every release. Each lives in its own folder, `src/doc-versions/vX.Y.Z/docs.md`. The site shows the newest at `/` and each one at `/vX.Y.Z`, and the version select in the header switches between them. A released version's folder is never edited.

The newest folder's page is generated from `README.md` (`pnpm docs:sync`, also run by `pnpm build`). Edit `README.md` only. Its diagrams are the SVG files in `diagrams/`, shown with `![What it shows](diagrams/name.svg)`; `docs:sync` copies them into the version's folder, so an older version keeps its own. `pnpm lint` fails if the page or a diagram is out of date.

`docs:sync` writes only a folder newer than the last release (`package.json`'s version between releases): a draft for the coming release. After a release, the first change to `README.md` needs a new draft, started from the newest folder:

```bash
node scripts/docs-version.mjs 2.1.1
pnpm docs:sync
```

Until then `docs:sync` and `pnpm lint` stop with a message saying so. Pick any number above the last release: _Prepare release_ renames the draft to the version it releases (`node scripts/docs-version.mjs "$VERSION" --released "$BASE_VERSION"`). With no draft it copies the newest folder, so every release has docs of its own even when they did not change. The script refuses a version older than the newest folder and more than one draft.

## One-time setup

- **npm:** on npmjs.com, `appbee` → Settings → Trusted publishing: add GitHub Actions, repository `steveesamson/appbee`, workflow `publish.yml`.
- **GitHub:** Settings → Actions → General → turn on _Allow GitHub Actions to create and approve pull requests_.
- **GitHub Pages:** Settings → Pages → Deploy from a branch, `main`, folder `/docs`.

## If something fails

- **Prepare release failed:** nothing was published. Fix the cause and run it again. A `release/vX.Y.Z` branch left without a pull request is replaced; if its pull request is open, merge or close it first.
- **Publish failed before publishing:** if it was a passing problem (the npm registry, a flaky test), re-run the failed run. Otherwise fix the cause on `main` without changing `package.json`, then run _Publish to npm_ by hand from the Actions tab. A manual run publishes only if the last change to `package.json` on `main` is the release pull request's merge, and it publishes `main` as it is then, fixes included.
- **Published, but the GitHub Release is missing:** run _Publish to npm_ by hand. It skips publishing a version npm already has and creates the missing tag and Release at the current `main` commit (with the same check on the last change to `package.json`).
