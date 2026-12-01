"""Dashboard + system settings + recognition performance (all values computed from the database)."""
import datetime as dt
import time

import numpy as np
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from ..db import audit, db, get_settings, now, ser
from ..deps import admin_only, current_user
from ..ml.pipeline import RUNTIME
from ..ml.store import store

router = APIRouter(prefix="/api", tags=["dashboard"])


def _today() -> str:
    return dt.datetime.now().strftime("%Y-%m-%d")


@router.get("/dashboard")
def dashboard(_=Depends(current_user)):
    today = _today()
    sessions_today = list(db.attendance_sessions.find({"date": today}))
    present = 0
    expected = 0
    for s in sessions_today:
        present += db.attendance_records.count_documents({"session_id": s["_id"]})
        expected += db.students.count_documents({"class_id": s["class_id"], "status": {"$ne": "inactive"}})
    active = db.attendance_sessions.find_one({"status": "active"}, sort=[("started_at", -1)])
    active_view = None
    if active:
        c = db.classes.find_one({"_id": active["class_id"]}) or {}
        sub = db.subjects.find_one({"_id": active["subject_id"]}) or {}
        active_view = {"id": str(active["_id"]), "title": active["title"], "class": f'{c.get("name", "")} - Div {c.get("division", "")}',
                       "subject": sub.get("name", ""), "present": db.attendance_records.count_documents({"session_id": active["_id"]}),
                       "roster": db.students.count_documents({"class_id": active["class_id"]})}
    # 14-day trend: present records vs expected roster per day
    days = [(dt.datetime.now() - dt.timedelta(days=i)).strftime("%Y-%m-%d") for i in range(13, -1, -1)]
    trend = []
    for d in days:
        ss = list(db.attendance_sessions.find({"date": d}, {"class_id": 1}))
        p = sum(db.attendance_records.count_documents({"session_id": s["_id"]}) for s in ss)
        e = sum(db.students.count_documents({"class_id": s["class_id"], "status": {"$ne": "inactive"}}) for s in ss)
        trend.append({"date": d, "sessions": len(ss), "present": p, "expected": e, "percentage": round(100 * p / e, 1) if e else None})
    # class-wise attendance over the last 30 days
    since = (dt.datetime.now() - dt.timedelta(days=30)).strftime("%Y-%m-%d")
    classwise = []
    for c in db.classes.find():
        ss = list(db.attendance_sessions.find({"class_id": c["_id"], "date": {"$gte": since}}, {"_id": 1}))
        n = db.students.count_documents({"class_id": c["_id"], "status": {"$ne": "inactive"}})
        if not ss or not n:
            continue
        p = db.attendance_records.count_documents({"session_id": {"$in": [s["_id"] for s in ss]}})
        classwise.append({"class": f'{c["name"]} - {c["division"]}', "sessions": len(ss), "students": n, "percentage": round(100 * p / (n * len(ss)), 1)})
    recent = []
    recs = list(db.attendance_records.find().sort("timestamp", -1).limit(10))
    smap = {s["_id"]: s for s in db.students.find({"_id": {"$in": [r["student_id"] for r in recs]}}, {"name": 1, "roll_no": 1})}
    for r in recs:
        s = smap.get(r["student_id"], {})
        recent.append({"name": s.get("name", ""), "roll_no": s.get("roll_no", ""), "time": ser(r["timestamp"]), "method": r["method"]})
    total_students = db.students.count_documents({})
    enrolled = db.students.count_documents({"face.samples": {"$gt": 0}})
    age = time.time() - RUNTIME["last_frame"] if RUNTIME["last_frame"] else None
    return {"totals": {"students": total_students, "enrolled": enrolled, "departments": db.departments.count_documents({}),
                       "classes": db.classes.count_documents({}), "subjects": db.subjects.count_documents({})},
            "today": {"sessions": len(sessions_today), "present": present, "expected": expected, "absent": max(expected - present, 0),
                      "percentage": round(100 * present / expected, 1) if expected else None},
            "active_session": active_view, "trend": trend, "classwise": classwise, "recent": recent,
            "system": {"embeddings": int(len(store.owners)), "recognition_ready": True, "camera_streaming": age is not None and age < 5,
                       "last_frame_age_s": round(age, 1) if age is not None else None, "mongo": "connected"}}


# ---- settings ------------------------------------------------------------------------------------
class SettingsIn(BaseModel):
    institution: dict | None = None
    recognition: dict | None = None
    liveness: dict | None = None
    attendance: dict | None = None
    camera: dict | None = None


RANGES = {"similarity_threshold": (0.4, 0.95), "ambiguity_margin": (0.0, 0.3), "duplicate_threshold": (0.4, 0.95), "confirm_frames": (1, 10),
          "top_k": (1, 10), "min_face_px": (40, 400), "min_blur_var": (0, 500), "min_brightness": (0, 150), "max_brightness": (150, 255),
          "max_overexposed_ratio": (0, 1), "min_detection_prob": (0.5, 1), "max_yaw": (0.2, 1.0), "samples_required": (12, 30)}


