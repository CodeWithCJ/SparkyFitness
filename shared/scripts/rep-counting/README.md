# Checking rep counting against videos

Developer tools only. Nothing here runs in the apps or on the server.

Keep videos, dot files and overlays outside the repo (for example in the
git-ignored `WIP/` folder), especially footage of other people.

## Setup

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

## Make body dots

```bash
.venv/bin/python video_to_dots.py <video or folder> <output folder> --overlay
```

This writes `dots/<name>.json` and `overlay/<name>.mp4`. It uses the same model
the apps ship (`pose_landmarker_full.task`); pass `--model` to compare another.

## Count the reps

From `shared/`:

```bash
node scripts/count-reps.ts <output folder>/dots/<name>.json squat --timeline
```

The exercise is one of the keys in `src/repCounting/exerciseDefaults.ts`.

To measure accuracy, count each video by eye first, write the number down, and
only then run the counter. Keep some videos back and never tune against them.
