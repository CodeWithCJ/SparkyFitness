#!/bin/bash
# encode-clip.sh <frames-dir> <out.webp> <quality>
# Downscale to 1200 px wide, double each frame, and play at 65 ms (about 15 fps)
# so the real pacing stays as recorded, around 130 ms of screen time per frame.
set -e
SRC="$1"; OUT="$2"; Q="${3:-70}"
WORK="$(mktemp -d)"
i=0
for f in $(ls "$SRC"/f*.png | sort); do
  n=$(printf '%04d' $i)
  sips -Z 1200 "$f" --out "$WORK/a$n.png" >/dev/null
  cp "$WORK/a$n.png" "$WORK/b$n.png"
  i=$((i+1))
done
img2webp -loop 0 -d 65 -lossy -q "$Q" -m 6 "$WORK"/a*.png "$WORK"/b*.png -o "$OUT" 2>/dev/null || true
# img2webp reads its arguments in order, so build the doubled list explicitly.
rm -f "$OUT"
LIST=()
for n in $(seq 0 $((i-1))); do
  p=$(printf '%04d' $n)
  LIST+=("$WORK/a$p.png" "$WORK/a$p.png")
done
img2webp -loop 0 -d 65 -lossy -q "$Q" -m 6 "${LIST[@]}" -o "$OUT"
rm -rf "$WORK"
ls -l "$OUT" | awk '{print $5}'