@router.get("/settings")
def read_settings(_=Depends(current_user)):
    s = get_settings()
    s.pop("_id", None)
    return s


@router.put("/settings")
def write_settings(b: SettingsIn, user=Depends(admin_only)):
    cur = get_settings()
    new = {}
    for sec, vals in b.model_dump(exclude_none=True).items():
        if sec not in cur or not isinstance(vals, dict):
            continue
        merged = {**cur[sec]}
        for k, v in vals.items():
            if k not in cur[sec]:
                continue
            if sec == "recognition" and k in RANGES:
                lo, hi = RANGES[k]
                if not isinstance(v, (int, float)) or not lo <= v <= hi:
                    raise HTTPException(400, f"{k} must be between {lo} and {hi}")
            merged[k] = v
        new[sec] = merged
    if new:
        db.settings.update_one({"_id": "system"}, {"$set": new}, upsert=True)
        audit(user, "settings_update", ",".join(new), {k: v for k, v in new.items() if k != "institution"})
    return {"ok": True}


# ---- recognition performance ----------------------------------------------------------------------
MANUAL_TESTS = ["Same student, registration-day clothes", "Same student, completely different clothes", "Same student, different uniform",
                "Same student, different background", "Spectacles on / off", "Different facial expressions", "Moderate head rotation",
                "Low lighting", "Different camera distances", "Unregistered person rejected", "Similar-looking students",
                "Printed photograph spoof", "Mobile screen spoof", "Duplicate attendance attempt", "Recognition after application restart",
                "Recognition on another day"]


@router.get("/performance")
def performance(_=Depends(current_user)):
    cfg = get_settings()["recognition"]
    n = RUNTIME["frames"]
    runtime = {"frames": n, "faces": RUNTIME["faces"],
               "avg_detect_ms": round(1000 * RUNTIME["t_detect"] / n, 1) if n else None,
               "avg_embed_ms": round(1000 * RUNTIME["t_embed"] / n, 1) if n else None,
               "avg_frame_ms": round(1000 * RUNTIME["t_total"] / n, 1) if n else None,
               "processing_fps": round(n / RUNTIME["t_total"], 2) if n and RUNTIME["t_total"] else None}
    # Enrolment-set separability: genuine = same student's embeddings, impostor = different students. Not an independent test.
    store.ensure()
    sep = None
    owners = np.asarray(store.owners)
    if len(set(store.owners)) >= 2:
        m = store.mat
        sims = m @ m.T
        same = owners[:, None] == owners[None, :]
        iu = np.triu_indices(len(owners), 1)
        g, i = sims[iu][same[iu]], sims[iu][~same[iu]]
        thr_rows = []
        for t in np.arange(0.3, 0.95, 0.05):
            thr_rows.append({"threshold": round(float(t), 2), "far": round(float((i >= t).mean()), 5), "frr": round(float((g < t).mean()), 5)})
        sep = {"genuine_pairs": int(len(g)), "impostor_pairs": int(len(i)), "genuine_mean": round(float(g.mean()), 4), "genuine_min": round(float(g.min()), 4),
               "impostor_mean": round(float(i.mean()), 4), "impostor_max": round(float(i.max()), 4), "thresholds": thr_rows,
               "note": "Computed from stored enrolment embeddings only (same-session samples). Genuine scores are optimistic; use scripts/evaluate.py with separate validation/test images for honest FAR/FRR."}
    evals = ser(list(db.evaluations.find({"kind": "evaluation"}).sort("at", -1).limit(10)))
    manual = {m["name"]: m for m in db.evaluations.find({"kind": "manual"})}
    checklist = [{"name": t, "status": manual[t]["status"] if t in manual else "pending", "notes": manual[t].get("notes", "") if t in manual else "",
                  "at": ser(manual[t]["at"]) if t in manual else None} for t in MANUAL_TESTS]
    return {"runtime": runtime, "config": cfg, "enrolment_separation": sep, "evaluations": evals, "manual_tests": checklist,
            "device": "cuda" if __import__("torch").cuda.is_available() else "cpu", "registered_students": store.student_count(), "embeddings": len(store.owners)}


class ManualTestIn(BaseModel):
    name: str
    status: str = Field(pattern="^(pending|passed|failed)$")
    notes: str = Field(default="", max_length=500)


@router.put("/performance/manual-tests")
def set_manual(b: ManualTestIn, user=Depends(current_user)):
    if b.name not in MANUAL_TESTS:
        raise HTTPException(400, "Unknown test")
    db.evaluations.update_one({"kind": "manual", "name": b.name}, {"$set": {"status": b.status, "notes": b.notes, "at": now(), "by": user["email"]}}, upsert=True)
    audit(user, "manual_test_result", b.name, {"status": b.status})
    return {"ok": True}
