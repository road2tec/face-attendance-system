"""Attendance sessions, records, manual correction (with reasons + audit) and history."""
import datetime as dt

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from ..db import audit, db, now, oid, ser
from ..deps import current_user

router = APIRouter(prefix="/api/attendance", tags=["attendance"])


def _session_view(s: dict) -> dict:
    c = db.classes.find_one({"_id": s["class_id"]}) or {}
    sub = db.subjects.find_one({"_id": s["subject_id"]}) or {}
    s["class_label"] = f'{c.get("name", "")} - Div {c.get("division", "")}' if c else ""
    s["department_name"] = (db.departments.find_one({"_id": c.get("department_id")}) or {}).get("name", "")
    s["subject_name"] = sub.get("name", "")
    s["subject_code"] = sub.get("code", "")
    s["present_count"] = db.attendance_records.count_documents({"session_id": s["_id"]})
    s["roster_count"] = db.students.count_documents({"class_id": s["class_id"], "status": {"$ne": "inactive"}})
    return s


class SessionIn(BaseModel):
    class_id: str
    subject_id: str
    title: str = Field(default="", max_length=60)      # attendance session, e.g. "Lecture 1"


@router.post("/sessions")
def start_session(b: SessionIn, user=Depends(current_user)):
    cls = db.classes.find_one({"_id": oid(b.class_id)})
    sub = db.subjects.find_one({"_id": oid(b.subject_id)})
    if not cls or not sub:
        raise HTTPException(400, "Select a valid class and subject")
    if sub["class_id"] != cls["_id"]:
        raise HTTPException(400, "The subject does not belong to the selected class")
    if db.attendance_sessions.find_one({"class_id": cls["_id"], "subject_id": sub["_id"], "status": "active"}):
        raise HTTPException(409, "An attendance session is already active for this class and subject. Resume or stop it first.")
    t = now()
    doc = {"class_id": cls["_id"], "subject_id": sub["_id"], "department_id": cls["department_id"],
           "title": b.title.strip() or f'{sub["name"]} - {t.astimezone().strftime("%d %b %H:%M")}',
           "date": t.astimezone().strftime("%Y-%m-%d"), "status": "active", "started_at": t, "teacher_id": user["_id"], "teacher": user["name"]}
    r = db.attendance_sessions.insert_one(doc)
    audit(user, "session_start", str(r.inserted_id), {"title": doc["title"]})
    doc["_id"] = r.inserted_id
    return ser(_session_view(doc))


@router.post("/sessions/{sid}/stop")
def stop_session(sid: str, user=Depends(current_user)):
    s = db.attendance_sessions.find_one({"_id": oid(sid)})
    if not s:
        raise HTTPException(404, "Session not found")
    db.attendance_sessions.update_one({"_id": s["_id"]}, {"$set": {"status": "closed", "ended_at": now()}})
    audit(user, "session_stop", sid)
    return {"ok": True}


@router.get("/sessions")
def list_sessions(status: str | None = None, class_id: str | None = None, subject_id: str | None = None,
                  date_from: str | None = None, date_to: str | None = None, limit: int = 100, _=Depends(current_user)):
    q: dict = {}
    if status:
        q["status"] = status
    if class_id:
        q["class_id"] = oid(class_id)
    if subject_id:
        q["subject_id"] = oid(subject_id)
    if date_from or date_to:
        q["date"] = {k: v for k, v in (("$gte", date_from), ("$lte", date_to)) if v}
    docs = list(db.attendance_sessions.find(q).sort("started_at", -1).limit(min(limit, 500)))
    return ser([_session_view(d) for d in docs])


@router.get("/sessions/{sid}")
def session_detail(sid: str, _=Depends(current_user)):
    s = db.attendance_sessions.find_one({"_id": oid(sid)})
    if not s:
        raise HTTPException(404, "Session not found")
    recs = {r["student_id"]: r for r in db.attendance_records.find({"session_id": s["_id"]})}
    roster = list(db.students.find({"class_id": s["class_id"]}, {"name": 1, "roll_no": 1, "prn": 1, "status": 1, "face": 1}).sort("roll_no", 1))
    rows = []
    for st in roster:
        r = recs.pop(st["_id"], None)
        rows.append({"student_id": str(st["_id"]), "name": st["name"], "roll_no": st["roll_no"], "prn": st["prn"], "face_enrolled": bool(st.get("face", {}).get("samples")),
                     "present": bool(r), "record_id": str(r["_id"]) if r else None, "method": r["method"] if r else None,
                     "time": ser(r["timestamp"]) if r else None, "similarity": r.get("similarity") if r else None,
                     "reason": r.get("reason") if r else None})
    needs_review = list(db.audit_logs.find({"action": "liveness_failed", "detail.session_id": sid}).sort("at", -1).limit(50))
    review = {}
    for e in needs_review:
        review.setdefault(e["target"], {"student_id": e["target"], "count": 0, "last": ser(e["at"]), "reason": e["detail"].get("reason")})["count"] += 1
    names = {str(s_["_id"]): s_["name"] for s_ in db.students.find({"_id": {"$in": [oid(k) for k in review]}}, {"name": 1})} if review else {}
    present_ids = {r["student_id"] for r in rows if r["present"]}
    review_list = [{**v, "name": names.get(k, "")} for k, v in review.items() if k not in present_ids]
    recent = [{"name": next((r["name"] for r in rows if r["student_id"] == str(x["student_id"])), ""), "time": ser(x["timestamp"]),
               "method": x["method"], "similarity": x.get("similarity")}
              for x in db.attendance_records.find({"session_id": s["_id"]}).sort("timestamp", -1).limit(15)]
    return {"session": ser(_session_view(s)), "students": rows, "review_queue": review_list, "recent": recent,
            "stats": {"present": len(present_ids), "total": len(rows), "absent": len(rows) - len(present_ids),
                      "percentage": round(100 * len(present_ids) / len(rows), 1) if rows else 0}}


