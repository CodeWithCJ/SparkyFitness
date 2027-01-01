# GitHub Actions Workflows

This directory contains all GitHub Actions workflows for the SparkyFitness project.

## Workflows Overview

### CI/CD Workflows

#### `zizmor.yml`

GitHub uses `pull_request.paths` to start **Zizmor** only for changes to workflow YAML, files under `.github/actions/`, any `action.yml` or `action.yaml`, Zizmor configuration or `.github/scripts/zizmor.test.cjs`. This covers drafts and forks targeting any branch when opened, updated, reopened or marked ready. Unrelated PRs normally use no runner for this check.

Keep this check optional while it uses path filters. [GitHub can leave skipped required checks pending](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#git-diff-comparisons) and only considers the first 3,000 changed files. For larger PRs, run the local audit below.

The read-only job compares the proposed merge with its first parent. It verifies the Zizmor archive checksum and scans regular files from Git blobs offline. It runs no checked-out scripts or local actions. Repository configuration and inline ignores cannot suppress the check. Review changes to the check itself as part of the PR.

To reproduce the findings locally, use Zizmor 1.33.1 from the repository root. Run the same command on the base to compare existing reports. The regression tests also need Git, Python 3, Node and the root tooling dependencies.

```sh
git ls-files -z '.github/workflows/*.yml' '.github/workflows/*.yaml' ':(glob)**/action.yml' ':(glob)**/action.yaml' |
  xargs -0 zizmor --offline --no-config --no-ignores --strict-collection --persona auditor --
node --test .github/scripts/zizmor.test.cjs
```

Follow the annotation to the affected line and the linked rule. The check compares the rule, path, YAML location and reported value, counting duplicates. In workflows and composite actions it ignores the step number, so inserting a step above an existing finding does not flag it again. Moving the finding to another job or changing the reported value still counts as new. It fails on new findings, malformed YAML or a scanner error. Removing an existing finding cannot offset a new one. When updating Zizmor, verify the release checksum, update the version and digest in both `zizmor.yml` and `pr-validation-tests.yml`, and run the regression tests.

Two kinds of existing reports deserve special attention during review.

- `dangerous-triggers` flags privileged events even for metadata-only jobs. PR and comment automation must keep policy code on the trusted base and treat PR content as data. Release consumers require a successful release run from this repository. Keep manual rebuilds separate.
- `superfluous-actions` suggests using `gh pr create`. The pinned PR automation also maintains branches, updates existing PRs and returns the head SHA for guarded merges. Preserve these checks when changing it.

---

#### `ci-tests.yml`

**Purpose**: Run automated tests for Frontend, Backend, Mobile, and Garmin components.

**Triggers**: Pull requests (`opened`, `synchronize`, `reopened`, `ready_for_review`) and pushes to `main` branch. A new push cancels an older PR run. Draft PRs skip the jobs until they are marked ready for review.

**What it does**:

- Detects which components changed using path filters
- Runs Shared Validate, Frontend Tests, Mobile Tests and Server Tests whenever the root `package.json`, `pnpm-workspace.yaml` or `pnpm-lock.yaml` changes. A single lockfile update can affect several apps. Changes to `pnpm-workspace.yaml` or `pnpm-lock.yaml` also run both migration jobs. Fresh-install Migrations checks the Better Auth schema.
- Runs component-specific test suites:
  - **Frontend**: `pnpm run validate` + `pnpm run test:ci` (type check, lint, format, tests)
  - **Backend**: Format check, lint, tests
  - **Mobile**: Lint + `pnpm run test:ci`
  - **Garmin**: Python pytest with coverage
- Uploads coverage reports as artifacts

---

#### `issue-version-check.yml`

**Purpose**: Keep bug reports to the latest release, and help reporters who installed the mobile app from the App Store check which version they really have.

**Triggers**: Issues (`opened`, `edited`), a daily sweep and manual runs.

**What it does**:

- Labels a report `outdated-version` when it answers "No, I'm on an older version" to the latest-release question, and closes it after 7 days unless the answer changes to "Yes".
- When a report answers "App Store" to "Where did you install the mobile app from?", posts one notice and adds the `app-store-build` label. The notice asks the reporter to check Settings → About against the latest release, and says the newest build is on TestFlight first.
- The notice runs when the report opens with that answer or the answer changes to it. Other edits do not repeat it.
- The notice carries a hidden marker, and only a comment by `github-actions[bot]` with that marker counts as delivered. The step posts the notice first and adds the label after, so a rerun after a failed step posts it once and still adds the label.
- The installation-source answer does not mark a report outdated or close it.

---

#### `pr-validation.yml`

**Purpose**: Validate that PR submissions follow contribution guidelines and required checkboxes are checked.

**Triggers**: Pull request activity only (`opened`, `edited`, `synchronize`, `reopened`, `ready_for_review`, `converted_to_draft`). Review and review-comment events do not run it; the `main` ruleset enforces conversation resolution live, and the comment lists the `/bot` commands.

**What it does**:

- Analyzes changed files to detect Frontend, Backend, Mobile, and Shared changes
- Validates required checkboxes based on change type:
  - **All PRs**: Integrity & License checkbox
  - **New Features**: restores the Alignment checkbox if deleted (does not fail PR Checks)
  - **Mobile Changes**: Tested on device or emulator checkbox
  - **Web, mobile, server and shared changes**: exactly one of **Validation proof** (ticked, with an image or video in the body) or **No user-visible change** (ticked, with a reason of at least 10 characters after `Reason:`). Test output does not count.
  - **AI assistance**: exactly one of four review-depth options. The last two (partly understood / tested only) add the neutral `needs-extra-review` label, which is add-only. Owner and bots are exempt.
- Enforces the PR title prefix (`feat:`, `fix:`, `docs:`, ...), because labels and the changelog are built from it
- Fails PRs that touch more than one SQL migration under `SparkyFitnessServer/db/migrations/` (one idempotent migration per PR)
- Warns when a migration creates a table but `rls_policies.sql` was not updated
- Typecheck, lint, format, knip and tests are not checkbox items; `ci-tests.yml` enforces them
- Posts validation results as a comment on the PR, with the `/bot` commands and an explanation of the `PR Readiness` status for maintainers
- Fails the check if required checkboxes are missing
- Updates the same comment on subsequent PR events (no spam)
- Its required actions are read by `pr-followup.yml`, which reminds the author after 1 hour of inactivity and converts the PR to draft after 24 hours

Policy rules are always loaded from the PR base, never the PR head. Conversation resolution is enforced by the `main` ruleset (`required_review_thread_resolution`), so this workflow does not fail on open threads and does not run when a thread is resolved. Maintainers can use the `PR Readiness #<number>` commit status (maintained by `pr-followup.yml`) to see when open threads, CI and PR Checks are clear.

**Change Detection Logic**:

```javascript
hasFrontendChanges = files in SparkyFitnessFrontend/
hasBackendChanges = files in SparkyFitnessServer/
hasMobileChanges = files in SparkyFitnessMobile/
hasSharedChanges = files in shared/
```

**Validation Rules**:

- ❌ **ERRORS** (fail the check):
  - Missing "Integrity & License" checkbox (ALL)
  - Missing "Tested on device or emulator" checkbox (MOBILE)
  - Missing or unknown PR title prefix
  - More than one SQL migration file in the PR
  - Zero or more than one "AI assistance" option ticked
  - App changes (web, mobile, server, shared) with neither "Validation proof" nor "No user-visible change" ticked
  - Both "Validation proof" and "No user-visible change" ticked
  - "Validation proof" ticked but no image or video in the body
  - "No user-visible change" ticked without a reason
- ⚠️ **WARNINGS** (informational):
  - Migration creates a table without an `rls_policies.sql` change
  - Missing description
  - Missing linked issue

**Important**: This workflow prevents contributors from removing checkboxes. If checkboxes are removed, the validation fails.

---

#### `pr-commands.yml`

**Purpose**: Let maintainers ask the review bots for a fresh review from a PR comment.

**Triggers**: `issue_comment` created on an open pull request (top-level comments only).

**What it does**:

- Ignores bots and anyone who is not the repo owner, a member, or a collaborator
- `/bot`: posts `@coderabbitai resume` and `@strix`
- `/bot-full`: posts `@coderabbitai full review` and `@strix`
- Reacts 👍 to the command comment. CodeRabbit needs each command in its own comment and ignores `[bot]` accounts, so the workflow posts one comment per bot command using `PR_BOT_TOKEN` from the `pr-bot` environment (falling back to `github.token`).
- Command rules come from the default branch (`.github/scripts/pr-commands.cjs`), never the PR head; the job does not check out PR code.

The command rules and tests live in `.github/scripts/pr-commands.cjs` and `.github/scripts/pr-commands.test.cjs`.

---

### Release Workflows

#### `release-please.yml`

**Purpose**: Derive the next version from Conventional Commits and draft the release.

**Triggers**: Pushes to `main`, and manual workflow dispatch

**What it does**:

- Keeps a `chore: release vX.Y.Z` PR open that bumps every version file (the workspace `package.json`s, `SparkyFitnessMobile/app.json`, `helm/chart/Chart.yaml`, `version.txt`) and `CHANGELOG.md`. The bump follows SemVer: `feat:` → minor, `fix:`/`perf:` → patch, `feat!:` or a `BREAKING CHANGE:` footer → major. Commits without a conventional prefix are ignored.
- Re-formats the JSON version files on the release PR branch with Prettier, since release-please writes them with plain `JSON.stringify`
- When the release PR is merged, creates a **draft** release and its tag, and replaces the body with `.github/release-preamble.md` + GitHub's generated notes (the same body `draft-release.yml` builds)

Nothing ships until a maintainer fills in the Key Highlights and publishes the draft. The `release: published` workflows below start on that publish, but the Docker images and the Android build wait for a maintainer to approve them in the `release` environment (Actions tab, **Review deployments**). The Helm chart, the Umbrel package PR and the release notifications follow once the Docker images are pushed; the Helm chart waits for a second approval in the same environment. The Umbrel App Store submission also waits for approval, after its package PR is merged.

**Release order**: the tag is created on the release PR's merge commit, and the workflows that build the release (Docker images, Android APK, release assets, Helm chart, docs) check out that tag. Anything merged after the release PR misses the release, even if the draft is published later. Before merging it:

1. In Weblate, commit the pending translations (repository maintenance), so the last day of work reaches SparkyFitnessTranslations.
2. Run **Sync Translations** from `main` (it also runs every night), wait for it to finish, and merge its `chore(i18n): sync translations from Weblate` PR if one is open. If the summary shows that the translations PR step failed, fix the cause and run it again. "Unchanged" with no PR means there is nothing to merge, and a failure on the English PR does not block this step.
3. Wait for CI and Release Please on `main` to finish.
4. Merge the release PR and wait for its Release Please run to finish, because it rewrites the draft's body. Then add the Key Highlights and publish the draft.
5. In the Actions tab, approve the waiting `release` deployments of **Publish Docker Images** and **Build Android APK**. Approve only runs you started: the environment's secrets sign the app and push the images.

The `pull-request-header` in `release-please-config.json` repeats these steps at the top of the release PR. It is missing when the release notes are too long for a PR body, because release-please then replaces the whole body with a link to them.

Config lives in `release-please-config.json`; the current version in `.release-please-manifest.json`. It runs with the SparkyFitness-Sync app token from the `sync-app` environment (only `main` can use it), so CI runs on the release PR. The app is the only actor besides admins that the `Release tags` ruleset lets create, move or delete `v*` tags, so a workflow pushed on another branch cannot mint a release tag with `GITHUB_TOKEN`. Its version-file formatting runs with no token on disk; only the push after it gets the token.

---

#### `draft-release.yml`

**Purpose**: Manually create a draft release for a version release-please does not produce, such as a four-segment hotfix (`v1.7.3.1`)

**Triggers**: Manual workflow dispatch (`tag`, optional `previous_tag` and `target`)

For a normal release, merge the Release Please PR and publish its draft. Run a manual draft from protected `main` and select the branch or commit to check with `target`. The manual workflow checks the target commit's application versions, `version.txt` and `.release-please-manifest.json` against the requested tag. It rejects existing tags and uses the checked commit SHA for both the notes and the draft, even if the target branch advances.

For a four-part hotfix, run `pnpm run set-version v1.7.3.1` with the intended version and commit the changes first. Leave the two Release Please baseline files at their three-part version. A hotfix on a branch that predates Home Assistant can omit its manifest. When present, the manifest must match the hotfix version.

The validator uses Mike Farah's `yq` v4 to check both top-level version fields in `helm/chart/Chart.yaml`. For example, `v1.7.3.1` requires `version: 1.7.3-1` and `appVersion: "v1.7.3.1"`. To check a committed candidate locally, run `node /path/to/main/.github/scripts/check-release-version.cjs v1.7.3.1` from the target checkout.

**Maintenance branches**

GitHub runs the workflow from the event ref. Before tagging a maintenance release, backport the guarded Docker workflows and validator, and make sure the branch's version script also updates the chart. Historical tags retain their original workflows. Do not approve rebuilds from tags without these checks.

If a published release has incorrect versions, keep its tag and images intact. Reconcile the Release Please baseline with the published version, then cut a new patch release through the normal process.

---

### Deployment Workflows

#### `auto-docker-deploy.yml`

**Purpose**: Build and push the Docker images for a release

**Triggers**: Release publication and manual dispatch from a release tag. The job waits for a maintainer's approval in the `release` environment and builds the commit recorded by the event. Branch dispatches fail even when the branch still reports the same version. Only the newest release moves the `latest` tag, so approving an older release's run late, or dispatching an older tag, does not move it back.

Before registry login, both Docker workflows verify versioned builds against the published GitHub release and resolve the Git tag to the checked-out commit. Drafts, missing releases, failed lookups and tags that no longer point to the checked-out event commit stop publication. Only the automatic publisher moves `latest` on refs with these checks.

**Requires**: `DOCKER_USERNAME`, `DOCKER_PASSWORD` and `GHCR_TOKEN` in the `release` environment. See [GHCR publishing](#ghcr-publishing).

---

#### `manual-docker-deploy.yml`

**Purpose**: Publish one or all images using a development tag such as `dev`, or rebuild a version from the corresponding Git tag. For example, to publish `v1.14.1` or `1.14.1`, dispatch from `v1.14.1`. The workflow rejects `latest`.

**Triggers**: Manual workflow dispatch, from `main` for development builds or a published `v*` tag for versioned builds. Its job runs in the `release` environment and waits for a maintainer's approval; a dispatch from any other branch fails before it can read the Docker Hub or GHCR credentials.

---

#### `helm-release.yml`

**Purpose**: Create Helm chart releases

**Triggers**: Completion of `Publish Docker Images` for an actual `release` event, and manual workflow dispatch (pushes a `0.0.0-dev` chart). For a release, it checks out the exact commit built by the successful publisher. Its job runs in the `release` environment, so it waits for a maintainer's approval and a dispatch from a branch other than `main` cannot push a chart.

**Requires**: `GHCR_TOKEN` in the `release` environment. See [GHCR publishing](#ghcr-publishing).

#### GHCR publishing

The images (`sparkyfitness-frontend`, `-server`, `-garmin`) and the chart (`charts/sparkyfitness`) are pushed with `GHCR_TOKEN`, a classic personal access token with only the `write:packages` scope, held in the `release` environment. No workflow asks for `packages: write`, but that alone does not stop a workflow pushed on another branch from asking for it. **Required setup**, on each package's **Package settings** page (`sparkyfitness-frontend`, `-server`, `-garmin`, `-mcp`, `charts/sparkyfitness`):

- **Manage Actions access**: set this repository's role to **Read**, or remove it. Only then can `GITHUB_TOKEN` not push the package.
- **Inherited access**: untick **Inherit access from source repository**. While it is ticked, everyone with write access to this repository, including collaborators, can push the package directly with their own token, with no workflow or approval. Unticking it copies those people into **Manage access** with their roles, so then **Remove** each of them there; the list should end up empty, since the owning account needs no entry.

Check both again after adding a package: a new package starts with inherited access unless the account's default package setting has it unticked.

Create the token at <https://github.com/settings/tokens/new?scopes=write:packages> (that link leaves `repo` unticked; ticking `write:packages` by hand ticks `repo` too, which this token must not have). Rotate it before it expires, or the next release's pushes fail at the GHCR login.

---

#### `umbrel-app-update.yml`

**Purpose**: Keep the [Umbrel App Store](https://github.com/getumbrel/umbrel-apps) package in `umbrel/sparkyfitness/` in step with releases.

**Triggers**: Completion of `Publish Docker Images` for an actual `release` event, and manual workflow dispatch (optional `version` input)

**What it does**:

- Runs `umbrel/update-package.mjs`, which re-pins the frontend, server, Garmin, and PostgreSQL images to their current multi-arch manifest-list digests and rewrites `version` and `releaseNotes` from the GitHub release body
- Lints the result against a fresh `getumbrel/umbrel-apps` checkout with `npm run lint:apps -- sparkyfitness --check-images`, in a separate, tokenless job — the App Store's own install/lint scripts never run in a job that can write to this repository
- Opens a PR here on `umbrel/update-app-package`

It runs after `Publish Docker Images` rather than on `release: published` because the package pins image digests, and those images do not exist until that workflow has pushed them. A `workflow_dispatch` re-run of `Publish Docker Images` (which rebuilds an existing tag) is excluded, so a manual rebuild can't be mistaken for a new release.

Submitting to the App Store is a separate workflow (`umbrel-app-submit.yml`) that only runs once this PR is merged — that merge is the human review gate, not something this workflow bypasses by opening both PRs in the same run.

---

#### `umbrel-app-submit.yml`

**Purpose**: Carry an already-merged `umbrel/sparkyfitness/` change to the Umbrel App Store pull request.

**Triggers**: Push to `main` touching `umbrel/sparkyfitness/**` or `umbrel/update-package.mjs`, and manual workflow dispatch

**What it does**:

- Reads the version from the just-merged `umbrel-app.yml`
- Forks `getumbrel/umbrel-apps` on first run (polling until the fork is ready before pushing to it)
- Clones the upstream App Store and patches its **existing** copy of the package in place with `update-package.mjs --target`, touching only `version`, `releaseNotes`, and the pinned image lines — never replacing the whole directory, so anything the Umbrel team has since added (gallery images, an icon, a category change) survives
- Opens or reuses the App Store pull request

The initial App Store submission stays manual (see `umbrel/README.md`): `submission:` has to name a PR that doesn't exist yet, and the Umbrel team wants screenshots on it. This workflow only ever patches a package that already exists upstream, so it is a no-op until that first PR has been merged by the Umbrel team.

**Requires**: the `UMBREL_APPS_TOKEN` secret (a PAT with `public_repo` scope) in the `release` environment, so the job waits for a maintainer's approval. Do not keep a repository-level copy: a workflow pushed on any branch can read repository secrets. Without it, the step is skipped with a warning.

---

### Documentation Workflows

#### `docs-test.yml`

**Purpose**: Test documentation builds on PRs

**Triggers**: Pull requests affecting `docs/` directory

---

#### `docs-deploy.yml`

**Purpose**: Deploy documentation to GitHub Pages

**Triggers**: Pushes to `main` affecting `docs/` directory

---

### Platform-Specific Workflows

#### `android.yml`

**Purpose**: Build the signed Android APK and AAB and attach them to the release

**Triggers**: Release publication, and manual workflow dispatch. Its job runs in the `release` environment, which holds the signing keystore and Maps key, so it waits for a maintainer's approval and can only run from `main` or a `v*` tag. A manual dispatch creates or updates the `v<version>` release with the APK and AAB, so it is not a dry run. Not the `v*` tag push: `release-please.yml` creates the tag with the draft, before the release is approved.

---

#### `release-assets.yml`

**Purpose**: Create release assets for published releases

**Triggers**: Release publication or a manual upload to an existing release. The manual tag defaults to the selected ref. Check that the selected ref matches the intended release before replacing assets.

---

### Issue & PR Management Workflows

#### `issue-auto-label.yml`

**Purpose**: Automatically label newly opened or edited issues based on the issue template choices (e.g. `has-pr-volunteer`, `mobile`, `frontend`, `backend`).

**Triggers**: Issues (opened, edited)

---

#### `sync-translations.yml`

**Purpose**: Bidirectional sync with [SparkyFitnessTranslations](https://github.com/CodeWithCJ/SparkyFitnessTranslations), the repository Weblate is connected to. Pushes the English sources out and pulls every other language back, opening one PR on each side (`i18n/update-english-locales` there, `i18n/sync-weblate-translations` here).

Six Weblate components. The mobile app has four because its surfaces use different formats and placeholder rules (`{{value}}`, `%1$s`, `%@`), so Weblate translates each native file directly and no format conversion sits in between:

| Component              | In the translations repo             | In this repo                                      |
| ---------------------- | ------------------------------------ | ------------------------------------------------- |
| Web                    | `locales/`                           | `SparkyFitnessFrontend/public/locales/`           |
| Server                 | `server/locales/`                    | `SparkyFitnessServer/locales/`                    |
| Mobile runtime         | `mobile/src/localization/locales/`   | `SparkyFitnessMobile/src/localization/locales/`   |
| Mobile Expo metadata   | `mobile/locales/`                    | `SparkyFitnessMobile/locales/`                    |
| Mobile Android widgets | `mobile/targets/android-widget/res/` | `SparkyFitnessMobile/targets/android-widget/res/` |
| Mobile iOS widgets     | `mobile/targets/widget/`             | `SparkyFitnessMobile/targets/widget/`             |

A mobile surface missing from the translations repo is skipped with a notice, so the workflow is safe to run before all the components exist; the push side seeds each English source on the first run. `pr-validation.yml` rejects a human PR that edits any non-`en` translation file.

Only locales listed in `SparkyFitnessMobile/src/localization/localeRegistry.json` are shipped on mobile. Others sync in as translation candidates, are reported by the i18n audit as non-blocking diagnostics, and are never bundled. The widget resources are the exception to "sync in": Android compiles every `values-*` directory and the iOS widget target ships every `.lproj` folder, so those two surfaces are pulled for registered locales only and a candidate's widget arrives on the sync after it is registered. Never copy those files by hand when registering a language; `native-locales:check` reports them as waiting without failing.

The workflow merges the English PR there itself, unless it deletes more than 300 lines: once a key leaves the English file, Weblate's cleanup add-on deletes its translations in every language, so a large deletion waits for a maintainer, and the run fails until someone merges it. The PR here is opened as the SparkyFitness-Sync GitHub App, so CI runs on it and `auto-merge-bot-prs.yml` merges it once CI passes. If it is still open when the release PR is ready, merge it first (see `release-please.yml` above). Every run rebuilds both branches, so fix a wrong translation in Weblate, not on the sync branch. The translations repository is treated as untrusted input: the run fails if the copy brings in anything but `.json`, `widget_strings.xml` and `Localizable.strings` files or any symbolic link, Prettier always uses this repository's config (a config file found next to a synced file would be code), and the app token is created only after those steps.

**Triggers**: Every night at 21:41 UTC, and manual workflow dispatch. It runs from `main` only, and the nightly run only in `CodeWithCJ/SparkyFitness`. Requires the `SYNC_APP_PRIVATE_KEY` secret (in the `sync-app` environment) of the SparkyFitness-Sync GitHub App, whose Client ID is written in the workflows, which is installed on both repositories (Contents and Pull requests write, Checks and Commit statuses read) and is on the bypass list of `main`'s ruleset. GitHub sends notifications for scheduled runs only to the user who last modified the `cron` line.

---

#### `auto-merge-bot-prs.yml`

**Purpose**: Automatically and safely merges the clean translations PR (`i18n/*`) once all CI checks pass. The Nix hashes and schema backup PRs merge themselves in their own workflows (below). If there are any merge conflicts, the PR is held untouched for manual review.

It merges with the SparkyFitness-Sync GitHub App token (`SYNC_APP_PRIVATE_KEY`), because `main`'s ruleset requires a review and only the app is on its bypass list. Since that token skips review, a PR qualifies only by its branch prefix, which needs write access to push, and not by a label, which anyone with triage access can add. Every changed file must also match the allowlist in `.github/scripts/automation-allowlist.cjs` (non-English locale files only, listed with the compare API at the exact head merged). The `i18n automation branches` ruleset lets only the app and admins create or push `i18n/**` branches, so a write collaborator cannot push onto the sync branch at all. Web catalogues may put no attributes in a tag (`<Trans>` lets them override a link's `href`, `target` and `rel`), and server email catalogues must be plain text with no HTML tags; mobile shows values as plain text and is not subject to the attribute check. A value that adds a link, web address or email (one that neither its English text nor its version on `main` has) holds the PR for manual review in any catalogue, mobile included: the bot posts one comment listing them, and a maintainer checks and merges by hand. A finished, passing `CI Tests` run for the exact head is required, since `main` has no required status checks and the app skips review; listing check runs alone would miss the test jobs that only appear once Detect Changes finishes. CI passing is still not the safety gate: anyone with write access can post a commit status. The app secrets live in the `sync-app` environment, limited to `main`, so a workflow pushed on another branch cannot read them. A PR opened with `GITHUB_TOKEN` gets no CI, so nothing here merges it.

Every workflow that opens a PR in this repository (translations, release-please, Nix hashes, schema backup, Umbrel package, Helm chart version) does it with the app token, so **Settings → Actions → General → Allow GitHub Actions to create and approve pull requests** stays off. With it on, a workflow pushed on any branch could approve its own PR with `GITHUB_TOKEN`, and that approval counts toward `main`'s review rule.

Umbrel package-update PRs (`umbrel/*`, from `umbrel-app-update.yml`) are **not** auto-merged, deliberately: merging that PR is what triggers the App Store submission in `umbrel-app-submit.yml`, so it stays a manual review step. Removing that gate takes `'umbrel/'` in this workflow's `ALLOWED_BRANCH_PREFIXES` and in its job `if` (which only lets `i18n/` branches through), plus an `'umbrel/'` entry in `ALLOWED_FILES` in `automation-allowlist.cjs` listing the package files.

**Triggers**: Pull requests (opened, synchronize, labeled, ready_for_review), `CI Tests` runs completed, check suites completed, and manual workflow dispatch. `check_suite` never fires for suites created by GitHub Actions, so `workflow_run` is what catches CI finishing.

---

#### `nix-update-hashes.yml` and `schema-backup.yml`

**Purpose**: Regenerate a derived file on `main` and open a PR with it: the pnpm dependency hashes in `nix/backend.nix` and `nix/frontend.nix` after a lockfile change, and `db_schema_backup.sql` after a migration change. Each PR merges itself right away, because its content is computed from `main` and a review adds nothing. The job that runs the Nix installer or `pnpm install` is read-only and hands the files over as an artifact. A separate `pr` job in the `sync-app` environment opens the PR with the SparkyFitness-Sync app token and merges it with `.github/actions/merge-automation-pr`, pinned to the head commit it pushed and checked against that job's exact file set (`allowed-files`). That job runs only pinned actions. If the merge fails, the run fails and the PR stays open for a maintainer.

**Triggers**: Pushes to `main` that touch `pnpm-lock.yaml` (Nix) or the migrations and schema tooling (schema backup), and manual workflow dispatch

---

#### `nix-cache.yml`

**Purpose**: Build `.#sparkyfitness-server`, `.#sparkyfitness-frontend`, and `.#sparkyfitness-garmin` for `x86_64-linux` and `aarch64-linux` and push them to the `sparkyfitness` Cachix binary cache (`https://sparkyfitness.cachix.org`). Runs in the `release` environment using `CACHIX_AUTH_TOKEN`.

**Triggers**: Release published and manual workflow dispatch

---

#### `first-contributor-welcome.yml`

**Purpose**: Greets first-time contributors with a warm, tailored welcome comment when they open their very first pull request, feature request, or issue.

**Triggers**: Issues opened, Pull requests opened

---

#### `pr-license-enforcement.yml`

**Purpose**: Sweeps open pull requests on a schedule and closes PRs where the mandatory Integrity & License agreement checkbox was not confirmed within the 7-day grace period.

**Triggers**: Scheduled (hourly) and manual workflow dispatch

---

#### `pr-review-activity.yml`

**Purpose**: Relay for `pr-followup.yml`. Runs on `pull_request_review` (`submitted`, `dismissed`) and `pull_request_review_comment` (`created`), covering CodeRabbit and Strix reviews as well as standalone replies in review threads. On fork PRs this event gets a read-only token and no secrets, so the job only logs the PR number. Its completion starts `pr-followup.yml` through `workflow_run`, which runs from the default branch and refreshes `PR Readiness` for the open PR at that head commit. It has `permissions: {}`, checks out nothing, and skips drafts.

#### `pr-followup.yml`

**Purpose**: Remind authors of ready external-contributor PRs that have open blockers, convert the PR to draft if it stays inactive, and keep a `PR Readiness #<number>` commit status on each tracked PR.

**Triggers**:

- Every 15 minutes, at :07, :22, :37 and :52. GitHub runs schedules on a best-effort basis and delays or drops them under load, worst at the top of the hour, so a schedule alone can leave a status hours old.
- When a `CI Tests`, `PR Checks`, `GitHub Actions security` or `PR Review Activity` run on a pull request finishes (`workflow_run`). This run looks only at the open PRs whose head is that run's commit, found by head SHA because GitHub leaves `workflow_run.pull_requests` empty for fork PRs. `workflow_run` runs from the default branch with this workflow's permissions, so it can write the status on fork PRs too. The head SHA reaches the script through `env` and is checked to be a 40-character SHA.
- Every push to `main`. A merge can leave other open PRs with merge conflicts, and no run on those PRs would notice, so this starts a sweep of all open PRs (the concurrency group is `pr-followup-all`, so a burst of pushes ends in one pending sweep). It does not depend on the schedule.
- Manual workflow dispatch. The optional `dry_run` input reports what would happen without posting comments, updating statuses or converting PRs. The optional `pr_number` input checks only that PR.
- Runs queue per target (`pr-followup-<pr_number | head SHA | all>`), so a pending run for one PR never replaces a pending run for another.
- When a comment is posted on an open PR (`issue_comment`, which always runs from the default branch). The run checks only that PR. Comments by `github-actions[bot]` are ignored.
- Resolving a review thread starts no workflow (GitHub Actions has no event for it), so that change shows at the next comment, review, push, CI run or scheduled sweep. PR Readiness is a status, not a failing PR Checks result, so it cannot stay stuck red after the thread is resolved; the `main` ruleset blocks merge on open threads in real time.

**Blockers**:

- Errors listed under **Required Actions** in the PR Checks comment (missing mandatory checklist items, invalid title prefix, too many migrations, non-English locale edits, and other required actions)
- A `pull_request` workflow run on the head commit that ended without success (`failure`, `timed_out`, `cancelled`, `startup_failure` or `stale`; the latest run per workflow counts, so a later success clears it)
- An unresolved review thread where the last comment is not from the PR author (a bot or reviewer is waiting for a reply)

**What it does**:

- Scans open, non-draft PRs. Skips bots and automation branches. PRs from the repo owner (`OWNER`) are scanned for the status and label only, with no reminder, conflict notice or draft conversion.
- Maintains a `PR Readiness #<number>` commit status on the head commit of every scanned PR. The PR number in the context keeps the status of two PRs that share a head SHA apart. Drafts are skipped on later sweeps, so a PR converted to draft keeps the status from that sweep until it is marked ready for review again. Bot and automation PRs get no status; the owner's own PRs get the status and the label but never a reminder, a conflict notice or a draft conversion.
  - **failure** when PR Checks has required actions, a CI run on the head ended without success, an unresolved review thread waits for the author (the last comment is from a bot or reviewer), or GitHub reports merge conflicts with the base branch.
  - **pending** when PR Checks has not commented on this head commit, expected CI has not started, a CI run on the head is still running or waiting for approval, or GitHub has not computed the PR's merge state yet.
  - **success** (`Ready for review`) when none of those apply.
  - The status is written only when its state or description changes. Every run recomputes it, so a passing CI run turns it green when that run finishes, and a resolved thread after the next run. It is informational and not a required check; the `main` ruleset still blocks merge on unresolved threads.
- Keeps a `PASS` or `FAIL` label in step with `PR Readiness`, so the PR list can be filtered (`is:pr is:open -is:draft label:PASS` shows what is ready for review). `FAIL` while the status is red, `PASS` once it is green, no label while it is pending and on drafts (a PR converted to draft loses its label). PRs from bots and our own automation branches are always `PASS`, so they stay in the review filter even when their checks fail. The sweep creates the labels if they are missing, writes them only when they change, and sets them with the workflow token, so a label change is a bot action and never counts as author activity. The owner's own PRs get the label too.
- Measures inactivity from the latest head commit, human issue comment, human review, human review comment, human PR edit (title or body from GraphQL content edits, labels from the timeline), PR Checks comment update, or PR workflow run update. Bot issue comments, bot reviews and bot edits do not count.
- Tells the author about merge conflicts right away, not after the idle time: when GitHub reports a PR as unmergeable (`mergeable: false` or `mergeable_state: dirty`), it posts one comment tagging the author, asking them to update their branch with the base branch. GitHub runs no `pull_request` workflows on a conflicting PR, so no blocker above would notice it. One notice is kept per head commit, so it is not repeated while the conflict stays, and a new push that still conflicts gets a new one. GitHub resets other PRs' merge state to unknown (`mergeable: null`) after a push to `main` and recomputes it lazily, which is exactly when the push-triggered sweep runs. The sweep re-reads such a PR up to twice, 2 seconds apart (reading it makes GitHub compute it); if it is still unknown, `PR Readiness` is pending ("merge state not computed yet"), the PR carries no PASS or FAIL label and no notice is posted, so a conflicting PR is never shown as ready. The next sweep decides. A conflict also turns `PR Readiness` red ("merge conflicts with the base branch"), because GitHub runs no CI on a conflicting PR and the status would otherwise stay green; it clears on the next sweep after the author resolves it. A conflict alone never converts a PR to draft.
- After **1 hour** of inactivity: posts one reminder that tags the author and lists every blocker. One reminder is kept per head commit and PR Checks state, so later runs do not repeat it while the state is unchanged. The reminder says maintainers may wait to review the PR until the items are fixed.
- After **24 hours** of inactivity: before converting, it re-reads the PR and all blockers and skips the run if the head changed, the PR was updated in the last hour, the PR is no longer open or ready, or all blockers cleared. Otherwise it converts the PR to **draft** (`convertPullRequestToDraft`) and tags the author. The comment lists the blockers and says to fix them, then click **Ready for review** to resubmit. PRs that still miss the mandatory Integrity & License acknowledgment are not converted to draft, so the countdown in `pr-license-enforcement.yml` keeps running.
- Draft PRs are skipped, so each resubmission starts a fresh cycle. `ci-tests.yml` also skips drafts, so CI runs again when the author clicks **Ready for review**. Existing draft closure after 7 days without commits still applies.
- Writes a job summary with readiness status updates, PRs reminded, merge conflict notices, PASS/FAIL label changes, drafted, and any errors.

The rules and tests live in `.github/scripts/pr-followup.cjs` and `.github/scripts/pr-followup.test.cjs`. Manual dispatch from another branch is skipped, and the checkout uses the run's default-branch commit (`github.sha`), never the PR head.

#### Why review state works this way (read before changing)

Each point below was tried, broke, or was ruled out. Change one only with a new reason.

- **PR Checks does not fail on open review threads.** It used to (`95ccea74a`, triggered by `pull_request_review` and `pull_request_review_comment`). Resolving a thread starts no workflow on GitHub, so the failed check stayed red after every thread was resolved, until the next push or comment. It was removed in `be1ecca58`. Do not add review triggers or a thread check back to `pr-validation.yml`.
- **Merging is gated by the `main` ruleset, not by a workflow.** `required_review_thread_resolution` blocks merge while any thread is open and updates the moment a thread is resolved. `PR Readiness` is information for maintainers and authors, not a required check.
- **The 15-minute schedule alone is not enough.** GitHub runs schedules best effort and drops them under load, worst at the top of the hour. On 2026-12-20 the sweep ran about every 5 hours, so a PR showed `PR Readiness` green while new CodeRabbit threads were open (PR #4326). The cron stays as a backup, offset to :07/:22/:37/:52, and per-PR runs on activity do the real work.
- **A push to `main` starts a full sweep.** Merging one PR can create conflicts in others, and GitHub runs no CI on a conflicting PR, so neither the CI-finish runs nor a comment would ever look at it. On 2026-12-21 PR #4360 stayed `Ready for review` and got no conflict notice for hours because the schedule fired only every few hours. The push trigger finds it within minutes; the cron stays as a backup for the idle-time reminders.
- **Review events go through a relay.** A `pull_request_review` run on a fork PR gets a read-only token and no secrets, so it cannot write a status. `pr-review-activity.yml` has no permissions and does nothing. Its completion starts `pr-followup.yml` through `workflow_run`, which runs from `main` with write access. Do not give the relay permissions, secrets or a checkout, and do not rename it without updating `workflows:` in `pr-followup.yml`.
- **Runs find the PR by head SHA.** `workflow_run.pull_requests` is empty for fork PRs. The SHA and the comment's PR number reach the script through `env`, never `${{ }}` inside the script, and are validated there.
- **Comments run `pr-followup.yml` directly.** `issue_comment` always runs from `main`, with write access, also for forks. Comments from `github-actions[bot]` are skipped, so the workflow's own reminders cannot loop.
- **Concurrency is per target** (`pr-followup-<pr_number | issue number | head SHA | all>`). With one shared group GitHub keeps only one pending run, so a run for one PR would silently replace a run for another.
- **Resolving a thread alone still waits** for the next comment, review, push, CI run or sweep. Fixing that needs a GitHub App webhook (`pull_request_review_thread`), which is not an Actions trigger. That was judged not worth an external service.
- **CodeRabbit auto-approval (`reviews.auto_approvals`) is deliberately off.** Authors can resolve CodeRabbit's threads on their own PR without fixing anything, which would produce a bot "Approved" that looks like a sign-off, and might count toward the required approval on paths outside `CODEOWNERS`.

---

#### `pr-merged-issue-notifier.yml`

**Purpose**: When a PR is merged, automatically replies to linked issues informing reporters that the fix or enhancement is completed and will be available in the upcoming release.

**Triggers**: Pull requests closed (`merged == true`)

---

#### `release-published-notifier.yml`

**Purpose**: When a new release is out, automatically comments on all issues resolved in that release announcing that the release is now live with links to the release notes.

**Triggers**: Completion of `Publish Docker Images` for an actual `release` event, so an issue hears about the release only once its images are pushed.

---

#### `whats-new-drift.yml`

**Purpose**: Keeps one open issue ("What's New screen is out of date") listing the `feat` commits that changed the mobile app since `WHATS_NEW_CONTENT_VERSION` was last bumped. It closes itself once the version is bumped. It only reports; the `whats-new` skill writes the cards. The list is a heads-up, not a complete audit: it matches only `feat` commit subjects and shows at most 40, so other mobile commits need a manual look.

**Triggers**: Pushes to `main` that touch `SparkyFitnessMobile/src/**`, and manual dispatch. Run `.github/scripts/whats-new-drift.sh` locally to see the same list.

---

## Development Notes

### Testing Workflows Locally

Install Mike Farah’s `yq` v4 for the release checks and the Zizmor version pinned in [zizmor.yml](zizmor.yml) for the security checks. Run the PR workflow regression tests with `pnpm install --filter . --frozen-lockfile --ignore-scripts` and `node --test .github/scripts/check-release-version.test.cjs .github/scripts/pr-validation.test.cjs .github/scripts/pr-commands.test.cjs .github/scripts/pr-followup.test.cjs .github/scripts/automation-allowlist.test.cjs .github/scripts/strip-invalid-plurals.test.cjs .github/scripts/zizmor.test.cjs`. They run in `pr-validation-tests.yml`.

You can test GitHub Actions locally using [act](https://github.com/nektos/act):

```bash
# Install act
brew install act  # macOS
# or
curl https://raw.githubusercontent.com/nektos/act/master/install.sh | sudo bash  # Linux

# Test PR validation workflow
act pull_request -e .github/workflows/test-event.json
```

### Modifying Workflows

When modifying workflows:

1. **Test before committing**: Use act or push to a feature branch
2. **Update this README**: Document any significant changes
3. **Check permissions**: Ensure the workflow has necessary permissions
4. **Validate YAML**: Use `yamllint` or GitHub's workflow syntax validator
5. **Consider impact**: Some workflows affect PR checks - be careful with breaking changes

### Common Issues

**Workflow not running:**

- Check trigger conditions (paths, branches, events)
- Verify workflow file is in `.github/workflows/`
- Check YAML syntax is valid

**Permission errors:**

- Add required permissions in workflow file
- Check repository settings allow Actions

**Path filters not working:**

- Use `dorny/paths-filter@v2` for complex path detection
- Test path patterns with actual file changes

## Maintenance

This document should be updated when:

- New workflows are added
- Existing workflows are significantly modified
- Trigger conditions change
- Validation rules change

Last updated: 2026-12-19
