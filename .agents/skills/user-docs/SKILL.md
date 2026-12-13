---
name: user-docs
description: Use whenever writing, rewriting, or reviewing the user documentation in docs/ (VitePress), or when a page needs a screenshot. Covers the short page shape, one row per control, the screenshot style and naming, the persistent Chrome capture workflow, the build check, and the sidebar entry.
---

# User Docs

The user documentation is the VitePress site in `docs/`. It is read by people using the app, not by developers. Short, plain, and driven by pictures.

Read `agent-docs/documentation.md` for the full checklist and the capture script template.

## The page shape

A feature page is 15 to 35 lines. Follow this order:

1. `# Title` — the name of the screen or card, not a sentence.
2. One or two sentences: what the page is about.
3. One screenshot.
4. Short paragraphs that start with a bold lead: `**Log water.** Choose an amount, then press **+**.`
5. A table when a screen has three or more controls (see below).
6. A link list at the end only when another page owns the rest of the story.

Rules:

- One idea per sentence. Active voice. Common words.
- Name buttons by what the user sees, in bold: **Details**, **Edit Goals**, **Start Workout**. Use the icon when there is no label: *the clock button*.
- No "Introduction", "Overview", or "Conclusion" heading.
- No marketing words ("powerful", "seamless"). No emoji in body text.
- Never write a date by hand. `lastUpdated: true` prints it.

## Every control gets a row

The most common miss is a card with buttons that the page never explains. Read the component before you write:

```bash
grep -n "title=\|aria-label=\|t('" SparkyFitnessFrontend/src/pages/Diary/MealCard.tsx | head -30
```

Then write a table with one row per button:

| Button | What it does |
| --- | --- |
| Clock | Sets the time of the entries in this meal |

Do the same for entry rows, badges, empty states, and dialogs (each step of a dialog gets a row too).

## Screenshots

- Web only, light theme, no mobile shots.
- Store under `docs/src/public/screenshots/<area>/<name>.png`. Cards live in `.../<area>/cards/<card>.png`. Lowercase, hyphenated, descriptive: `cards/blood-alcohol.png`, not `Screenshot 2026-12-12.png`.
- One card per picture. Capture the card, not the whole page, unless the page text is about the whole page.
- Mask the account: `Welcome Demo User`, `demo@example.com`, a plain avatar. Mask only the values the account holds: a pattern that rewrites every IP or URL also changes the app's own help text. Check each sentence in the picture against `en/translation.json`.
- Output is 1x (`--force-device-scale-factor=1`), so a card is about 1366 px wide. A full-page shot gets `sips --resampleWidth 1400`.
- Look at every capture before you reference it. Check for an empty state, a modal in the way, or a cut-off edge.

## Short clips

A clip is for a flow of two or three steps. For one screen, stills are better: a person can read them at any pace.

- Playwright cannot record video over CDP, so record frames: take a screenshot every 110 to 150 ms while the script does the clicks.
- Crop to the dialog, not the page. Read the dialog's rectangle once, then clip each frame to `x = left - 30`, `y = 0`, `width = width + 60`, `height = the window height`: a dialog that opens later sits inside that strip and is never cut. Never trim the top afterwards: the dialog of the second step is taller, so a top trim cuts its title. A blind crop lands on the wrong part of the page, and a full-page frame makes the dialog too small to read.
- Assemble an animated WebP, which is the smallest and sharpest of the three. `brew install webp` once, scale the frames with `sips -Z 600`, then run
  `img2webp -loop 0 -d 130 -lossy -q 70 -m 6 frames/f*.png -o clip.webp`.
- Size the file at 2x the width it shows at, then set that width in the tag, so a retina screen is sharp and the clip does not grow on the page.
  Measured on 2026-12-12, add-food clip, 27 frames, 3.5 s, shown at 581 px: 1162 px at q80 is 145 KB (the one in use); 1162 px q70 123 KB; 900 px q80 108 KB; 591 px q70 45 KB but soft on a retina screen.
  Do not go to 1080p or 4K. The capture is already 2x device pixels, so a wider file is upscaled: no more detail, two to four times the size.
