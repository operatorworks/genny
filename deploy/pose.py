"""Extract oriented, normalized joints with the offline CPU model."""
import hashlib
import json
import math
from pathlib import Path
import sys

MODEL_SHA256 = "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1"


def point(p, world):
    if not all(
        v is not None and math.isfinite(v)
        for v in (p.x, p.y, p.visibility, p.presence)
    ):
        return None
    sample = dict(x=p.x, y=p.y, confidence=min(p.visibility, p.presence))
    if world is not None and all(v is not None and math.isfinite(v) for v in (world.x, world.y, world.z)):
        sample["world"] = [world.x, world.y, world.z]
    return sample


def candidates(result):
    poses = result.pose_landmarks
    worlds = result.pose_world_landmarks or []
    if len(poses) > 4 or (worlds and len(worlds) != len(poses)):
        raise ValueError("Unexpected pose count")
    people = []
    for i, pose in enumerate(poses):
        world = worlds[i] if worlds else None
        if len(pose) != 33 or (world is not None and len(world) != 33):
            raise ValueError("Unexpected landmark count")
        people.append([point(p, world[j] if world else None) for j, p in enumerate(pose)])
    return people


def main(model):
    import cv2
    import mediapipe as mp
    from mediapipe.tasks.python import vision
    import numpy as np

    data = model.read_bytes()
    if mp.__version__ != "0.10.18" or hashlib.sha256(data).hexdigest() != MODEL_SHA256:
        raise RuntimeError("Unexpected MediaPipe installation or model")
    cv2.setNumThreads(1)
    source = cv2.imdecode(np.frombuffer(sys.stdin.buffer.read(), np.uint8), cv2.IMREAD_COLOR)
    image = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(source, cv2.COLOR_BGR2RGB))
    options = vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(
            model_asset_buffer=data, delegate=mp.tasks.BaseOptions.Delegate.CPU
        ),
        running_mode=vision.RunningMode.IMAGE,
        num_poses=4,
    )
    with vision.PoseLandmarker.create_from_options(options) as detector:
        print(json.dumps(candidates(detector.detect(image)), allow_nan=False))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
