"""Make a neutral pose guide from a normalized PNG using local CPU models."""
import sys
import cv2
import mediapipe as mp
import numpy as np

cv2.setNumThreads(1)
image = cv2.imdecode(np.frombuffer(sys.stdin.buffer.read(), np.uint8), cv2.IMREAD_COLOR)
h, w = image.shape[:2]
scale = 768 / max(h, w)
w, h = max(1, round(w * scale)), max(1, round(h * scale))
rgb = cv2.cvtColor(cv2.resize(image, (w, h)), cv2.COLOR_BGR2RGB)
with mp.solutions.pose.Pose(static_image_mode=True, model_complexity=1,
                            min_detection_confidence=0.25, enable_segmentation=True) as detector:
    result = detector.process(rgb)
if result.pose_landmarks is None:
    sys.exit(2)
points = result.pose_landmarks.landmark
mask = (result.segmentation_mask > 0.5).astype(np.uint8)
if not 0.01 < mask.mean() < 0.99:
    sys.exit(2)
# Render synthetic values only. Strip skin, hair texture, clothing and surroundings.
guide = np.where(mask, 172, 250).astype(np.uint8)
def xy(i):
    return round(points[i].x * w), round(points[i].y * h)

joints = set()
for a, b in sorted(mp.solutions.pose.POSE_CONNECTIONS):
    if min(a, b) < 11 or min(points[a].visibility, points[b].visibility) < 0.5:
        continue
    cv2.line(guide, xy(a), xy(b), 70, 6, cv2.LINE_AA)
    joints.update([a, b])
if len(joints) < 3:
    sys.exit(2)
for i in sorted(joints):
    cv2.circle(guide, xy(i), 6, 38, -1, cv2.LINE_AA)
sys.stdout.buffer.write(cv2.imencode(".png", guide)[1].tobytes())
