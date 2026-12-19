# Contributing to SparkyFitness

We welcome contributions of all kinds! Whether you're fixing bugs, adding features, improving documentation, or helping other users, your contributions make SparkyFitness better for everyone.

## Quick Start

```bash
# Fork and clone the repository
git clone https://github.com/CodeWithCJ/SparkyFitness.git
cd SparkyFitness

# Copy environment template
cp docker/.env.example .env

# The SPARKY_FITNESS_API_ENCRYPTION_KEY environment variable needs to be set to a valid value
# You can generate a secure key with the following command:
# openssl rand -hex 32
# or
# node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# or
# generate and set it without manually editing the .env file
sed "s/SPARKY_FITNESS_API_ENCRYPTION_KEY=changeme_replace_with_a_64_character_hex_string/SPARKY_FITNESS_API_ENCRYPTION_KEY=$(openssl rand -hex 32)/" .env > .env.tmp && mv .env.tmp .env

# BETTER_AUTH_SECRET must also be replaced; the server refuses to start on the placeholder
sed "s|BETTER_AUTH_SECRET=changeme_replace_with_a_strong_better_auth_secret|BETTER_AUTH_SECRET=$(openssl rand -base64 32)|" .env > .env.tmp && mv .env.tmp .env

# Edit any other environment variables as needed
# If you are running Docker on another machine, you will need to update the
# SPARKY_FITNESS_FRONTEND_URL variable

# Start development environment
./docker/docker-helper.sh dev up

# Access the application at http://localhost:8080 or the URL you set earlier
```

## Development Workflow

### Setting Up Your Development Environment

1. **Fork the repository** on GitHub
2. **Clone your fork** locally:
   ```bash
   git clone https://github.com/YOUR_USERNAME/SparkyFitness.git
   cd SparkyFitness
   ```
3. **Add the upstream remote**:
   ```bash
   git remote add upstream https://github.com/CodeWithCJ/SparkyFitness.git
   ```
4. **Set up your development environment** using our [Getting Started Guide](./getting-started.md)

### Development Process

#### Branch Management
- **Main Branch**: The `main` branch contains the latest stable code
- **Feature Branches**: Create feature branches from `main` for new work
- **Naming Convention**: Use descriptive branch names like `feature/add-exercise-tracking` or `fix/login-validation`

#### Making Changes

1. **Create a feature branch** from `main`:
   ```bash
   git checkout main
   git pull upstream main
   git checkout -b feature/your-feature-name
   ```

2. **Make your changes** following our coding standards:
   - Follow existing code patterns and conventions
   - Write clear, self-documenting code
   - Add comments for complex logic
   - Ensure your changes don't break existing functionality

3. **Test your changes thoroughly**:
   - Test in the development environment
   - Verify both frontend and backend functionality
   - Test edge cases and error scenarios
   - Ensure mobile responsiveness for UI changes

4. **Commit your changes**:
   ```bash
   git add .
   git commit -m "feat: add exercise tracking functionality"
   ```

## Coding Standards