- Keep q at 70 or above on a still or a short clip; q55 blurs text.
- For a long flow, aim at 12 to 15 frames a second and hold the file under about 300 KB. Frames are taken about 130 ms apart, so write each frame twice and play the pair at 65 ms: the pacing stays as recorded and the file reports about 15 fps. `docs/scripts/encode-clip.sh <frames-dir> <out.webp> <quality>` does it. Measured 2026-12-12 at 1200 px: 240-frame exercise clip at q52 is 292 KB, 117-frame add-food clip 254 KB, 50-frame water clip 157 KB. Above 300 KB, lower the quality step by step, not the width.
- To re-encode a clip whose frames are gone, decode the existing file with Pillow (`Image.open(...).seek(i)`), then run the same doubling.
- Store it under `docs/src/public/videos/<name>.webp` and embed it with `<img src="/videos/<name>.webp" alt="...">`, which loops by itself with no player and no controls. Use `<video>` with controls only when a person must pause or scrub. One file per clip: delete the 2x copy once the page uses the final file.
- Move the pointer, do not teleport it. A clip that jumps from button to button teaches nothing: move the real mouse (`page.mouse.move`) in 6 to 12 eased steps, copy each step into the drawn pointer with its CSS transition off, and take one frame per step. Then pulse the ring and click with the real mouse (`down`/`up`). Set the element with `scrollIntoView` first and measure it again, or the click lands on the wrong place.
- Leave time to read: 0.4 to 0.6 s on arrival, 0.9 to 1.5 s after a click, about 0.3 s per typed letter. A five-step flow lands at 20 to 24 s and 1200 px q78 is about 315 KB; the same at 2x is about 500 KB. This pacing is signed off: do not speed it up.
- Check that the app has painted before the first frame. A reload that lands on a white page gives blank frames and every finder then misses. Wait for a heading you know, not for a timer, and look at the first and last frame before you encode.
- A dialog may be a popover with one input and no title. Find its control by `aria-label` (for water, `Custom amount`) and read the real label from the component before you write the step.
- Look at the last frame before you use the clip. A failed click leaves the whole clip on one screen.

## The capture workflow

One Chrome window stays open and the script connects to it. Never launch a fresh browser per shot, close the window, call `page.bringToFront()`, or `page.setViewportSize()` — each one makes the app lay out again and the next shot differs.

Do not put windows in front of the person using the computer. The app lives in one tab of that window: use it, do not open more tabs there. To check a built docs page, take its picture with a headless Chrome that has its own profile, so nothing appears on screen. If tabs are left over, close the localhost and duplicate ones and keep the app tab.

```bash
open -na "Google Chrome" --args --remote-debugging-port=9222 \
  --user-data-dir=/tmp/sparky-docs-profile \
  --force-device-scale-factor=1 --window-position=40,40 --window-size=1420,1000
```

Capture scripts are local and not in the repo; keep them in a scratch folder. They use `playwright-core` with `chromium.connectOverCDP('http://127.0.0.1:9222')`. The pattern:

1. Connect, force `localStorage.setItem('theme','light')` with `addInitScript`.
2. `page.goto` the app and wait for a heading you know is on the page.
3. Mask the account.
4. Find the card from its heading, or from a piece of text inside it, and climb to the nearest element whose class has `rounded` and `border`.
5. Scroll it into view, then measure again and use the **viewport** rectangle as the clip — a page-coordinate clip outside the viewport throws "Clipped area is either empty".
6. `sips --resampleWidth 1400` for full pages.
7. `process.exit(0)` without closing the browser.

## If a card is empty

Do not fake data in the browser. Add it to the sample-data seeder (`SparkyFitnessServer/services/demoSeedService.ts`), check its column names against the migrations first, then ask the user to restart the server and press **Reset sample data**. A card with no data cannot be photographed.

Known trap: some tables have `NOT NULL` columns that a quick insert forgets (`food_entries.food_id`). A failed insert rolls back the whole seed, so the account looks unchanged.

## Before you finish

```bash
cd docs && pnpm run build        # dead links and missing images fail the build
```

- The build must pass. It also catches a screenshot path that does not exist.
- Every `![](...)` path must exist under `docs/src/public`.
- The page must be in the sidebar in `docs/.vitepress/config.mts`, under its feature.
- Say in your last message which pictures you looked at and which you did not.
