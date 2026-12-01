"""Guided face registration. Samples are held in memory until the administrator finishes the session; only
encrypted embeddings (and one small profile thumbnail) are persisted - never raw image sets."""
import base64
import threading
import time
import uuid

import cv2
import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from ..db import audit, db, get_settings, now, oid
from ..deps import current_user
from ..ml.engine import FaceEngine, assess_quality, decode_jpeg, l2n
from ..ml.pipeline import invalidate_student_cache
from ..ml.store import store
from ..security import encrypt_embedding

router = APIRouter(prefix="/api/enroll", tags=["enrolment"])

# (key, instruction, samples)
STEPS = [("straight", "Look straight at the camera", 4), ("left", "Turn your face slightly left", 3),
         ("right", "Turn your face slightly right", 3), ("up", "Look slightly upward", 2),
         ("down", "Look slightly downward", 2), ("natural", "Maintain a natural expression (a slight smile is fine)", 2),
         ("closer", "Move slightly closer to the camera", 2)]
STEP_TIMEOUT = 18.0
SESSIONS: dict[str, "Enrol"] = {}
_lock = threading.Lock()


class Enrol:
    def __init__(self, student, user, target):
        self.id = uuid.uuid4().hex
        self.student = student
        self.user = user
        self.target = target
        self.step = 0
        self.in_step = 0
        self.step_started = time.time()
        self.embs: list[np.ndarray] = []
        self.crops: list[np.ndarray] = []
        self.widths: list[float] = []
        self.straight_pitch: list[float] = []
        self.last_accept = 0.0
        self.last_active = time.time()
        self.thumb = None
        self.relaxed = 0

    def progress(self):
        return {"id": self.id, "accepted": len(self.embs), "target": self.target, "step": self.step,
                "instruction": STEPS[min(self.step, len(STEPS) - 1)][1], "step_key": STEPS[min(self.step, len(STEPS) - 1)][0],
                "step_done": self.in_step, "step_total": STEPS[min(self.step, len(STEPS) - 1)][2], "complete": self.step >= len(STEPS),
                "steps": [{"key": k, "label": t, "need": n} for k, t, n in STEPS]}


def _pose_ok(es: Enrol, face, key: str, relaxed: bool) -> bool:
    yaw, pitch = face.pose["yaw"], face.pose["pitch"]
    base = float(np.median(es.straight_pitch)) if es.straight_pitch else 0.55
    if key == "straight":
        return abs(yaw) < 0.12
    if relaxed:
        return True
    if key == "left":
        return yaw > 0.10          # nose moves towards image-right when the person turns to their left
    if key == "right":
        return yaw < -0.10
    if key == "up":
        return pitch < base - 0.05
    if key == "down":
        return pitch > base + 0.05
    if key == "closer":
        w = float(np.median(es.widths[:4])) if len(es.widths) >= 3 else 0
        return w == 0 or (face.box[2] - face.box[0]) > 1.12 * w
    return abs(yaw) < 0.3


class StartIn(BaseModel):
    student_id: str


@router.post("/start")
def start(b: StartIn, user=Depends(current_user)):
    s = db.students.find_one({"_id": oid(b.student_id)})
    if not s:
        raise HTTPException(404, "Student not found")
    if not s.get("consent", {}).get("given"):
        raise HTTPException(403, "Biometric consent has not been recorded for this student. Record consent first.")
    FaceEngine.get()
    with _lock:
        for k in [k for k, v in SESSIONS.items() if time.time() - v.last_active > 900]:
            del SESSIONS[k]
        es = Enrol(s, user, sum(x[2] for x in STEPS))
        SESSIONS[es.id] = es
    return es.progress()


@router.post("/{eid}/frame")
async def frame(eid: str, request: Request, _=Depends(current_user)):
    es = SESSIONS.get(eid)
    if not es:
        raise HTTPException(404, "Registration session expired. Start again.")
    data = await request.body()
    return await run_in_threadpool(_process, es, data)