### General Principles
- **Clean Code**: Write self-documenting, readable code
- **DRY (Don't Repeat Yourself)**: Avoid code duplication
- **SOLID Principles**: Follow object-oriented design principles
- **Separation of Concerns**: Keep different aspects of the application separate

### Frontend Standards (React/TypeScript)

#### Component Structure
```typescript
// Use functional components with hooks
const ExampleComponent: React.FC<ExampleProps> = ({ prop1, prop2 }) => {
  // Hooks at the top
  const [state, setState] = useState<StateType>('');
  const { data, isLoading } = useQuery(['key'], fetchFn);
  
  // Event handlers
  const handleSubmit = useCallback((e: React.FormEvent) => {
    e.preventDefault();
    // Handle submission
  }, [dependencies]);
  
  // Early returns for loading/error states
  if (isLoading) return <LoadingSpinner />;
  
  return (
    <div className="component-container">
      {/* Component JSX */}
    </div>
  );
};
```

#### TypeScript Guidelines
- **Strict typing**: Use TypeScript strictly, avoid `any` type
- **Interface definitions**: Define clear interfaces for props and data
- **Type exports**: Export types that are used across components
- **Generic components**: Use generics for reusable components

#### Styling Conventions
- **Tailwind CSS**: Use Tailwind utility classes for styling
- **shadcn/ui**: Prefer shadcn/ui components over custom components
- **Responsive Design**: Use responsive classes (`sm:`, `md:`, `lg:`)
- **Dark Mode**: Support both light and dark themes

### Backend Standards (Node.js/Express)

#### TypeScript First
- **New Files**: All new backend files must be written in TypeScript
- **Strict Mode**: Enable strict TypeScript checking
- **Type Safety**: Avoid `any` type, use proper types and interfaces
- **Existing JavaScript**: You may maintain existing JavaScript files as JavaScript. New files must be TypeScript, and conversion is encouraged when adding significant functionality.

#### Zod Schema Validation
- **Required for New Endpoints**: All new API endpoints must define Zod schemas for validation
- **Request Validation**: Validate request body, params, and query parameters
- **Response Schemas**: Define expected response shapes
- **Error Handling**: Use Zod's error formatting for client-friendly validation errors

Example:
```typescript
import { z } from 'zod';

// Define schemas
const createUserSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1),
  password: z.string().min(8)
});

// Use in route
app.post('/api/users', async (req, res) => {
  const validated = createUserSchema.parse(req.body);
  // ... rest of handler
});
```

#### Testing Requirements
- **New Endpoints Must Have Tests**: All new API endpoints require automated tests
- **Test Coverage**: Include happy path, error cases, and edge cases
- **Integration Tests**: Test database interactions and external dependencies
- **Run Before PR**: Execute `pnpm run typecheck && pnpm run lint && pnpm run test` and ensure all checks pass

#### Repository Pattern
```javascript
// All database operations use repository pattern
const userRepository = {
  async createUser(userData) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Database operations
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
};
```

#### API Design
- **RESTful endpoints**: Follow REST conventions
- **Consistent responses**: Use standard response format
- **Error handling**: Implement comprehensive error handling
- **Input validation**: Validate all inputs with Zod schemas

#### Security Practices
- **SQL injection prevention**: Use parameterized queries
- **Authentication**: Verify JWT tokens on protected routes
- **Input sanitization**: Sanitize all user inputs
- **Error messages**: Don't expose sensitive information

### Database Standards

#### Migration Guidelines
- **Version control**: All schema changes through migrations
- **Backwards compatibility**: Ensure migrations don't break existing data
- **Transactions**: Each migration file already runs in one transaction; do not add `BEGIN;`/`COMMIT;`, and use two files to commit steps separately
- **Rollback scripts**: Provide rollback capabilities

#### Naming Conventions
- **Tables**: Snake case, plural (e.g., `food_diary_entries`)
- **Columns**: Snake case (e.g., `created_at`, `user_id`)
- **Indexes**: Descriptive names (e.g., `idx_food_diary_user_date`)

## Pull Request Process

### Before Submitting

1. **Update your branch** with the latest changes:
   ```bash
   git checkout main
   git pull upstream main
   git checkout your-feature-branch
   git merge main
   ```

2. **Run the full test suite**:
   ```bash
   # Test the application thoroughly
   ./docker/docker-helper.sh dev up
   # Test your changes manually
   # Run any automated tests
   ```

3. **Review your changes**:
   ```bash
   git diff main...your-feature-branch
   ```

### Pull Request Checklist

- [ ] **Branch is up to date** with the latest `main` branch
- [ ] **Changes have been tested** thoroughly in development environment
- [ ] **Code follows project conventions** and standards
- [ ] **No console errors or warnings** introduced
- [ ] **Mobile responsiveness** verified for UI changes
- [ ] **Database migrations** included if schema changes
- [ ] **Documentation updated** if new features or API changes
- [ ] **Environment variables** documented if new ones added
- [ ] **Backend Code Standards** (if applicable):
  - [ ] New backend files are written in TypeScript
  - [ ] New endpoints include Zod schemas for validation
  - [ ] New endpoints include automated tests
- [ ] **Quality Checks Passed**:
  - [ ] Frontend: `pnpm run validate` in `SparkyFitnessFrontend/`
  - [ ] Backend: `pnpm run typecheck && pnpm run lint && pnpm run test` in `SparkyFitnessServer/`
  - [ ] Mobile: `pnpm run lint && pnpm run test:run -- --watchman=false --runInBand` in `SparkyFitnessMobile/`

### Submitting Your PR

1. **Push your changes**:
   ```bash
   git push origin your-feature-branch
   ```

2. **Create a Pull Request** on GitHub with:
   - **Clear title**: Concise description of the change
   - **Detailed description**: What problem does this solve and how?
   - **Validation proof**: For changes that affect web, mobile, server, MCP or chatbot behavior, include a screenshot or screen recording (before/after for UI changes). Test output does not count. If there is no visible change, tick **No user-visible change** and give a reason.
   - **Testing notes**: How to test the changes
   - **Breaking changes**: Note any breaking changes
   - **Related issues**: Reference any related issues (e.g., `Fixes #123`)

### PR Template
```markdown
## Description
Brief description of changes and the problem they solve.

## Type of Change
- [ ] Bug fix (non-breaking change which fixes an issue)
- [ ] New feature (non-breaking change which adds functionality)
- [ ] Breaking change (fix or feature that would cause existing functionality to not work as expected)
- [ ] Documentation update

## Testing
- [ ] Changes have been tested locally
- [ ] No console errors or warnings
- [ ] Mobile responsiveness verified (for UI changes)

## Validation Proof
Attach a screenshot or recording for visible web, mobile, server, MCP or chatbot changes. Test output does not count. If there is no visible change, give a short reason.

## Additional Notes
Any additional information or context about the changes.
```

### Review Process

1. **Automated Validation**: PR validation workflow checks that required checkboxes are checked
   - Detects Frontend, Backend, Mobile, and Shared changes automatically
   - Validates mandatory checkboxes based on change type
   - Posts validation results as a comment on your PR
   - Review conversations are enforced by the repository ruleset; the workflow does not run when a review is added or a thread is resolved
   - **Important**: Do not remove checkboxes from the PR template - the validation will fail
2. **Inactive PR follow-up**: If required checklist items, failing CI, or open review conversations remain and the PR has no activity for 1 hour, a reminder tags you. After 24 hours of inactivity the PR is converted to draft. Fix the items, then click **Ready for review** to resubmit. The `PR Readiness #<number>` status shows when PR Checks, CI and review conversations are clear; draft PRs are skipped, and a PR converted to draft keeps its last status until it is marked ready again.
3. **Automated Tests**: CI tests run for changed components (Frontend, Backend, Mobile)
4. **Code Review**: Address feedback from reviewers promptly
5. **Testing**: Reviewers will test your changes
6. **Approval**: Get approval from maintainers
7. **Merge**: Maintainers will merge your PR

### Automated PR Validation

Our PR validation workflow automatically checks your submission:

**What it validates:**
- ✅ Integrity & License checkbox (MANDATORY for all PRs)
- ✅ Alignment checkbox (MANDATORY for new features)
- ✅ Mobile "Tested on device or emulator" checkbox (MANDATORY for Mobile changes)
- ✅ Validation proof (web, mobile, server, shared): a screenshot or recording is attached, or "No user-visible change" has a reason
- ✅ AI assistance: pick exactly one option (helps maintainers choose review depth)
- ✅ PR title starts with a type prefix such as `feat:` or `fix:`
- ✅ Only one SQL migration file per PR
- ℹ️ Typecheck, lint, format and tests run in CI and are not checkboxes
- ⚠️ PR type selection (Issue/Feature/Documentation)
- ⚠️ Linked issue reference
- ⚠️ Description completeness

**How it works:**
1. The workflow runs when you open, reopen, edit, push to, mark ready for review, or convert the PR to draft
2. It detects which parts of the codebase you changed
3. It validates that appropriate checkboxes are checked
4. It posts a comment with validation results and guidance
5. The PR check will fail if required checkboxes are missing
6. If required actions, failing CI, or open review conversations remain, the PR follow-up workflow tags the author after 1 hour of inactivity and converts the PR to draft after 24 hours. Fix the items and click **Ready for review** to resubmit. The PR Readiness status is red or yellow while these items remain and green when ready for review.

**Common issues:**
- **Don't remove checkboxes**: Keep all checkboxes in the PR template
- **Check the right boxes**: Make sure to check boxes that apply to your changes
- **Backend changes**: New code should use TypeScript, Zod schemas, and tests (reviewed, not a checkbox)
- **UI changes**: Include validation proof (screenshots or a screen recording)

### After Your PR is Merged

1. **Delete your feature branch**:
   ```bash
   git checkout main
   git pull upstream main
   git branch -d your-feature-branch
   git push origin --delete your-feature-branch
   ```

2. **Update your local main**:
   ```bash
   git pull upstream main
   ```

## Types of Contributions

### Bug Fixes
- **Report issues**: Use GitHub issues to report bugs
- **Provide details**: Include steps to reproduce, expected vs actual behavior
- **Include environment**: OS, browser, version information
- **Screenshots**: Visual bugs should include screenshots

### New Features
- **Discuss first**: Open an issue to discuss new features before implementing
- **Small increments**: Break large features into smaller, reviewable chunks
- **Documentation**: Include documentation for new features
- **Tests**: Ensure new features are properly tested

### Documentation
- **Keep it current**: Update documentation when code changes
- **Clear examples**: Provide clear examples and use cases
- **User-focused**: Write from the user's perspective
- **Technical accuracy**: Ensure technical information is accurate

### Code Quality
- **Refactoring**: Improve code structure and readability
- **Performance**: Optimize slow operations
- **Security**: Address security vulnerabilities
- **Dependencies**: Keep dependencies up to date

## Getting Help

### Community Support
- **GitHub Issues**: Ask questions using GitHub issues
- **Discussions**: Use GitHub Discussions for general questions
- **Documentation**: Check the documentation first

### Maintainer Support
- **Complex Issues**: Tag maintainers for complex technical issues
- **Feature Requests**: Discuss significant feature requests with maintainers
- **Architecture Questions**: Get guidance on architectural decisions

## Recognition

Contributors are recognized in several ways:
- **Contributors list**: All contributors are listed in the project
- **Release notes**: Significant contributions are mentioned in release notes
- **Community recognition**: Active contributors may be invited to join the core team

Thank you for contributing to SparkyFitness! Your efforts help make fitness tracking better for everyone.
