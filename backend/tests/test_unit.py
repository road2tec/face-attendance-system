"""Unit tests for logic that does not need a camera or face images."""
import numpy as np

from app.config import DEFAULT_SETTINGS
from app.ml.liveness import LivenessState, L_EYE, R_EYE, NOSE, L_FACE, R_FACE
from app.ml.store import decide
from app.security import decrypt_embedding, encrypt_embedding, hash_password, verify_password


def test_embedding_encryption_roundtrip():
    v = np.random.randn(512).astype(np.float32)
    blob = encrypt_embedding(v)
    assert v.tobytes() not in blob
    assert np.allclose(decrypt_embedding(blob), v)


def test_password_hashing():
    h = hash_password("S3cret!pass")
    assert h != "S3cret!pass" and verify_password("S3cret!pass", h) and not verify_password("wrong", h)


def test_open_set_decision_rules():
    thr, margin = 0.70, 0.08
    assert decide([("a", 0.9), ("b", 0.2)], thr, margin)["decision"] == "match"
    assert decide([("a", 0.65), ("b", 0.2)], thr, margin)["decision"] == "unknown"      # below threshold -> never forced
    assert decide([("a", 0.80), ("b", 0.76)], thr, margin)["decision"] == "ambiguous"    # near-tie between two students
    assert decide([], thr, margin)["decision"] == "unknown"


def _mesh(yaw=0.0, ear_open=True):
    """Synthetic 468-point mesh: only the landmarks used by the liveness logic are meaningful."""
    pts = np.zeros((468, 2), dtype=np.float32) + 100
    pts[L_FACE] = [60, 100]; pts[R_FACE] = [140, 100]
    pts[NOSE] = [100 + yaw * 80, 110]
    h = 6 if ear_open else 0.5
    for idx, cx in ((L_EYE, 80), (R_EYE, 120)):
        pts[idx[0]] = [cx - 8, 90]; pts[idx[3]] = [cx + 8, 90]
        pts[idx[1]] = [cx - 3, 90 - h]; pts[idx[5]] = [cx - 3, 90 + h]
        pts[idx[2]] = [cx + 3, 90 - h]; pts[idx[4]] = [cx + 3, 90 + h]
    return pts


def test_blink_challenge_needs_closed_then_open():
    s = LivenessState({**DEFAULT_SETTINGS["liveness"], "challenges_required": 1})
    s.start(); s.challenges = ["blink"]
    for _ in range(6):
        s.update(_mesh())
    assert s.state == "active"                        # eyes always open -> not passed
    s.update(_mesh(ear_open=False))
    assert s.state == "active"                        # closed only -> not passed
    s.update(_mesh())
    assert s.state == "passed"


def test_timeout_fails_liveness():
    s = LivenessState({**DEFAULT_SETTINGS["liveness"], "challenge_timeout_s": 0})
    s.start()
    import time; time.sleep(0.01)
    s.update(_mesh())
    assert s.state == "failed"


def test_challenges_are_random_and_include_head_turn():
    seen = set()
    for _ in range(40):
        s = LivenessState(DEFAULT_SETTINGS["liveness"]); s.start()
        assert len(set(s.challenges)) == len(s.challenges) == 2 and ({"left", "right"} & set(s.challenges))
        seen.add(tuple(s.challenges))
    assert len(seen) > 1