def _process(es: Enrol, data: bytes) -> dict:
    es.last_active = time.time()
    cfg = get_settings()["recognition"]
    img = decode_jpeg(data)
    out = {"accepted": False, "message": "", "box": None, **es.progress()}
    if img is None:
        out["message"] = "Camera frame could not be read."
        return out
    if es.step >= len(STEPS):
        out["message"] = "Registration samples complete. Press Finish."
        return out
    eng = FaceEngine.get()
    faces = eng.detect(img)
    h, w = img.shape[:2]
    if not faces:
        out["message"] = "No face detected. Please look at the camera."
        return out
    if len(faces) > 1:
        out["message"] = "Multiple faces detected. Only the student being registered should be in front of the camera."
        return out
    f = faces[0]
    out["box"] = [float(f.box[0] / w), float(f.box[1] / h), float(f.box[2] / w), float(f.box[3] / h)]
    f.quality = q = assess_quality(f, img.shape, cfg)
    if not q["ok"]:
        out["message"] = q["message"]
        return out
    key, _, need = STEPS[es.step]
    relaxed = time.time() - es.step_started > STEP_TIMEOUT and key != "straight"
    if not _pose_ok(es, f, key, relaxed):
        out["message"] = dict(((k, t) for k, t, _ in STEPS))[key] + "."
        return out
    if time.time() - es.last_accept < 0.45:
        return out
    emb = eng.embed([f.crop])[0]
    if len(es.embs) >= 3:
        ref = l2n(np.mean(es.embs, axis=0))
        if float(emb @ ref) < 0.55:
            out["message"] = "Face does not look consistent with earlier samples. Only one person may register at a time."
            return out
    # reject repeated / nearly identical samples
    if es.embs and max(float(emb @ e) for e in es.embs) > 0.985:
        small = cv2.resize(cv2.cvtColor(f.crop, cv2.COLOR_RGB2GRAY), (32, 32)).astype(np.float32)
        if any(float(np.abs(small - c).mean()) < 4.0 for c in es.crops):
            out["message"] = "Nearly identical sample. Please change your pose slightly."
            return out
    es.crops.append(cv2.resize(cv2.cvtColor(f.crop, cv2.COLOR_RGB2GRAY), (32, 32)).astype(np.float32))
    es.embs.append(emb)
    es.widths.append(float(f.box[2] - f.box[0]))
    if key == "straight":
        es.straight_pitch.append(f.pose["pitch"])
        if es.thumb is None and abs(f.pose["yaw"]) < 0.08:
            es.thumb = cv2.cvtColor(cv2.resize(f.crop, (112, 112)), cv2.COLOR_RGB2BGR)
    if relaxed:
        es.relaxed += 1
    es.last_accept = time.time()
    es.in_step += 1
    if es.in_step >= need:
        es.step += 1
        es.in_step = 0
        es.step_started = time.time()
    out.update(es.progress())
    out.update(accepted=True, message="Sample captured")
    return out


class FinishIn(BaseModel):
    override_duplicate: bool = False
    reason: str = ""


@router.post("/{eid}/finish")
def finish(eid: str, b: FinishIn, user=Depends(current_user)):
    es = SESSIONS.get(eid)
    if not es:
        raise HTTPException(404, "Registration session expired. Start again.")
    cfg = get_settings()["recognition"]
    if len(es.embs) < 12:
        raise HTTPException(400, f"Only {len(es.embs)} valid samples captured. At least 12 are required.")
    embs = np.stack(es.embs)
    centre = l2n(embs.mean(axis=0))
    sims = embs @ centre
    keep = sims >= max(0.6, float(np.median(sims)) - 0.15)       # outlier embedding rejection
    embs = embs[keep]
    if len(embs) < 10:
        raise HTTPException(400, "Samples were inconsistent. Please register again in steady lighting.")
    sid = es.student["_id"]
    # duplicate biometric registration check (against every OTHER student)
    store.reload()
    dup = None
    for e in embs:
        for osid, sc in store.scores(e, 3):
            if osid != str(sid) and sc >= float(cfg["duplicate_threshold"]) and (dup is None or sc > dup[1]):
                dup = (osid, sc)
    if dup and b.override_duplicate and user["role"] != "admin":
        raise HTTPException(403, "Only an administrator can approve a registration that matches an existing student.")
    if dup and not (b.override_duplicate and len(b.reason.strip()) >= 5):
        other = db.students.find_one({"_id": oid(dup[0])}, {"name": 1, "roll_no": 1, "prn": 1})
        raise HTTPException(409, detail={"code": "duplicate_face", "message": "This face appears to belong to an already registered student. "
                                         "Administrator review is required before creating another identity.",
                                         "match": {"name": other["name"], "roll_no": other["roll_no"], "prn": other["prn"], "similarity": round(dup[1], 4)}})
    if dup:
        audit(user, "duplicate_face_override", es.student["roll_no"], {"matched_student": dup[0], "similarity": round(dup[1], 4), "reason": b.reason})
    db.face_embeddings.delete_many({"student_id": sid})       # re-enrolment replaces the previous profile
    db.face_embeddings.insert_many([{"student_id": sid, "vector": encrypt_embedding(e), "created_at": now(), "active": True,
                                     "model": "InceptionResnetV1-vggface2"} for e in embs])
    upd = {"face": {"samples": int(len(embs)), "enrolled_at": now(), "enrolled_by": user["email"], "model": "InceptionResnetV1/VGGFace2",
                    "relaxed_samples": es.relaxed}}
    if es.thumb is not None:
        ok, buf = cv2.imencode(".jpg", es.thumb, [cv2.IMWRITE_JPEG_QUALITY, 80])
        upd["photo"] = "data:image/jpeg;base64," + base64.b64encode(buf).decode()
    db.students.update_one({"_id": sid}, {"$set": upd})
    store.reload()
    invalidate_student_cache()
    audit(user, "face_enrolled", es.student["roll_no"], {"samples": int(len(embs))})
    SESSIONS.pop(eid, None)
    return {"ok": True, "samples": int(len(embs)), "message": "Face registered successfully. You can verify it now."}


@router.delete("/{eid}")
def cancel(eid: str, _=Depends(current_user)):
    SESSIONS.pop(eid, None)
    return {"ok": True}
