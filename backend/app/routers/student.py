"""Student panel API: a signed-in student sees only their own data and may mark their own attendance
(1:1 face verification + liveness) in a session the teacher has opened for self-marking with a session code."""
import secrets
import time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from ..db import audit, db, get_settings, now, oid, ser
from ..deps import current_user, student_only
from ..ml.engine import FaceEngine
from ..ml.pipeline import Pipeline
from ..ml.store import store
from ..security import hash_password
from .recognition import PIPES, _gc, attendance_marker

router = APIRouter(prefix="/api", tags=["student-panel"])
_attempts: dict[str, list[float]] = {}


def _me(user):
    s = db.students.find_one({"_id": user["student_id"]})
    if not s:
        raise HTTPException(404, "Student record not found")
    return s


@router.get("/student/overview")
def overview(user=Depends(student_only)):
    s = _me(user)
    sessions = list(db.attendance_sessions.find({"class_id": s["class_id"], "status": {"$in": ["closed", "active"]}}))
    present = {r["session_id"] for r in db.attendance_records.find({"student_id": s["_id"]}, {"session_id": 1})}
    subs = {x["_id"]: x for x in db.subjects.find({"class_id": s["class_id"]})}
    per: dict = {}
    for ss in sessions:
        d = per.setdefault(ss["subject_id"], {"subject": subs.get(ss["subject_id"], {}).get("name", "—"), "code": subs.get(ss["subject_id"], {}).get("code", ""), "sessions": 0, "present": 0})
        d["sessions"] += 1
        d["present"] += 1 if ss["_id"] in present else 0
    for d in per.values():
        d["percentage"] = round(100 * d["present"] / d["sessions"], 1) if d["sessions"] else None
    total, got = len(sessions), sum(1 for x in sessions if x["_id"] in present)
    c = db.classes.find_one({"_id": s["class_id"]}) or {}
    active = []
    for ss in db.attendance_sessions.find({"class_id": s["class_id"], "status": "active"}):
        active.append({"id": str(ss["_id"]), "title": ss["title"], "subject": subs.get(ss["subject_id"], {}).get("name", ""), "teacher": ss.get("teacher", ""),
                       "self_mark": bool(ss.get("self_mark")), "already_marked": ss["_id"] in present})
    return {"student": {"name": s["name"], "roll_no": s["roll_no"], "prn": s["prn"], "email": s["email"], "class": f'{c.get("name", "")} - Div {c.get("division", "")}',
                        "year": s.get("year"), "face_enrolled": bool(s.get("face", {}).get("samples")), "consent": bool(s.get("consent", {}).get("given")),
                        "status": s.get("status", "active")},
            "attendance": {"sessions": total, "present": got, "absent": total - got, "percentage": round(100 * got / total, 1) if total else None,
                           "low_threshold": get_settings()["attendance"]["low_attendance_percent"]},
            "subjects": sorted(per.values(), key=lambda d: d["subject"]), "active_sessions": active}


@router.get("/student/records")
def my_records(page: int = 1, page_size: int = 25, user=Depends(student_only)):
    q = {"student_id": user["student_id"]}
    total = db.attendance_records.count_documents(q)
    recs = list(db.attendance_records.find(q).sort("timestamp", -1).skip((max(page, 1) - 1) * page_size).limit(min(page_size, 100)))
    subs = {x["_id"]: x["name"] for x in db.subjects.find({"_id": {"$in": [r["subject_id"] for r in recs]}})}
    return {"total": total, "page": page, "page_size": page_size,
            "items": [{"id": str(r["_id"]), "date": r["date"], "time": ser(r["timestamp"]), "subject": subs.get(r["subject_id"], ""), "method": r["method"],
                       "source": r.get("source", "")} for r in recs]}


class MarkIn(BaseModel):
    session_id: str
    code: str = Field(min_length=4, max_length=8)


