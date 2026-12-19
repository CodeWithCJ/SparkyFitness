#!/bin/bash
# encode-clip.sh <frames-dir> <out.webp> <quality>
# Downscale to 1200 px wide, list each frame twice, and play at 65 ms (about 15 fps)
# so the real pacing stays as recorded, around 130 ms of screen time per frame.
set -e
SRC="$1"; OUT="$2"; Q="${3:-70}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
LIST=()
i=0
# A glob expands in sorted order, so zero-padded frame names stay in sequence.
for f in "$SRC"/f*.png; do
  [ -e "$f" ] || { echo "no frames matching $SRC/f*.png" >&2; exit 1; }
  n="$WORK/a$(printf '%04d' $i).png"
  sips --resampleWidth 1200 "$f" --out "$n" >/dev/null
  # img2webp reads its arguments in order, so each frame is listed twice.
  LIST+=("$n" "$n")
  i=$((i+1))
done
img2webp -loop 0 -d 65 -lossy -q "$Q" -m 6 "${LIST[@]}" -o "$OUT"
ls -l "$OUT" | awk '{print $5}'
