"""Student records, consent and face-profile management. Embeddings are never returned by any endpoint."""
import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from pymongo.errors import DuplicateKeyError

from ..db import audit, db, now, oid, ser
from ..deps import admin_only, current_user
from ..ml.pipeline import invalidate_student_cache
from ..ml.store import store

router = APIRouter(prefix="/api/students", tags=["students"])


class StudentIn(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    roll_no: str = Field(min_length=1, max_length=30)
    prn: str = Field(min_length=3, max_length=30)
    class_id: str
    email: EmailStr
    consent: bool = False


def _decorate(docs):
    cmap = {c["_id"]: c for c in db.classes.find()}
    dmap = {d["_id"]: d["name"] for d in db.departments.find()}
    for s in docs:
        c = cmap.get(s["class_id"], {})
        s["department_name"] = dmap.get(s["department_id"], "")
        s["class_label"] = f'{c.get("name", "")} - Div {c.get("division", "")}' if c else ""
        s["face_enrolled"] = bool(s.get("face", {}).get("samples"))
    return docs


@router.get("")
def list_students(q: str | None = None, department_id: str | None = None, class_id: str | None = None,
                  face: str | None = None, page: int = 1, page_size: int = 25, _=Depends(current_user)):
    f: dict = {}
    if q:
        rx = {"$regex": re.escape(q), "$options": "i"}
        f["$or"] = [{"name": rx}, {"roll_no": rx}, {"prn": rx}, {"email": rx}]
    if department_id:
        f["department_id"] = oid(department_id)
    if class_id:
        f["class_id"] = oid(class_id)
    if face == "enrolled":
        f["face.samples"] = {"$gt": 0}
    elif face == "pending":
        f["face.samples"] = {"$not": {"$gt": 0}}
    total = db.students.count_documents(f)
    page_size = max(1, min(page_size, 200))
    docs = list(db.students.find(f, {"photo": 0}).sort([("roll_no", 1)]).skip((max(page, 1) - 1) * page_size).limit(page_size))
    return {"total": total, "page": page, "page_size": page_size, "items": ser(_decorate(docs))}


@router.get("/{sid}")
def get_student(sid: str, _=Depends(current_user)):
    d = db.students.find_one({"_id": oid(sid)})
    if not d:
        raise HTTPException(404, "Student not found")
    out = ser(_decorate([d])[0])
    recs = db.attendance_records.count_documents({"student_id": d["_id"]})
    sessions = db.attendance_sessions.count_documents({"class_id": d["class_id"], "status": {"$in": ["closed", "active"]}})
    out["attendance"] = {"present": recs, "sessions": sessions, "percentage": round(100 * recs / sessions, 1) if sessions else None}
    return out


def _class_fields(class_id: str):
    c = db.classes.find_one({"_id": oid(class_id)})
    if not c:
        raise HTTPException(400, "Class not found")
    return c, {"class_id": c["_id"], "department_id": c["department_id"], "year": c["year"], "class_name": c["name"], "division": c["division"]}


@router.post("")
def create_student(b: StudentIn, u=Depends(current_user)):
    _, cf = _class_fields(b.class_id)
    doc = {"name": b.name.strip(), "roll_no": b.roll_no.strip(), "prn": b.prn.strip().upper(), "email": b.email.lower(), **cf,
           "consent": {"given": b.consent, "at": now() if b.consent else None, "recorded_by": u["email"], "scope": "face-recognition attendance"},
           "registered_at": now(), "status": "active", "face": {"samples": 0}}
    try:
        r = db.students.insert_one(doc)
    except DuplicateKeyError as e:
        field = next(iter(e.details.get("keyPattern", {"value": 1})))
        raise HTTPException(409, f"A student with this {field.replace('_', ' ')} already exists")
    audit(u, "student_create", doc["roll_no"])
    return {"id": str(r.inserted_id)}


@router.put("/{sid}")
def update_student(sid: str, b: StudentIn, u=Depends(current_user)):
    cur = db.students.find_one({"_id": oid(sid)})
    if not cur:
        raise HTTPException(404, "Student not found")
    _, cf = _class_fields(b.class_id)
    upd = {"name": b.name.strip(), "roll_no": b.roll_no.strip(), "prn": b.prn.strip().upper(), "email": b.email.lower(), **cf}
    try:
        db.students.update_one({"_id": cur["_id"]}, {"$set": upd})
    except DuplicateKeyError:
        raise HTTPException(409, "Roll number, PRN or email already used by another student")
    invalidate_student_cache()
    audit(u, "student_update", cur["roll_no"])
    return {"ok": True}


class ConsentIn(BaseModel):
    given: bool


@router.put("/{sid}/consent")
def set_consent(sid: str, b: ConsentIn, u=Depends(current_user)):
    d = db.students.find_one({"_id": oid(sid)})
    if not d:
        raise HTTPException(404, "Student not found")
    db.students.update_one({"_id": d["_id"]}, {"$set": {"consent.given": b.given, "consent.at": now() if b.given else None,
                                                        "consent.recorded_by": u["email"]}})
    if not b.given:    # withdrawal of consent erases the biometric profile
        _delete_face(d["_id"])
    audit(u, "consent_granted" if b.given else "consent_withdrawn", d["roll_no"])
    return {"ok": True}


def _delete_face(student_oid):
    db.face_embeddings.delete_many({"student_id": student_oid})
    db.students.update_one({"_id": student_oid}, {"$set": {"face": {"samples": 0}}, "$unset": {"photo": ""}})
    store.reload()


@router.delete("/{sid}/face")
def delete_face(sid: str, u=Depends(admin_only)):
    d = db.students.find_one({"_id": oid(sid)})
    if not d:
        raise HTTPException(404, "Student not found")
    _delete_face(d["_id"])
    audit(u, "face_profile_deleted", d["roll_no"])
    return {"ok": True}


@router.get("/{sid}/photo")
def photo(sid: str, _=Depends(current_user)):
    d = db.students.find_one({"_id": oid(sid)}, {"photo": 1})
    return {"photo": d.get("photo") if d else None}


@router.delete("/{sid}")
def delete_student(sid: str, u=Depends(admin_only)):
    d = db.students.find_one({"_id": oid(sid)})
    if not d:
        raise HTTPException(404, "Student not found")
    if db.attendance_records.count_documents({"student_id": d["_id"]}):
        raise HTTPException(409, "Student has attendance records. Mark the student inactive instead of deleting.")
    _delete_face(d["_id"])
    db.users.delete_many({"student_id": d["_id"]})
    db.students.delete_one({"_id": d["_id"]})
    audit(u, "student_delete", d["roll_no"])
    return {"ok": True}


class StatusIn(BaseModel):
    status: str = Field(pattern="^(active|inactive)$")


@router.put("/{sid}/status")
def set_status(sid: str, b: StatusIn, u=Depends(admin_only)):
    db.students.update_one({"_id": oid(sid)}, {"$set": {"status": b.status}})
    invalidate_student_cache()
    audit(u, "student_status", sid, {"status": b.status})
    return {"ok": True}
