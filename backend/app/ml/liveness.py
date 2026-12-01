"""Active, randomised liveness challenges built on MediaPipe FaceMesh.

Challenges: blink (eyes closed then open), turn head left, turn head right. Two different challenges are drawn at
random for every attempt and at least one is a head turn. Head-turn challenges additionally run a 3D parallax check:
when a real head rotates, facial landmarks do not move like a flat plane; a printed photo or a phone/laptop screen
(held up and tilted) is well approximated by a planar (affine) transform, so its residual stays near zero.

LIMITATIONS (documented in README): a high-quality prerecorded or live-replayed video that contains the requested
action, a 3D mask or a deepfake can still defeat webcam-only liveness. This is a deterrent, not a guarantee.
"""
from __future__ import annotations

import random
import threading
import time

import cv2
import numpy as np

_mesh = None
_mesh_lock = threading.Lock()

# FaceMesh landmark indices
NOSE, L_FACE, R_FACE = 1, 234, 454
L_EYE = [33, 160, 158, 133, 153, 144]
R_EYE = [362, 385, 387, 263, 373, 380]

INSTRUCTIONS = {
    "blink": "Close your eyes for a moment, then open them",
    "left": "Slowly turn your head to your LEFT, then look back at the camera",
    "right": "Slowly turn your head to your RIGHT, then look back at the camera",
}


def _get_mesh():
    global _mesh
    if _mesh is None:
        import mediapipe as mp
        _mesh = mp.solutions.face_mesh.FaceMesh(static_image_mode=True, max_num_faces=1, refine_landmarks=False,
                                                min_detection_confidence=0.5)
    return _mesh


def face_mesh_points(bgr: np.ndarray, box) -> np.ndarray | None:
    """468x2 pixel landmarks (in crop coordinates) for the face inside `box`, or None."""
    h, w = bgr.shape[:2]
    x1, y1, x2, y2 = [float(v) for v in box]
    bw, bh = x2 - x1, y2 - y1
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    s = max(bw, bh) * 0.85
    ax, ay, bx, by = int(max(0, cx - s)), int(max(0, cy - s)), int(min(w, cx + s)), int(min(h, cy + s))
    crop = bgr[ay:by, ax:bx]
    if crop.size == 0:
        return None
    ch, cw = crop.shape[:2]
    if cw < 64 or ch < 64:
        return None
    rgb = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
    with _mesh_lock:
        res = _get_mesh().process(rgb)
    if not res.multi_face_landmarks:
        return None
    lm = res.multi_face_landmarks[0].landmark
    return np.array([[p.x * cw, p.y * ch] for p in lm], dtype=np.float32)


def eye_aspect_ratio(pts: np.ndarray) -> float:
    def ear(idx):
        p = pts[idx]
        return (np.linalg.norm(p[1] - p[5]) + np.linalg.norm(p[2] - p[4])) / (2 * np.linalg.norm(p[0] - p[3]) + 1e-6)
    return float((ear(L_EYE) + ear(R_EYE)) / 2)


def mesh_yaw(pts: np.ndarray) -> float:
    """>0 when the person turns towards their own left (nose moves to image right)."""
    width = max(float(pts[R_FACE][0] - pts[L_FACE][0]), 1e-6)
    return float((pts[NOSE][0] - (pts[L_FACE][0] + pts[R_FACE][0]) / 2) / width)


def depth_residual(neutral: np.ndarray, current: np.ndarray) -> float:
    """Mean residual (in inter-ocular units) after best affine fit neutral->current. ~0 for planar (photo/screen) motion."""
    M, _ = cv2.estimateAffine2D(neutral, current, method=cv2.LMEDS)
    if M is None:
        return 0.0
    pred = neutral @ M[:, :2].T + M[:, 2]
    iod = float(np.linalg.norm(neutral[L_EYE[0]] - neutral[R_EYE[3]])) + 1e-6
    # use the nose / cheek / chin region where 3D parallax is largest
    idx = [1, 4, 5, 6, 195, 197, 98, 327, 2, 94, 168, 10, 152, 234, 454]
    return float(np.mean(np.linalg.norm(pred[idx] - current[idx], axis=1)) / iod)


class LivenessState:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.state = "idle"           # idle | active | passed | failed
        self.challenges: list[str] = []
        self.idx = 0
        self.started = 0.0
        self.ch_started = 0.0
        self.neutral: np.ndarray | None = None
        self.ear_hist: list[float] = []
        self.closed_seen = False
        self.turn_frames = 0
        self.max_resid = 0.0
        self.fail_reason = ""
        self.metrics = {}

    def start(self):
        n = max(1, min(3, int(self.cfg.get("challenges_required", 2))))
        turn = random.choice(["left", "right"])
        others = [c for c in ["blink", "left", "right"] if c != turn]
        picks = [turn] + random.sample(others, n - 1)
        random.shuffle(picks)
        self.challenges, self.idx, self.state = picks, 0, "active"
        self.started = self.ch_started = time.time()
        self._reset_challenge()

    def _reset_challenge(self):
        self.closed_seen, self.turn_frames, self.max_resid = False, 0, 0.0
        self.ch_started = time.time()

    def public(self) -> dict:
        cur = self.challenges[self.idx] if self.state == "active" and self.idx < len(self.challenges) else None
        return {"state": self.state, "challenge": cur, "instruction": INSTRUCTIONS.get(cur, ""),
                "step": min(self.idx + (1 if self.state == "active" else 0), len(self.challenges)) if self.challenges else 0,
                "total": len(self.challenges), "reason": self.fail_reason, "metrics": self.metrics}

    def update(self, pts: np.ndarray | None) -> dict:
        if self.state != "active":
            return self.public()
        now = time.time()
        if now - self.ch_started > float(self.cfg.get("challenge_timeout_s", 12)):
            self.state = "failed"
            self.fail_reason = "Liveness check timed out. The requested action was not detected."
            return self.public()
        if pts is None:
            self.metrics = {"mesh": False}
            return self.public()
        ear, yaw = eye_aspect_ratio(pts), mesh_yaw(pts)
        self.ear_hist = (self.ear_hist + [ear])[-20:]
        base = max(self.ear_hist)
        self.metrics = {"mesh": True, "ear": round(ear, 3), "yaw": round(yaw, 3), "resid": round(self.max_resid, 4)}
        if abs(yaw) < 0.07 and ear > 0.8 * base:
            self.neutral = pts.copy()
        cur = self.challenges[self.idx]
        done = False
        if cur == "blink":
            if ear < base * float(self.cfg.get("blink_ratio", 0.72)) and base > 0.15:
                self.closed_seen = True
            elif self.closed_seen and ear > base * 0.88:
                done = True
        else:
            want = float(self.cfg.get("turn_yaw_threshold", 0.13))
            ok = yaw > want if cur == "left" else yaw < -want
            if ok and self.neutral is not None:
                self.turn_frames += 1
                self.max_resid = max(self.max_resid, depth_residual(self.neutral, pts))
                if self.turn_frames >= 2 and self.max_resid >= float(self.cfg.get("depth_residual_min", 0.02)):
                    done = True
            elif not ok and self.turn_frames == 0:
                pass
        if done:
            self.idx += 1
            if self.idx >= len(self.challenges):
                self.state = "passed"
            else:
                self._reset_challenge()
        return self.public()

    def fail(self, reason: str):
        self.state, self.fail_reason = "failed", reason
