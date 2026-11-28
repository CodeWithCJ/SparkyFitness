---
name: playwright-testing
description: Use whenever testing the web app (frontend) end-to-end, unattended in the background, or capturing web screenshots using Playwright and headless Chrome. Covers headless execution without remote debugging, PII/secret redaction before taking screenshots, Vite-safe API interception, session mocking, DOM interactions, and process cleanup.
---

# Web E2E Testing with Playwright

Canonical copy. `.claude/skills/playwright-testing/SKILL.md` is a stub pointing here.

How to run unattended, automated end-to-end tests and screenshot verification against the SparkyFitness web frontend (`SparkyFitnessFrontend/`) using Playwright and headless Google Chrome.

---

## 1. Ground Rules & Privacy / PII Protection

### 🔒 Strict Zero-PII, Secrets & Network Privacy Policy (Mandatory)

Every screenshot and log output is saved into artifacts or transcripts and may be visible to users or reviewers. You **MUST NEVER** expose:

- **Mandatory Synthetic Data**: Always test with synthetic accounts (e.g., `user@example.com`, `testuser@local`) and synthetic fixtures. Do not rely solely on DOM selectors or post-hoc blurring to remove sensitive data, as unmarked inputs, avatar images, and private notes can easily slip through. Ensure real personal data is never loaded into the session in the first place.
- **Secrets, Credentials & Passwords**: Never log, echo, or screenshot passwords, bearer tokens, API keys, database credentials, or session cookies in terminal output, heredocs, test files, or captured screens.
- **Network Identifiers & Private Infrastructure**: Mask or omit private server IP addresses (e.g. `141.x.x.x`), internal hostnames, and custom production/staging domain names. Use `localhost` or standard placeholders (`sparkyfitness.example.com`).
- **Defense-in-depth DOM redaction**: In addition to using synthetic accounts, run an in-browser redaction script before `page.screenshot()` to mask or blur sensitive fields as a safeguard:
  ```js
  await page.evaluate(() => {
    // Mask sensitive text: email displays, username badges, auth headers, token values, server URLs
    document
      .querySelectorAll(
        '[data-testid="user-email"], .user-email, input[type="password"], [data-pii]',
      )
      .forEach((el) => {
        if (el.tagName === "INPUT") el.value = "••••••••";
        else el.textContent = "user@example.com";
      });
    // Redact server addresses or hostnames shown in UI
    document
      .querySelectorAll(".server-url, .endpoint-address")
      .forEach((el) => {
        el.textContent = "https://sparkyfitness.example.com";
      });
  });
  ```
- **Password input safety**: When typing credentials, ensure inputs are `type="password"` or obscured, and never echo passwords in terminal shell outputs.

---

## 2. Headless Unattended Execution (No Remote Debugging Needed)

Do **NOT** require or ask the user to enable Chrome Remote Debugging (`--remote-debugging-port=9222`), which is often disabled for security or conflicts with their daily desktop browser.

Playwright can drive a dedicated headless browser instance independently in the background.

### Finding Google Chrome Binary

If Playwright's bundled Chromium is not pre-installed in `~/Library/Caches/ms-playwright/`, point Playwright directly to the installed Google Chrome binary:

- **macOS**: `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`
- **Linux**: `/usr/bin/google-chrome` or `/usr/bin/chromium-browser`
- **Windows**: `C:\Program Files\Google\Chrome\Application\chrome.exe`

```js
import { chromium } from "playwright";

const browser = await chromium.launch({
  headless: true,
  executablePath:
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
});
```

---

## 3. Server & Frontend Preflight

Before running Playwright, check which local servers are up:

```bash
lsof -tiTCP:3010,5173,8080 -sTCP:LISTEN
```

- **Backend**: `SparkyFitnessServer/` on port `3010`.
- **Frontend**: `SparkyFitnessFrontend/` on port `5173` (Vite dev default) or `8080`.
- **Rule**: If the dev server is not running, ask the user or check if you may start it. Never kill processes you did not start.

---

## 4. Vite-Safe API Route Interception

