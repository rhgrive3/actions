#!/usr/bin/env python3
"""Extract repeatable angle samples from the linked 2022 Splatoon 3 gear video.

Supply the original downloaded file. Frame/crop outputs are for local comparison,
not assets for the game. ffmpeg and ffprobe are required.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

SOURCE = "https://everyday-star.com/game/spla3lookschange/#toc3"
VIDEO = "https://everyday-star.com/wp-content/uploads/2022/11/hair5.mp4"
DIGEST = "62d69a0f6882621f52189a666df38c1828832aee9d9474ee409cdddf69ba7959"
SAMPLES = (
    (9, "front-oblique-rest", "rest", "reference"),
    (62, "front-turn-start", "gesture", "reference"),
    (80, "right-profile-turn", "turn", "reference"),
    (88, "rear-oblique-turn", "turn", "holdout"),
    (97, "rear-turn", "turn", "reference"),
    (107, "left-profile-turn", "turn", "holdout"),
    (114, "opposite-front-oblique-turn", "turn", "holdout"),
)
CROP = "crop=520:490:656:90"


def call(args):
    return subprocess.check_output(args, text=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    with args.video.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    if digest != DIGEST:
        parser.error("source SHA-256 differs; frame indices are not calibrated for this file")
    info = json.loads(call([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=width,height,r_frame_rate,nb_frames", "-of", "json", str(args.video)
    ]))["streams"][0]
    expected = {"width": 1280, "height": 720, "r_frame_rate": "30/1", "nb_frames": "120"}
    if any(info.get(key) != val for key, val in expected.items()):
        parser.error(f"unexpected video stream {info!r}")
    frame_info = json.loads(call([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_frames",
        "-show_entries", "frame=best_effort_timestamp_time", "-of", "json", str(args.video)
    ]))["frames"]
    if len(frame_info) != 120:
        parser.error("source did not decode into the expected 120 frames")
    args.output.mkdir(parents=True, exist_ok=True)
    frames = []
    for index, label, pose, split in SAMPLES:
        image = f"{index:03d}-{label}.png"
        target = args.output / image
        call([
            "ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(args.video),
            "-map", "0:v:0", "-vf", f"select=eq(n\\,{index}),{CROP}",
            "-frames:v", "1", "-threads", "1", str(target)
        ])
        if not target.is_file() or target.stat().st_size == 0:
            raise RuntimeError(f"no frame produced: {image}")
        frames.append({"file": image, "frame": index, "timeSeconds": float(frame_info[index]["best_effort_timestamp_time"]), "pose": pose, "split": split})
    (args.output / "reference.json").write_text(json.dumps({
        "source": SOURCE, "video": VIDEO, "sha256": digest, "stream": info,
        "crop": {"x": 656, "y": 90, "width": 520, "height": 490},
        "limits": ["Third-party gameplay capture, not provided by Nintendo.",
                   "Camera and model orientation vary; turning frames are not static length measurements.",
                   "The character wears headgear; do not compare headset components as hair."],
        "frames": frames
    }, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
