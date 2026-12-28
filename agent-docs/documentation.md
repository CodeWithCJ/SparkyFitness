# User Documentation

*How to write and keep the VitePress site in `docs/`.*

The site is for people who use SparkyFitness. It is not an architecture guide; that lives here in `agent-docs/` and in `docs/src/developer/`. The skill that points here is `.agents/skills/user-docs/SKILL.md`.

## Where things live

| Path | What it holds |
| --- | --- |
| `docs/.vitepress/config.mts` | Nav, sidebar, search, `base` (`/SparkyFitness/`), `lastUpdated: true` |
| `docs/src/features/<area>/` | One folder per area of the app: `diary/`, `exercises/`, `settings/` |
| `docs/src/install/` | Install guides, starting with `quick-start.md` |
| `docs/src/public/screenshots/<area>/` | The pictures; cards under `cards/` |

## The shape of a feature page

Immich's docs are the model: a short intro, one picture, then the controls.

```md
# Water Intake

Log the water you drink from the Diary, and see how far you are from your daily goal.

![The Water Intake card](/screenshots/diary/cards/water.png)

**Log water.** Choose an amount, then press **+**.
```

- 15 to 35 lines. If a page grows past that, the detail belongs on its own page or in a link.
- No "Introduction" heading. No closing summary. No emoji in body text.
- Bold lead for each paragraph: `**Bedtime.** The marker shows…`
- A table for any screen with three or more controls.
- Link out instead of repeating: `/features/settings/calculation-settings`, `/features/exercises/guided-workouts`.

## Covering the controls

This is the gap that keeps coming back. A card page that says what the card *is* but not what its buttons *do* is incomplete.

Read the component first:

```bash
grep -n "title=\|aria-label=\|onClick=\|t('" SparkyFitnessFrontend/src/pages/Diary/MealCard.tsx | head -30
```

Then cover, in this order: the header buttons, the row buttons, any badges, the empty state, and each step of a dialog the card opens. One row per control, named as the user sees it (`Set time for entries`), with the icon when there is no label (`the clock button`).

## Screenshots

| Rule | Why |
| --- | --- |
| Web only, light theme | The site is about the web app; dark shots read badly at doc scale |
| One card per picture | A reader finds the card they are looking at |
| `screenshots/<area>/cards/<card>.png` | Predictable path, lowercase, hyphenated |
| `Welcome Demo User`, `demo@example.com` | No real names or emails in a public repo |
| 1x, about 1366 px wide | Matches the app at the default zoom |
| Full page resampled to 1400 | Keeps the page shots a sane size |

Do not invent a picture for a card that has no data. Seed the data instead.

## The capture workflow

One Chrome window, kept open, driven over CDP. A new browser per shot changes the layout (zoom, viewport) and the pictures stop matching.

```bash
open -na "Google Chrome" --args --remote-debugging-port=9222 \
  --user-data-dir=/tmp/sparky-docs-profile \
  --force-device-scale-factor=1 --window-position=40,40 --window-size=1420,1000
```

```js
// shot.mjs: a local capture script, kept outside the repo.
import { chromium } from 'playwright-core';
const APP_URL = 'https://<your-demo-host>/';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const ctx = browser.contexts()[0];
await ctx.addInitScript(() => localStorage.setItem('theme', 'light'));
const page = ctx.pages().find((p) => p.url().startsWith(APP_URL)) ?? ctx.pages()[0];
await page.goto(APP_URL, { waitUntil: 'load' });
for (let i = 0; i < 15; i++) {
  if (await page.getByText('Daily Energy Goal').count()) break;
  await page.waitForTimeout(2000);
}
await page.evaluate(() => {
  document.documentElement.classList.remove('dark');
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const n = walker.currentNode;
    n.nodeValue = (n.nodeValue || '')
      .replace(/(Welcome\s+).*/i, '$1Demo User')
      .replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi, 'demo@example.com');
  }
});
// Find the card from its heading, scroll it, then clip the viewport rect.
```

Traps, each one hit before:

- `page.setViewportSize()` makes the app re-lay out. Do not call it.
- `page.bringToFront()` steals the window from the user. Do not call it.
- A clip in page coordinates outside the viewport throws `Clipped area is either empty`. Measure again after scrolling and clip the viewport rectangle.
- A broad mask rewrites the app's own text too. A pass that turns every dotted number into an example IP, or every `http` word into `https://example.com`, also changes help text such as the private network ranges in Global AI settings and the `http://localhost:*` redirect patterns in Login Management. Mask the values the account holds, then check every sentence the app prints against `SparkyFitnessFrontend/public/locales/en/translation.json`.
- A hidden card (no data, feature off) is not in the DOM at all, so the find returns nothing. Seed the data or leave the page without a picture and say so.

## Missing data

Add it to `SparkyFitnessServer/services/demoSeedService.ts` in `populateExtraSampleDataForUser`, and add the matching `DELETE` to `cleanDemoUserData`.

Before you write the insert, confirm every column against `SparkyFitnessServer/db/migrations/`:

```bash
grep -rn "ADD COLUMN IF NOT EXISTS body_battery_highest" SparkyFitnessServer/db/migrations/*.sql
```

The seed is one transaction. One wrong column name rolls back everything, and the account looks untouched. The user must restart the server and press **Reset sample data**; the agent cannot do either.

## Checklist before you say it is done

- [ ] `cd docs && pnpm run build` passes (dead links and missing images fail it)
- [ ] Every `![](/screenshots/...)` path exists under `docs/src/public`
- [ ] Every control on the screen has a row or a sentence
- [ ] The page is in the sidebar of `docs/.vitepress/config.mts`
- [ ] Every new picture was opened and looked at
- [ ] No hand-written "Last updated" line
- [ ] The last message says what was checked and what was not