@router.post("/student/mark/start")
def mark_start(b: MarkIn, user=Depends(student_only)):
    s = _me(user)
    key = f'{user["_id"]}:{b.session_id}'
    hist = [t for t in _attempts.get(key, []) if time.time() - t < 120]
    if len(hist) >= 5:
        raise HTTPException(429, "Too many wrong codes. Wait two minutes and ask your teacher for the code.")
    if not s.get("consent", {}).get("given"):
        raise HTTPException(403, "Biometric consent is not recorded. Ask your teacher to mark attendance manually.")
    if not s.get("face", {}).get("samples"):
        raise HTTPException(403, "Your face is not registered yet. Ask your teacher to register it first.")
    if s.get("status") == "inactive":
        raise HTTPException(403, "Your student record is inactive.")
    ss = db.attendance_sessions.find_one({"_id": oid(b.session_id)})
    if not ss or ss["status"] != "active" or ss["class_id"] != s["class_id"]:
        raise HTTPException(400, "This session is not active for your class.")
    if not ss.get("self_mark"):
        raise HTTPException(403, "Your teacher has not opened this session for self-marking.")
    if not secrets.compare_digest(b.code, ss.get("self_code", "")):
        _attempts[key] = hist + [time.time()]
        raise HTTPException(403, "Incorrect session code. Get the code from your teacher.")
    if db.attendance_records.find_one({"student_id": s["_id"], "session_id": ss["_id"]}):
        raise HTTPException(409, "You are already marked present in this session.")
    _gc()
    FaceEngine.get()
    store.ensure()
    for k in [k for k, p in PIPES.items() if p.anonymize and str(p.user["_id"]) == str(user["_id"])]:
        del PIPES[k]
    settings = get_settings()
    p = Pipeline("attendance", settings, session=ss, target_student=str(s["_id"]), user=user, anonymize=True, on_verified=attendance_marker(ss, user))
    PIPES[p.pid] = p
    audit(user, "self_mark_started", s["roll_no"], {"session_id": b.session_id})
    return {"pid": p.pid, "camera": settings["camera"], "liveness_required": settings["liveness"]["required"]}


# ---- staff side -------------------------------------------------------------------------------
class SelfMarkIn(BaseModel):
    enabled: bool


@router.post("/attendance/sessions/{sid}/self-mark")
def toggle_self_mark(sid: str, b: SelfMarkIn, user=Depends(current_user)):
    ss = db.attendance_sessions.find_one({"_id": oid(sid)})
    if not ss or ss["status"] != "active":
        raise HTTPException(400, "Session is not active")
    upd = {"self_mark": b.enabled}
    if b.enabled and not ss.get("self_code"):
        upd["self_code"] = f"{secrets.randbelow(10**6):06d}"
    db.attendance_sessions.update_one({"_id": ss["_id"]}, {"$set": upd})
    audit(user, "self_mark_enabled" if b.enabled else "self_mark_disabled", sid)
    return {"enabled": b.enabled, "code": upd.get("self_code", ss.get("self_code"))}


@router.post("/attendance/sessions/{sid}/self-mark/new-code")
def new_code(sid: str, user=Depends(current_user)):
    code = f"{secrets.randbelow(10**6):06d}"
    r = db.attendance_sessions.update_one({"_id": oid(sid), "status": "active"}, {"$set": {"self_code": code}})
    if not r.matched_count:
        raise HTTPException(400, "Session is not active")
    audit(user, "self_mark_code_changed", sid)
    return {"code": code}


@router.post("/students/{sid}/login")
def create_student_login(sid: str, user=Depends(current_user)):
    """Create (or reset) the student's portal login. The generated password is shown once."""
    s = db.students.find_one({"_id": oid(sid)})
    if not s:
        raise HTTPException(404, "Student not found")
    pw = "St-" + secrets.token_urlsafe(7)
    existing = db.users.find_one({"student_id": s["_id"]})
    if existing:
        db.users.update_one({"_id": existing["_id"]}, {"$set": {"password_hash": hash_password(pw), "active": True, "failed_logins": 0}})
    else:
        if db.users.find_one({"email": s["email"]}):
            raise HTTPException(409, "This email is already used by another account")
        db.users.insert_one({"name": s["name"], "email": s["email"], "role": "student", "student_id": s["_id"], "active": True,
                             "password_hash": hash_password(pw), "created_at": now(), "failed_logins": 0})
    audit(user, "student_login_reset" if existing else "student_login_created", s["roll_no"])
    return {"email": s["email"], "password": pw}


@router.get("/students/{sid}/login")
def has_login(sid: str, _=Depends(current_user)):
    u = db.users.find_one({"student_id": oid(sid)}, {"active": 1, "last_login": 1})
    return {"exists": bool(u), "active": bool(u and u.get("active")), "last_login": ser(u.get("last_login")) if u else None}
