"""MongoDB connection, indexes, validators and seed data."""
import copy
import datetime as dt

from bson import ObjectId
from pymongo import ASCENDING, DESCENDING, MongoClient
from pymongo.errors import CollectionInvalid

from . import config, security

_client = MongoClient(config.MONGO_URI, serverSelectionTimeoutMS=4000, tz_aware=True)
db = _client[config.MONGO_DB]


def now():
    return dt.datetime.now(dt.timezone.utc)


def oid(value) -> ObjectId:
    try:
        return ObjectId(str(value))
    except Exception:
        from fastapi import HTTPException
        raise HTTPException(400, "Invalid identifier")


def ser(doc):
    """Make a Mongo document JSON friendly (ObjectId -> str, datetimes -> ISO)."""
    if isinstance(doc, list):
        return [ser(d) for d in doc]
    if isinstance(doc, dict):
        out = {}
        for k, v in doc.items():
            if k in ("password_hash",):
                continue
            out["id" if k == "_id" else k] = ser(v)
        return out
    if isinstance(doc, ObjectId):
        return str(doc)
    if isinstance(doc, dt.datetime):
        return (doc if doc.tzinfo else doc.replace(tzinfo=dt.timezone.utc)).isoformat()
    if isinstance(doc, (bytes, bytearray)):
        return None  # never expose binary biometric blobs
    return doc


VALIDATORS = {
    "students": {"bsonType": "object", "required": ["name", "roll_no", "prn", "department_id", "class_id", "email", "consent"],
                 "properties": {"name": {"bsonType": "string", "minLength": 2}, "roll_no": {"bsonType": "string"}, "prn": {"bsonType": "string"},
                                "consent": {"bsonType": "object"}}},
    "users": {"bsonType": "object", "required": ["email", "password_hash", "role"], "properties": {"role": {"enum": ["admin", "teacher", "student"]}}},
    "attendance_records": {"bsonType": "object", "required": ["student_id", "session_id", "status", "method", "timestamp"],
                           "properties": {"status": {"enum": ["present"]}, "method": {"enum": ["face", "manual"]}}},
    "face_embeddings": {"bsonType": "object", "required": ["student_id", "vector"]},
}


def init_db():
    names = set(db.list_collection_names())
    for name in ["users", "students", "face_embeddings", "departments", "classes", "subjects", "attendance_sessions",
                 "attendance_records", "audit_logs", "settings", "evaluations"]:
        if name not in names:
            try:
                db.create_collection(name, validator={"$jsonSchema": VALIDATORS[name]} if name in VALIDATORS else None) if name in VALIDATORS else db.create_collection(name)
            except CollectionInvalid:
                pass
    for name, schema in VALIDATORS.items():      # keep validators current on existing databases
        try:
            db.command("collMod", name, validator={"$jsonSchema": schema})
        except Exception:
            pass
    db.users.create_index("email", unique=True)
    db.students.create_index("roll_no", unique=True)
    db.students.create_index("prn", unique=True)
    db.students.create_index("email", unique=True)
    db.students.create_index([("department_id", ASCENDING), ("class_id", ASCENDING)])
    db.face_embeddings.create_index("student_id")
    db.departments.create_index("name", unique=True)
    db.departments.create_index("code", unique=True)
    db.classes.create_index([("department_id", ASCENDING), ("year", ASCENDING), ("name", ASCENDING), ("division", ASCENDING)], unique=True)
    db.subjects.create_index([("code", ASCENDING), ("class_id", ASCENDING)], unique=True)
    db.attendance_sessions.create_index([("status", ASCENDING), ("started_at", DESCENDING)])
    db.attendance_sessions.create_index([("class_id", ASCENDING), ("date", DESCENDING)])
    # Duplicate prevention: a student can be present once per session.
    db.attendance_records.create_index([("student_id", ASCENDING), ("session_id", ASCENDING)], unique=True)
    db.attendance_records.create_index([("session_id", ASCENDING)])
    db.attendance_records.create_index([("timestamp", DESCENDING)])
    db.audit_logs.create_index([("at", DESCENDING)])
    db.evaluations.create_index([("at", DESCENDING)])
    if not db.settings.find_one({"_id": "system"}):
        db.settings.insert_one(copy.deepcopy(config.DEFAULT_SETTINGS))
    if config.ADMIN_PASSWORD and not db.users.find_one({"role": "admin"}):
        db.users.insert_one({"name": config.ADMIN_NAME, "email": config.ADMIN_EMAIL.lower(), "role": "admin",
                             "password_hash": security.hash_password(config.ADMIN_PASSWORD), "active": True, "created_at": now(),
                             "failed_logins": 0})


def get_settings() -> dict:
    s = db.settings.find_one({"_id": "system"}) or {}
    merged = copy.deepcopy(config.DEFAULT_SETTINGS)
    for sec, vals in s.items():
        if sec == "_id":
            continue
        if isinstance(vals, dict) and isinstance(merged.get(sec), dict):
            merged[sec].update(vals)
        else:
            merged[sec] = vals
    return merged


def audit(user, action: str, target: str = "", detail: dict | None = None):
    db.audit_logs.insert_one({"at": now(), "user_id": str(user["_id"]) if user else None, "user": user.get("email") if user else "system",
                              "action": action, "target": target, "detail": detail or {}})
