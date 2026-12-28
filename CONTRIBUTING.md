# Contributing to SparkyFitness

Thank you for helping improve SparkyFitness! To keep the project organized, please follow these rules:

By taking part in this project you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md). To report a security vulnerability, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

### 1. New Features

If you want to add a new feature, you **must first raise a GitHub Issue**. Get it reviewed and approved by the maintainers before you start coding to ensure we are all aligned.

### 2. Pull Request Checklist

Every PR must include:

- **Tests**: Automated tests for your changes if applicable.
- **Validation proof**: Attach a screenshot or screen recording showing the change working. Required for changes that affect web, mobile, server, MCP or chatbot behavior. Test output does not count; CI runs the tests. If there is no visible change, tick **No user-visible change** and give a reason.
- **One SQL migration per PR**: Keep a single idempotent migration file and edit it in place as the PR evolves. CI fails PRs with more than one.
- **AI assistance**: Pick one option in the PR template. It tells maintainers how closely to review and is not a judgment on AI use. You remain responsible for fully understanding what you submit.
- **Quality Checks**: CI enforces these, so run them locally first:
  - **Frontend**: Run `pnpm format && pnpm test && pnpm validate` in `SparkyFitnessFrontend/`
  - **Backend**: Run `pnpm format && pnpm test && pnpm validate` in `SparkyFitnessServer/`
  - **Mobile**: Run `pnpm test && pnpm validate` in `SparkyFitnessMobile/`
  - **Garmin Microservice**: Run `./venv/bin/python -m unittest discover tests` in `SparkyFitnessGarmin/`
- **Backend Code Standards** (if applicable):
  - **TypeScript Only**: New backend files must be written in TypeScript
  - **Zod Validation**: New endpoints must include Zod schemas for request/response validation
  - **Endpoint Tests**: New endpoints must include automated tests
- **Translations**: If applicable, only update the English (`en`) translation file. Translations should have hardcoded fall back directly in the code Non-English translation files are maintained in a separate repository linked with Webplate. https://github.com/CodeWithCJ/SparkyFitnessTranslations
  - This covers the mobile app too, which has four translated surfaces: the runtime catalog, the Expo permission metadata, and the Android and iOS widget resources. Each is a separate Weblate component; edit only its `en` source.
- **Architecture**: Follow the existing project standards
- **Database Security**: Any new user-specific tables must be added to Row Level Security (RLS) in `SparkyFitnessServer/db/rls_policies.sql`.
- **Code Integrity**: You certify that your contribution contains no malicious code (phishing, malware, etc.)
- **License**: By submitting, you agree to the [License terms](LICENSE).

### 3. Workflow

1. Fork the repo and create a branch.
2. Commit your changes using [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`, …). Release versions are derived from them: `feat:` bumps the minor version, `fix:` the patch, and `feat!:` or a `BREAKING CHANGE:` footer the major.
3. Submit a PR with validation proof (a screenshot or recording) when the change is visible.

### 4. Automated PR Validation

Your PR will be automatically checked by our GitHub Actions workflow:

- **Required Checkboxes**: The workflow validates that all mandatory checkboxes are checked based on the type of changes you made.
- **Change Detection**: Automatically detects Frontend, Backend, Mobile, and Shared changes to ensure appropriate requirements are met.
- **Review conversations**: The `main` ruleset blocks merge until all review conversations are resolved. Maintainers can comment `/bot` or `/bot-full` on a PR to ask CodeRabbit and Strix for a fresh review.
- **Validation Comments**: You'll receive an automated comment on your PR with validation results and specific guidance on what needs to be fixed.
- **Inactive PRs**: If required checklist items, failing CI, or open review conversations remain and the PR has no activity for 1 hour, a reminder tags you. If they remain after 24 hours of inactivity, the PR is converted to draft and you are tagged. Fix the items, then click **Ready for review** to resubmit.
- **PR Readiness**: The `PR Readiness #<number>` status shows when PR Checks, CI and review conversations are clear. It is informational, not a required check. Draft PRs are skipped; a PR converted to draft keeps its last status until it is marked ready again.

**Important**: Do not remove checkboxes from the PR template. The validation workflow checks for their presence and will fail if required checkboxes are missing or unchecked.

Thanks for contributing!
