"""Live recognition pipelines (verification page + attendance sessions) and camera coordination."""
import time

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from pymongo.errors import DuplicateKeyError
from starlette.concurrency import run_in_threadpool

from ..db import audit, db, get_settings, now, oid
from ..deps import any_user, current_user
from ..ml.engine import FaceEngine, decode_jpeg
from ..ml.pipeline import RUNTIME, Pipeline, student_brief
from ..ml.store import store

router = APIRouter(prefix="/api", tags=["recognition"])
PIPES: dict[str, Pipeline] = {}
CAMERA_LOCK: dict = {}          # single owner of the camera at a time (heartbeat based)
LOCK_TTL = 20


def _gc():
    for k in [k for k, p in PIPES.items() if time.time() - p.last_active > 120]:
        del PIPES[k]


def attendance_marker(session: dict, user):
    sid_session = session["_id"]

    def mark(student_id: str, info: dict) -> dict:
        s = db.students.find_one({"_id": oid(student_id)}, {"class_id": 1, "status": 1, "name": 1})
        sess = db.attendance_sessions.find_one({"_id": sid_session}, {"status": 1})
        if not s or not sess or sess["status"] != "active":
            return {"result": "inactive", "message": "Attendance session is not active."}
        if s.get("status") == "inactive":
            return {"result": "inactive", "message": "Student record is inactive. Contact the administrator."}
        if s["class_id"] != session["class_id"]:
            return {"result": "not_in_class", "message": "Verified, but this student is not enrolled in the selected class. Attendance not marked."}
        t = now()
        try:
            db.attendance_records.insert_one({"student_id": s["_id"], "session_id": sid_session, "class_id": session["class_id"],
                                              "subject_id": session["subject_id"], "date": session["date"], "status": "present", "method": "face",
                                              "similarity": round(info["similarity"], 4), "second_similarity": round(info["second"], 4),
                                              "liveness": info["liveness"], "timestamp": t, "marked_by": user["email"],
                                              "source": "student" if user["role"] == "student" else "teacher-camera"})
            db.attendance_sessions.update_one({"_id": sid_session}, {"$set": {"last_activity": t}})
            return {"result": "marked", "message": "Attendance marked present.", "at": t.isoformat()}
        except DuplicateKeyError:
            return {"result": "already", "message": "Attendance already marked for this session.", "at": t.isoformat()}
    return mark


class StartIn(BaseModel):
    mode: str                   # verify | attendance
    student_id: str | None = None
    session_id: str | None = None


@router.post("/pipeline/start")
def start(b: StartIn, user=Depends(current_user)):
    settings = get_settings()
    if b.mode not in ("verify", "attendance"):
        raise HTTPException(400, "Invalid mode")
    session = None
    if b.mode == "attendance":
        session = db.attendance_sessions.find_one({"_id": oid(b.session_id)}) if b.session_id else None
        if not session or session["status"] != "active":
            raise HTTPException(400, "Attendance session is not active")
    if b.student_id and not db.students.find_one({"_id": oid(b.student_id)}):
        raise HTTPException(404, "Student not found")
    _gc()
    FaceEngine.get()
    store.ensure()
    for k in [k for k, p in PIPES.items() if session and p.session and p.session["_id"] == session["_id"] and not p.anonymize]:
        del PIPES[k]
    p = Pipeline(b.mode, settings, session=session, target_student=b.student_id, user=user,
                 on_verified=attendance_marker(session, user) if session else None)
    PIPES[p.pid] = p
    return {"pid": p.pid, "registered_students": store.student_count(), "liveness_required": settings["liveness"]["required"],
            "camera": settings["camera"]}


@router.post("/pipeline/{pid}/frame")
async def frame(pid: str, request: Request, user=Depends(any_user)):
    p = PIPES.get(pid)
    if not p:
        raise HTTPException(404, "Recognition session expired. Restart the camera.")
    if (user["role"] == "student") != bool(p.anonymize) or (p.anonymize and str(p.user["_id"]) != str(user["_id"])):
        raise HTTPException(403, "Not your recognition session")
    img = decode_jpeg(await request.body())
    if img is None:
        raise HTTPException(400, "Unreadable frame")
    out = await run_in_threadpool(p.process, img)
    while p.events:
        e = p.events.pop(0)
        if p.mode == "verify":
            audit(user, "face_verify", e["student_id"], {"status": e["status"], "target": p.target})
    return out


@router.delete("/pipeline/{pid}")
def stop(pid: str, user=Depends(any_user)):
    p = PIPES.get(pid)
    if p and (user["role"] == "student") == bool(p.anonymize) and (not p.anonymize or str(p.user["_id"]) == str(user["_id"])):
        PIPES.pop(pid, None)
    return {"ok": True}


# ---- camera coordination: only one module may own the camera --------------------------------------
class LockIn(BaseModel):
    owner: str
    label: str = ""


def _current_lock():
    if CAMERA_LOCK and time.time() - CAMERA_LOCK["at"] > LOCK_TTL:
        CAMERA_LOCK.clear()
    return CAMERA_LOCK or None


@router.post("/camera/lock")
def lock(b: LockIn, user=Depends(any_user)):
    cur = _current_lock()
    if cur and cur["client"] != b.label:          # `label` identifies the browser tab; another tab/user holds the camera
        raise HTTPException(409, f"Camera is in use by '{cur['owner']}'. Stop it first.")
    CAMERA_LOCK.update({"owner": b.owner, "user": user["email"], "client": b.label, "at": time.time()})
    return {"ok": True}


@router.post("/camera/unlock")
def unlock(b: LockIn, _=Depends(any_user)):
    if CAMERA_LOCK and CAMERA_LOCK.get("owner") == b.owner:
        CAMERA_LOCK.clear()
    return {"ok": True}


@router.get("/camera/status")
def camera_status(_=Depends(current_user)):
    cur = _current_lock()
    age = time.time() - RUNTIME["last_frame"] if RUNTIME["last_frame"] else None
    return {"in_use": bool(cur), "owner": cur["owner"] if cur else None,
            "streaming": age is not None and age < 5, "last_frame_age_s": round(age, 1) if age is not None else None,
            "active_pipelines": len(PIPES)}