class ManualIn(BaseModel):
    student_id: str
    reason: str = Field(min_length=5, max_length=300)


@router.post("/sessions/{sid}/manual")
def manual_mark(sid: str, b: ManualIn, user=Depends(current_user)):
    s = db.attendance_sessions.find_one({"_id": oid(sid)})
    st = db.students.find_one({"_id": oid(b.student_id)})
    if not s or not st:
        raise HTTPException(404, "Session or student not found")
    if st["class_id"] != s["class_id"]:
        raise HTTPException(400, "Student is not enrolled in this class")
    t = now()
    try:
        db.attendance_records.insert_one({"student_id": st["_id"], "session_id": s["_id"], "class_id": s["class_id"], "subject_id": s["subject_id"],
                                          "date": s["date"], "status": "present", "method": "manual", "reason": b.reason.strip(),
                                          "timestamp": t, "marked_by": user["email"]})
    except DuplicateKeyError:
        raise HTTPException(409, "Student is already marked present in this session")
    audit(user, "attendance_manual_mark", st["roll_no"], {"session_id": sid, "reason": b.reason})
    return {"ok": True}


class RemoveIn(BaseModel):
    reason: str = Field(min_length=5, max_length=300)


@router.post("/records/{rid}/revoke")
def revoke(rid: str, b: RemoveIn, user=Depends(current_user)):
    r = db.attendance_records.find_one({"_id": oid(rid)})
    if not r:
        raise HTTPException(404, "Record not found")
    st = db.students.find_one({"_id": r["student_id"]}) or {}
    db.attendance_records.delete_one({"_id": r["_id"]})
    audit(user, "attendance_revoked", st.get("roll_no", ""), {"session_id": str(r["session_id"]), "method": r["method"], "reason": b.reason,
                                                               "original_time": ser(r["timestamp"])})
    return {"ok": True}


@router.get("/records")
def history(date_from: str | None = None, date_to: str | None = None, class_id: str | None = None, subject_id: str | None = None,
            student_id: str | None = None, method: str | None = None, page: int = 1, page_size: int = 50, _=Depends(current_user)):
    q: dict = {}
    if date_from or date_to:
        q["date"] = {k: v for k, v in (("$gte", date_from), ("$lte", date_to)) if v}
    if class_id:
        q["class_id"] = oid(class_id)
    if subject_id:
        q["subject_id"] = oid(subject_id)
    if student_id:
        q["student_id"] = oid(student_id)
    if method:
        q["method"] = method
    total = db.attendance_records.count_documents(q)
    page_size = max(1, min(page_size, 200))
    recs = list(db.attendance_records.find(q).sort("timestamp", -1).skip((max(page, 1) - 1) * page_size).limit(page_size))
    smap = {s["_id"]: s for s in db.students.find({"_id": {"$in": [r["student_id"] for r in recs]}}, {"name": 1, "roll_no": 1, "prn": 1})}
    subs = {s["_id"]: s for s in db.subjects.find({"_id": {"$in": list({r["subject_id"] for r in recs})}})}
    cls = {c["_id"]: c for c in db.classes.find({"_id": {"$in": list({r["class_id"] for r in recs})}})}
    items = []
    for r in recs:
        s, sub, c = smap.get(r["student_id"], {}), subs.get(r["subject_id"], {}), cls.get(r["class_id"], {})
        items.append({"id": str(r["_id"]), "student_id": str(r["student_id"]), "name": s.get("name", ""), "roll_no": s.get("roll_no", ""), "prn": s.get("prn", ""),
                      "date": r["date"], "time": ser(r["timestamp"]), "subject": sub.get("name", ""), "class": f'{c.get("name", "")} - Div {c.get("division", "")}',
                      "method": r["method"], "similarity": r.get("similarity"), "liveness": r.get("liveness"), "reason": r.get("reason"),
                      "marked_by": r.get("marked_by"), "session_id": str(r["session_id"])})
    return {"total": total, "page": page, "page_size": page_size, "items": items}


@router.get("/audit")
def audit_trail(target: str | None = None, action: str | None = None, limit: int = 100, _=Depends(current_user)):
    q: dict = {}
    if target:
        q["target"] = target
    if action:
        q["action"] = action
    return ser(list(db.audit_logs.find(q).sort("at", -1).limit(min(limit, 500))))
