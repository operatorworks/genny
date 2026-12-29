"""Extract oriented, normalized joints with the offline CPU model."""
import hashlib
import json
from pathlib import Path
import sys

import cv2
import mediapipe as mp
from mediapipe.tasks.python import vision
import numpy as np

MODEL_SHA256 = "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1"


def point(p):
    confidence = min(p.visibility, p.presence)
    if not (0 <= p.x <= 1 and 0 <= p.y <= 1 and .5 <= confidence <= 1):
        return None
    return dict(x=p.x, y=p.y, confidence=confidence, visible=True, edited=False)


def main(model):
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
        print(json.dumps([[point(p) for p in pose] for pose in detector.detect(image).pose_landmarks],
                         allow_nan=False))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