When mocking or intercepting network responses in Vite development mode, follow this **critical rule**:

> [!CAUTION]
> **Vite serves TypeScript and JavaScript files as native ES modules.**
> Never intercept with a blind glob like `page.route('**/api/**', ...)`!
> A pattern like `**/api/**` also matches source code imports like `http://localhost:5173/src/api/api.ts` or `/src/api/Foods/foodService.ts`. Intercepting those with JSON will break the entire web app with `TypeError: Failed to fetch dynamically imported module`.

### Safe Pathname Matching Pattern

Always parse the URL and verify that `pathname` begins with `/api/`:

```js
await page.route("**/*", async (route) => {
  const url = route.request().url();
  const parsed = new URL(url);

  // Strictly match backend API endpoints, ignoring frontend /src/api/* modules
  if (parsed.pathname.startsWith("/api/")) {
    if (parsed.pathname === "/api/medications") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mockMedications),
      });
    }
    // Allow non-mocked backend API calls to pass through, or return safe defaults
    return route.continue();
  }

  // Allow all static assets, JS, CSS, fonts to load normally
  return route.continue();
});
```

---

## 5. Authenticated Session Setup

The web frontend checks session state using `authClient.useSession()` under `/api/auth` and loads accessible profiles via `/api/identity/users/accessible-users`. Mock these endpoints via `page.route` to supply synthetic session data without interactive login:

```js
const BASE_URL = process.env.FRONTEND_URL || "http://localhost:8080";
const context = await browser.newContext();
const page = await context.newPage();

await page.route("**/*", async (route) => {
  const parsed = new URL(route.request().url());
  if (parsed.pathname === "/api/auth/get-session") {
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        user: {
          id: "test-user-id",
          name: "Test User",
          email: "user@example.com",
        },
        session: { id: "test-session-id", userId: "test-user-id" },
      }),
    });
  }
  if (parsed.pathname === "/api/identity/users/accessible-users") {
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([]),
    });
  }
  return route.continue();
});

await page.goto(`${BASE_URL}/medications`, { waitUntil: "networkidle" });
```

---

## 6. Screenshots & Downscaling

- Take targeted component or viewport screenshots rather than bloated full-page images unless full-page layout verification is explicitly required:
  ```js
  await page.screenshot({
    path: `${artifactDir}/web_medication_live_calc.png`,
  });
  ```
- **Downscale if needed**: If file size is large, resize with macOS `sips`:
  ```bash
  sips -Z 800 input.png --out downscaled.png
  ```
- Embed the screenshots as markdown links in your reply or artifact.

---

## 7. Reusable Playwright Runner Script Template

Save scratch runners in `<appDataDir>/brain/<conversation-id>/scratch/run_playwright.mjs`:

```js
import { chromium } from "playwright";
import fs from "fs";

const ARTIFACT_DIR = process.env.ARTIFACT_DIR || ".";

async function run() {
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: ["--no-sandbox", "--disable-gpu"],
  });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });

  const page = await context.newPage();

  // 1. Intercept APIs safely
  await page.route("**/*", async (route) => {
    const parsed = new URL(route.request().url());
    if (parsed.pathname.startsWith("/api/")) {
      // Mock specific endpoints or continue
      return route.continue();
    }
    return route.continue();
  });

  const BASE_URL = process.env.FRONTEND_URL || "http://localhost:8080";

  // 2. Navigate
  await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded" });

  // 3. Redact any PII before screenshot
  await page.evaluate(() => {
    document.querySelectorAll("[data-pii], .user-email").forEach((el) => {
      el.textContent = "redacted@example.com";
    });
  });

  // 4. Capture screenshot
  await page.screenshot({ path: `${ARTIFACT_DIR}/web_verification.png` });

  await browser.close();
  console.log("Playwright run completed successfully.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
```

---

## 8. Cleanup & Reporting

- Always close the browser (`await browser.close()`).
- Terminate any background Node or helper processes.
- Report what was tested, DOM assertions verified, and link generated screenshots.
