"""Face detection (MTCNN), alignment, quality assessment and embedding (InceptionResnetV1 / VGGFace2).

The *same* preprocessing path is used for registration, verification and attendance.
Identity depends only on the aligned face crop - never on clothing, body or background.
"""
from __future__ import annotations

import threading
from dataclasses import dataclass, field

import cv2
import numpy as np
import torch

# Template (fractions of the 160x160 crop) for the 5 MTCNN landmarks:
# left eye, right eye, nose, mouth-left, mouth-right.
_BASE = np.array([[0.32, 0.38], [0.68, 0.38], [0.50, 0.58], [0.36, 0.78], [0.64, 0.78]], dtype=np.float32)
# scale 0.9 chosen empirically on LFW (scripts/evaluate.py): a little more context around the face gave the lowest FRR at fixed FAR
_TEMPLATE = ((_BASE - 0.5) * 0.9 + 0.5) * 160.0
MAX_SIDE = 640


@dataclass
class Face:
    box: np.ndarray            # x1,y1,x2,y2 in working-frame pixels
    prob: float
    landmarks: np.ndarray      # 5x2
    crop: np.ndarray | None = None      # aligned 160x160 RGB uint8
    quality: dict = field(default_factory=dict)
    pose: dict = field(default_factory=dict)


def resize_working(bgr: np.ndarray) -> np.ndarray:
    h, w = bgr.shape[:2]
    if max(h, w) > MAX_SIDE:
        s = MAX_SIDE / max(h, w)
        bgr = cv2.resize(bgr, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA)
    return bgr


def decode_jpeg(data: bytes) -> np.ndarray | None:
    arr = np.frombuffer(data, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    return None if img is None else resize_working(img)


def l2n(v: np.ndarray) -> np.ndarray:
    v = np.asarray(v, dtype=np.float32)
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-10)


def align_face(rgb: np.ndarray, lm: np.ndarray, mode: str = "landmarks") -> np.ndarray:
    M, _ = cv2.estimateAffinePartial2D(lm.astype(np.float32), _TEMPLATE, method=cv2.LMEDS)
    if M is None:
        raise ValueError("alignment failed")
    return cv2.warpAffine(rgb, M, (160, 160), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def pose_from_landmarks(lm: np.ndarray) -> dict:
    """Coarse head pose ratios from 5 landmarks. yaw>0: face turned towards the person's left (image right)."""
    le, re, nose, ml, mr = lm
    eye_mid = (le + re) / 2
    iod = max(float(np.linalg.norm(re - le)), 1e-6)
    mouth_mid = (ml + mr) / 2
    yaw = float((nose[0] - eye_mid[0]) / iod)
    vert = max(float(mouth_mid[1] - eye_mid[1]), 1e-6)
    pitch = float((nose[1] - eye_mid[1]) / vert)
    roll = float(np.degrees(np.arctan2(re[1] - le[1], re[0] - le[0])))
    return {"yaw": yaw, "pitch": pitch, "roll": roll, "iod": iod}


def illumination_normalize(rgb: np.ndarray) -> np.ndarray:
    """Conservative: CLAHE on luminance only for dark crops; identical at enrolment and recognition."""
    if float(rgb.mean()) >= 90:
        return rgb
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
    lab[:, :, 0] = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(4, 4)).apply(lab[:, :, 0])
    return cv2.cvtColor(lab, cv2.COLOR_LAB2RGB)


def assess_quality(face: Face, frame_shape, cfg: dict) -> dict:
    """Return metrics plus {'ok': bool, 'reason': str|None, 'message': str}."""
    h, w = frame_shape[:2]
    x1, y1, x2, y2 = [float(v) for v in face.box]
    size = min(x2 - x1, y2 - y1)
    gray = cv2.cvtColor(face.crop, cv2.COLOR_RGB2GRAY)
    blur = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    bright = float(gray.mean())
    over = float((gray > 250).mean())
    m = {"size": size, "blur": blur, "brightness": bright, "overexposed": over, "prob": float(face.prob),
         "yaw": face.pose["yaw"], "pitch": face.pose["pitch"], "roll": face.pose["roll"]}
    margin = 2
    reason, msg = None, ""
    if size < cfg["min_face_px"]:
        reason, msg = "small", "Please move closer to the camera."
    elif x1 < margin or y1 < margin or x2 > w - margin or y2 > h - margin:
        reason, msg = "partial", "Face partially outside the frame. Please centre your face."
    elif face.prob < cfg["min_detection_prob"]:
        reason, msg = "obstructed", "Face partially covered or unclear. Please look directly at the camera."
    elif abs(face.pose["yaw"]) > cfg["max_yaw"] or abs(face.pose["roll"]) > 35:
        reason, msg = "rotation", "Please look directly at the camera."
    elif bright < cfg["min_brightness"]:
        reason, msg = "dark", "Insufficient lighting. Please face a light source."
    elif bright > cfg["max_brightness"] or over > cfg["max_overexposed_ratio"]:
        reason, msg = "overexposed", "Face is overexposed. Reduce direct light or glare."
    elif blur < cfg["min_blur_var"]:
        reason, msg = "blur", "Image is blurred. Please hold still."
    m.update({"ok": reason is None, "reason": reason, "message": msg})
    return m


class FaceEngine:
    """Loads MTCNN + InceptionResnetV1 once; thread-safe via a single lock."""

    _instance: "FaceEngine | None" = None
    _guard = threading.Lock()

    @classmethod
    def get(cls) -> "FaceEngine":
        with cls._guard:
            if cls._instance is None:
                cls._instance = FaceEngine()
            return cls._instance

    def __init__(self):
        from facenet_pytorch import MTCNN, InceptionResnetV1
        torch.set_num_threads(max(1, min(4, torch.get_num_threads())))
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.mtcnn = MTCNN(keep_all=True, device=self.device, min_face_size=40, thresholds=[0.6, 0.7, 0.8], post_process=False)
        self.resnet = InceptionResnetV1(pretrained="vggface2").eval().to(self.device)
        self.lock = threading.Lock()

    def detect(self, bgr: np.ndarray) -> list[Face]:
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)          # OpenCV BGR -> RGB
        with self.lock, torch.no_grad():
            boxes, probs, lms = self.mtcnn.detect(rgb, landmarks=True)
        faces: list[Face] = []
        if boxes is None:
            return faces
        for b, p, l in zip(boxes, probs, lms):
            if p is None or b is None:
                continue
            f = Face(box=np.asarray(b, dtype=np.float32), prob=float(p), landmarks=np.asarray(l, dtype=np.float32))
            try:
                f.crop = align_face(rgb, f.landmarks)
            except ValueError:
                continue
            f.pose = pose_from_landmarks(f.landmarks)
            faces.append(f)
        faces.sort(key=lambda f: -(f.box[2] - f.box[0]) * (f.box[3] - f.box[1]))
        return faces

    def embed(self, crops: list[np.ndarray]) -> np.ndarray:
        """Aligned 160x160 RGB crops -> L2-normalised 512-d embeddings (n,512)."""
        if not crops:
            return np.zeros((0, 512), dtype=np.float32)
        batch = np.stack([illumination_normalize(c) for c in crops]).astype(np.float32)
        t = torch.from_numpy(batch).permute(0, 3, 1, 2)
        t = ((t - 127.5) / 128.0).to(self.device)           # fixed_image_standardization used by the VGGFace2 weights
        with self.lock, torch.no_grad():
            e = self.resnet(t).cpu().numpy()
        return l2n(e)
