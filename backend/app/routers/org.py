"""Departments, classes and subjects."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from ..db import audit, db, now, oid, ser
from ..deps import admin_only, current_user

router = APIRouter(prefix="/api", tags=["organisation"])


class DeptIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    code: str = Field(min_length=1, max_length=12)


class ClassIn(BaseModel):
    department_id: str
    year: str = Field(min_length=1, max_length=20)        # e.g. "Third Year"
    name: str = Field(min_length=1, max_length=40)        # e.g. "TE-AIDS"
    division: str = Field(min_length=1, max_length=10)    # e.g. "A"


class SubjectIn(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    code: str = Field(min_length=1, max_length=20)
    class_id: str
    teacher_id: str | None = None


def _dup(fn):
    try:
        return fn()
    except DuplicateKeyError:
        raise HTTPException(409, "This record already exists")


@router.get("/departments")
def departments(_=Depends(current_user)):
    docs = list(db.departments.find().sort("name", 1))
    for d in docs:
        d["class_count"] = db.classes.count_documents({"department_id": d["_id"]})
        d["student_count"] = db.students.count_documents({"department_id": d["_id"]})
    return ser(docs)


@router.post("/departments")
def add_department(b: DeptIn, u=Depends(admin_only)):
    r = _dup(lambda: db.departments.insert_one({"name": b.name.strip(), "code": b.code.strip().upper(), "created_at": now()}))
    audit(u, "department_create", b.name)
    return {"id": str(r.inserted_id)}


@router.put("/departments/{did}")
def edit_department(did: str, b: DeptIn, u=Depends(admin_only)):
    _dup(lambda: db.departments.update_one({"_id": oid(did)}, {"$set": {"name": b.name.strip(), "code": b.code.strip().upper()}}))
    audit(u, "department_update", did)
    return {"ok": True}


@router.delete("/departments/{did}")
def del_department(did: str, u=Depends(admin_only)):
    if db.classes.count_documents({"department_id": oid(did)}) or db.students.count_documents({"department_id": oid(did)}):
        raise HTTPException(409, "Department still has classes or students. Remove them first.")
    db.departments.delete_one({"_id": oid(did)})
    audit(u, "department_delete", did)
    return {"ok": True}


@router.get("/classes")
def classes(department_id: str | None = None, _=Depends(current_user)):
    q = {"department_id": oid(department_id)} if department_id else {}
    docs = list(db.classes.find(q).sort([("year", 1), ("name", 1), ("division", 1)]))
    dnames = {d["_id"]: d["name"] for d in db.departments.find()}
    for c in docs:
        c["department_name"] = dnames.get(c["department_id"], "")
        c["student_count"] = db.students.count_documents({"class_id": c["_id"]})
        c["label"] = f'{c["name"]} - Div {c["division"]} ({c["year"]})'
    return ser(docs)


@router.post("/classes")
def add_class(b: ClassIn, u=Depends(admin_only)):
    if not db.departments.find_one({"_id": oid(b.department_id)}):
        raise HTTPException(400, "Department not found")
    r = _dup(lambda: db.classes.insert_one({"department_id": oid(b.department_id), "year": b.year.strip(), "name": b.name.strip(),
                                            "division": b.division.strip().upper(), "created_at": now()}))
    audit(u, "class_create", b.name)
    return {"id": str(r.inserted_id)}


@router.put("/classes/{cid}")
def edit_class(cid: str, b: ClassIn, u=Depends(admin_only)):
    upd = {"department_id": oid(b.department_id), "year": b.year.strip(), "name": b.name.strip(), "division": b.division.strip().upper()}
    _dup(lambda: db.classes.update_one({"_id": oid(cid)}, {"$set": upd}))
    db.students.update_many({"class_id": oid(cid)}, {"$set": {"department_id": upd["department_id"], "year": upd["year"],
                                                             "class_name": upd["name"], "division": upd["division"]}})
    audit(u, "class_update", cid)
    return {"ok": True}


@router.delete("/classes/{cid}")
def del_class(cid: str, u=Depends(admin_only)):
    if db.students.count_documents({"class_id": oid(cid)}) or db.subjects.count_documents({"class_id": oid(cid)}) or \
            db.attendance_sessions.count_documents({"class_id": oid(cid)}):
        raise HTTPException(409, "Class has students, subjects or attendance sessions. Remove or reassign them first.")
    db.classes.delete_one({"_id": oid(cid)})
    audit(u, "class_delete", cid)
    return {"ok": True}


@router.get("/subjects")
def subjects(class_id: str | None = None, department_id: str | None = None, _=Depends(current_user)):
    q = {}
    if class_id:
        q["class_id"] = oid(class_id)
    if department_id:
        cids = [c["_id"] for c in db.classes.find({"department_id": oid(department_id)}, {"_id": 1})]
        q["class_id"] = {"$in": cids}
    docs = list(db.subjects.find(q).sort("name", 1))
    cmap = {c["_id"]: c for c in db.classes.find()}
    tmap = {t["_id"]: t["name"] for t in db.users.find({}, {"name": 1})}
    for s in docs:
        c = cmap.get(s["class_id"])
        s["class_label"] = f'{c["name"]} - Div {c["division"]}' if c else ""
        s["teacher_name"] = tmap.get(s.get("teacher_id"), "")
    return ser(docs)


@router.post("/subjects")
def add_subject(b: SubjectIn, u=Depends(admin_only)):
    if not db.classes.find_one({"_id": oid(b.class_id)}):
        raise HTTPException(400, "Class not found")
    doc = {"name": b.name.strip(), "code": b.code.strip().upper(), "class_id": oid(b.class_id), "created_at": now()}
    if b.teacher_id:
        doc["teacher_id"] = oid(b.teacher_id)
    r = _dup(lambda: db.subjects.insert_one(doc))
    audit(u, "subject_create", b.name)
    return {"id": str(r.inserted_id)}


@router.put("/subjects/{sid}")
def edit_subject(sid: str, b: SubjectIn, u=Depends(admin_only)):
    upd = {"name": b.name.strip(), "code": b.code.strip().upper(), "class_id": oid(b.class_id)}
    op = {"$set": upd}
    if b.teacher_id:
        upd["teacher_id"] = oid(b.teacher_id)
    else:
        op["$unset"] = {"teacher_id": ""}
    _dup(lambda: db.subjects.update_one({"_id": oid(sid)}, op))
    audit(u, "subject_update", sid)
    return {"ok": True}


@router.delete("/subjects/{sid}")
def del_subject(sid: str, u=Depends(admin_only)):
    if db.attendance_sessions.count_documents({"subject_id": oid(sid)}):
        raise HTTPException(409, "Subject has attendance sessions and cannot be deleted.")
    db.subjects.delete_one({"_id": oid(sid)})
    audit(u, "subject_delete", sid)
    return {"ok": True}
