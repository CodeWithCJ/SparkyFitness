"""Developer tool: turns exercise videos into body-dot files (and overlay videos).

    python video_to_dots.py INPUT OUTPUT_DIR [--overlay] [--model PATH]

INPUT is a video or a folder of .mp4/.mov files. Each video gives
OUTPUT_DIR/dots/<name>.json, which `scripts/count-reps.ts` reads, and with
--overlay also OUTPUT_DIR/overlay/<name>.mp4 with the dots drawn on it.
Videos that already have their files are skipped. The default model is the one
the apps ship, so the results match what a user gets.
"""

import argparse
import json
from pathlib import Path

import cv2
import mediapipe as mp
from mediapipe.tasks.python import BaseOptions, vision

REPO = Path(__file__).resolve().parents[3]
SHIPPED_MODEL = (
    REPO / "SparkyFitnessMobile/modules/pose-tracking/assets/pose_landmarker_full.task"
)
BONES = [
    (11, 12), (11, 13), (13, 15), (12, 14), (14, 16), (11, 23), (12, 24),
    (23, 24), (23, 25), (25, 27), (24, 26), (26, 28), (27, 31), (28, 32),
]
FRAMES_PER_SECOND = 15
LONG_SIDE = 640


def as_point(point):
    return {
        key: round(float(getattr(point, key)), 5)
        for key in ("x", "y", "z", "visibility")
    }


def draw(image, points):
    height, width = image.shape[:2]

    def at(index):
        return int(points[index].x * width), int(points[index].y * height)

    for start, end in BONES:
        cv2.line(image, at(start), at(end), (255, 255, 255), 1, cv2.LINE_AA)
    for index in {i for bone in BONES for i in bone}:
        # Green when the joint is clearly seen, red when the model is guessing.
        color = (90, 220, 0) if points[index].visibility >= 0.5 else (0, 80, 255)
        cv2.circle(image, at(index), 3, color, -1, cv2.LINE_AA)


def analyze(model, video, dots_path, overlay_path):
    detector = vision.PoseLandmarker.create_from_options(
        vision.PoseLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(model)),
            running_mode=vision.RunningMode.VIDEO,
        )
    )
    capture = cv2.VideoCapture(str(video))
    fps = capture.get(cv2.CAP_PROP_FPS) or 30
    step = max(1, round(fps / FRAMES_PER_SECOND))
    frames, writer, size, number = [], None, None, -1
    while capture.grab():
        number += 1
        if number % step:
            continue
        ok, image = capture.retrieve()
        if not ok:
            break
        height, width = image.shape[:2]
        scale = LONG_SIDE / max(height, width)
        image = cv2.resize(image, (int(width * scale), int(height * scale)))
        size = (image.shape[1], image.shape[0])
        time_ms = int(number * 1000 / fps)
        result = detector.detect_for_video(
            mp.Image(
                image_format=mp.ImageFormat.SRGB,
                data=cv2.cvtColor(image, cv2.COLOR_BGR2RGB),
            ),
            time_ms,
        )
        frame = {"timeMs": time_ms, "landmarks": []}
        if result.pose_landmarks:
            points = result.pose_landmarks[0]
            frame["landmarks"] = [as_point(p) for p in points]
            frame["worldLandmarks"] = [
                as_point(p) for p in result.pose_world_landmarks[0]
            ]
            if overlay_path:
                draw(image, points)
        frames.append(frame)
        if overlay_path:
            if writer is None:
                writer = cv2.VideoWriter(
                    str(overlay_path),
                    cv2.VideoWriter_fourcc(*"avc1"),
                    fps / step,
                    size,
                )
                if not writer.isOpened():
                    raise RuntimeError(f"Cannot write the overlay {overlay_path}")
            writer.write(image)
    detector.close()
    capture.release()
    if writer:
        writer.release()
    if not size:
        print(f"{video.name}: could not be read")
        return
    dots_path.write_text(
        json.dumps(
            {"width": size[0], "height": size[1], "frames": frames},
            separators=(",", ":"),
        )
    )
    seen = sum(1 for frame in frames if frame["landmarks"])
    print(f"{video.name}: {len(frames)} frames, {seen} with a person")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--overlay", action="store_true")
    parser.add_argument("--model", type=Path, default=SHIPPED_MODEL)
    args = parser.parse_args()

    cv2.setNumThreads(1)
    videos = (
        sorted(
            p for p in args.input.iterdir() if p.suffix.lower() in (".mp4", ".mov")
        )
        if args.input.is_dir()
        else [args.input]
    )
    (args.output / "dots").mkdir(parents=True, exist_ok=True)
    if args.overlay:
        (args.output / "overlay").mkdir(exist_ok=True)
    for video in videos:
        dots_path = args.output / "dots" / f"{video.name.replace('.', '_')}.json"
        overlay_path = (
            args.output / "overlay" / f"{video.name.replace('.', '_')}.mp4" if args.overlay else None
        )
        if dots_path.exists() and (not overlay_path or overlay_path.exists()):
            continue
        analyze(args.model, video, dots_path, overlay_path)


if __name__ == "__main__":
    main()
