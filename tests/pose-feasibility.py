"""Offline CPU screen for oriented private PNGs. No library or generation access."""
import hashlib
import itertools
import json
import math
import os
from pathlib import Path
import sys
from time import monotonic

import mediapipe as mp
from mediapipe.tasks.python import vision

MODEL_SHA256 = "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1"


def assess(reference, detected, tolerance):
    """Match skeletons by minimum annotation error without moving the target."""
    def distance(target, candidate, key):
        point = candidate[int(key)]
        return math.dist(target[key], point) if point else math.inf

    if len(detected) != len(reference):
        return {"pass": False, "countMismatch": True}

    def cost(order):
        return sum(
            min(distance(person, detected[idx], key), 3 * tolerance)
            for person, idx in zip(reference, order)
            for key in person
        )

    order = min(itertools.permutations(range(len(reference))), key=cost)
    results = []
    for person, idx in zip(reference, order):
        misses = [
            key for key in person
            if distance(person, detected[idx], key) > tolerance
        ]
        results.append({
            "candidate": idx,
            "missing": [key for key in person if not detected[idx][int(key)]],
            "corrections": misses,
            "fraction": 1 - len(misses) / len(person),
        })
    return {"pass": all(p["fraction"] >= .9 for p in results), "people": results}


def screen(detector, path):
    image = mp.Image.create_from_file(str(path))
    w, h = image.width, image.height
    expected = json.loads(path.with_suffix(".observed").read_text())
    if not 1 <= len(expected) <= 3 or any(len(p) < 6 for p in expected):
        raise ValueError("Missing ground truth")
    for person in expected:
        for key, (x, y) in person.items():
            if key not in {str(i) for i in range(33)} or not (0 <= x < w and 0 <= y < h):
                raise ValueError("Invalid landmark annotation")
    started = monotonic()
    found = detector.detect(image)
    elapsed = round(1000 * (monotonic() - started), 2)
    poses = [
        [
            [p.x * w, p.y * h]
            if min(p.visibility, p.presence) >= .5
            and 0 <= p.x <= 1 and 0 <= p.y <= 1 else None
            for p in person
        ]
        for person in found.pose_landmarks
    ]
    tolerance = .05 * math.hypot(w, h)
    raw = assess(expected, poses, tolerance)
    corrected = None
    edits = path.with_suffix(".corrected")
    if edits.exists():
        reviewed = json.loads(edits.read_text())
        if any(len(points) != 33 for points in reviewed):
            raise ValueError("Corrected poses need 33 landmark positions")
        corrected = assess(expected, reviewed, tolerance)
    return {
        "corrected": corrected,
        "image": hashlib.sha256(path.read_bytes()).hexdigest(),
        "expected": len(expected),
        "count": len(poses),
        "latencyMs": elapsed,
        "tolerance": tolerance,
        "raw": raw,
        "points": poses,
    }


def main(model, output, paths):
    os.umask(0o077)
    data = model.read_bytes()
    if mp.__version__ != "0.10.18" or hashlib.sha256(data).hexdigest() != MODEL_SHA256:
        raise RuntimeError("Unexpected MediaPipe installation or model")
    if len(paths) != 5:
        raise ValueError("Supply five oriented PNGs with sibling .observed files")
    options = vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(
            model_asset_buffer=data, delegate=mp.tasks.BaseOptions.Delegate.CPU
        ),
        running_mode=vision.RunningMode.IMAGE,
        num_poses=4,
    )
    with vision.PoseLandmarker.create_from_options(options) as detector:
        rows = [screen(detector, path) for path in paths]
    passed = [r["expected"] for r in rows if r["raw"]["pass"]]
    ok = len(passed) >= 4 and {2, 3}.issubset(passed) and len({r["image"] for r in rows}) == 5
    after = all(
        all(person["fraction"] == 1 for person in result["people"])
        if "people" in result else False
        for result in (row["corrected"] or row["raw"] for row in rows)
    )
    with output.open("x") as f:
        json.dump({"model": MODEL_SHA256, "rows": rows, "rawPass": ok, "afterCorrections": after}, f)
    for r in rows:
        print(r["expected"], r["count"], r["latencyMs"],
              [p["fraction"] for p in r["raw"].get("people", [])])
    return 0 if ok and after else 1


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]), Path(sys.argv[2]), list(map(Path, sys.argv[3:]))))
