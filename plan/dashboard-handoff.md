# Mobile Dashboard handoff

The eleven opt-in cards, their per-instance settings, backup v1/v2 support, and the mobile guide are implemented in the current workspace. Original Home order and the original Daily Scores card are covered by regression tests. The approved designs are in `plan/initial-cards-preview.html`.

## Preview follow-up ready for phone verification

- All eleven additions have distinct picker thumbnails and labeled sample values in Card settings and the layout editor. The samples render locally at the current span and respond to per-card settings. The saved Dashboard reads real data.
- The shared card background now uses the theme-aware gradient from the mockups. Verify the native width and height at matched scale during the screenshot comparison.
- Next Workout can start today’s ready workout plan session or active running-program workout. Tap Muscle Map anywhere on its content to open Exercise Statistics.
- Reload the updated app and run [Luna’s device checklist](luna-dashboard-test-plan.md). Capture the picker, settings and editor states for all eleven cards. Keep the offline baseline screenshots for comparison.

## Device and screenshot artifacts

- Luna saved mockups in `/tmp/sparky-dashboard-luna-screenshots/references/`, 22 native compact/max offline card crops in `offline/`, and 22 mockup/offline pairs in `paired/` under the same root. Baseline picker and editor images are in `picker/` and `editor/`. The Activity Heart offline pair caught a transient loading view.
- The harness backup is `/tmp/Sparky-Luna-QA.json`.
- The current implementation passed mobile validation, five focused suites with 89 tests, and the VitePress build. The full mobile run passed 1,241 suites and failed two native localization suites that received empty output from the validator. The follow-up still needs on-phone verification.
