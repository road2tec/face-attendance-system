"""End-to-end API test using REAL face photos (LFW public dataset) through the real MTCNN + FaceNet pipeline.

Camera frames are replaced by JPEG images of different photos of the same people (different clothes, backgrounds,
lighting and expressions - LFW is unconstrained). Run:  python -m pytest tests -v -s
"""
import csv
import io
import json
import os
import pathlib

import pytest

from tests.conftest import LFW

pytestmark = pytest.mark.skipif(not LFW.exists(), reason="LFW dataset not downloaded (scripts/fetch_lfw.py)")
RESULTS = {}


def people(n_reg=4):
    ranked = sorted([p for p in LFW.iterdir() if p.is_dir()], key=lambda p: -len(list(p.glob("*.jpg"))))
    ranked = [p for p in ranked if len(list(p.glob("*.jpg"))) >= 40]
    return ranked[:n_reg], ranked[n_reg]


def imgs(p):
    return sorted(p.glob("*.jpg"))


@pytest.fixture(scope="module")
def admin(client):
    from app import config
    r = client.post("/api/auth/login", json={"email": config.ADMIN_EMAIL, "password": config.ADMIN_PASSWORD})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


@pytest.fixture(scope="module")
def world(client, admin):
    d = client.post("/api/departments", json={"name": "Artificial Intelligence", "code": "AIDS"}, headers=admin).json()["id"]
    c = client.post("/api/classes", json={"department_id": d, "year": "Third Year", "name": "TE-AIDS", "division": "A"}, headers=admin).json()["id"]
    s = client.post("/api/subjects", json={"name": "Machine Learning", "code": "ML301", "class_id": c}, headers=admin).json()["id"]
    reg, unreg = people()
    students = {}
    for i, p in enumerate(reg):
        r = client.post("/api/students", json={"name": p.name.replace("_", " "), "roll_no": f"R{i+1:02d}", "prn": f"PRN{1000+i}", "class_id": c,
                                              "email": f"s{i}@college.edu", "consent": True}, headers=admin)
        assert r.status_code == 200, r.text
        students[p.name] = {"id": r.json()["id"], "dir": p}
    return {"dept": d, "cls": c, "sub": s, "students": students, "unreg": unreg}


def frames_for(client, pid, headers, paths, until=None, max_frames=40):
    out = []
    for path in paths[:max_frames]:
        r = client.post(f"/api/pipeline/{pid}/frame", content=path.read_bytes(), headers={**headers, "Content-Type": "application/octet-stream"})
        assert r.status_code == 200, r.text
        out.append(r.json())
        if until and until(r.json()):
            break
    return out


def test_requires_authentication(client):
    assert client.get("/api/students").status_code == 401
    assert client.get("/api/dashboard").status_code == 401
    assert client.post("/api/auth/login", json={"email": "x@y.z", "password": "bad"}).status_code == 401


def test_enrolment_with_real_faces(client, admin, world, monkeypatch):
    from app.routers import enroll
    monkeypatch.setattr(enroll, "STEP_TIMEOUT", -1)     # photos cannot "turn": let pose steps relax immediately
    for name, st in world["students"].items():
        r = client.post("/api/enroll/start", json={"student_id": st["id"]}, headers=admin)
        assert r.status_code == 200, r.text
        eid, target = r.json()["id"], r.json()["target"]
        paths = imgs(st["dir"])[:36]
        accepted, rejected = 0, {}
        for path in paths:
            enroll.SESSIONS[eid].last_accept = 0
            j = client.post(f"/api/enroll/{eid}/frame", content=path.read_bytes(), headers=admin).json()
            if j["accepted"]:
                accepted = j["accepted"] if isinstance(j["accepted"], int) else accepted
            rejected[j["message"]] = rejected.get(j["message"], 0) + 1
            if j["complete"]:
                break
        st["enrol_last_index"] = paths.index(path)
        fin = client.post(f"/api/enroll/{eid}/finish", json={}, headers=admin)
        assert fin.status_code == 200, f"{name}: {fin.text} {rejected}"
        assert fin.json()["samples"] >= 10
    # biometric data never leaves the API
    body = client.get("/api/students", headers=admin).text
    assert "vector" not in body and "embedding" not in body.lower().replace("embeddings", "")
    from app.db import db
    assert db.face_embeddings.count_documents({}) >= 40
    doc = db.face_embeddings.find_one()
    assert isinstance(doc["vector"], bytes) and len(doc["vector"]) != 512 * 4        # encrypted, not raw float32


def test_duplicate_registration_requires_admin_review(client, admin, world, monkeypatch):
    from app.routers import enroll
    monkeypatch.setattr(enroll, "STEP_TIMEOUT", -1)
    first = next(iter(world["students"].values()))
    r = client.post("/api/students", json={"name": "Duplicate Person", "roll_no": "R99", "prn": "PRN9999", "class_id": world["cls"], "email": "dup@college.edu", "consent": True}, headers=admin)
    sid = r.json()["id"]
    eid = client.post("/api/enroll/start", json={"student_id": sid}, headers=admin).json()["id"]
    for path in imgs(first["dir"])[-40:]:
        enroll.SESSIONS[eid].last_accept = 0
        j = client.post(f"/api/enroll/{eid}/frame", content=path.read_bytes(), headers=admin).json()
        if j["complete"]:
            break
    fin = client.post(f"/api/enroll/{eid}/finish", json={}, headers=admin)
    assert fin.status_code == 409 and fin.json()["detail"]["code"] == "duplicate_face"
    assert client.post(f"/api/enroll/{eid}/finish", json={"override_duplicate": True, "reason": ""}, headers=admin).status_code == 409
    client.delete(f"/api/enroll/{eid}", headers=admin)
    client.delete(f"/api/students/{sid}", headers=admin)


def _set_liveness(client, admin, required, timeout=12):
    r = client.put("/api/settings", json={"liveness": {"required": required, "challenge_timeout_s": timeout}}, headers=admin)
    assert r.status_code == 200


def test_attendance_recognition_marks_correct_students_only(client, admin, world):
    _set_liveness(client, admin, False)
    sess = client.post("/api/attendance/sessions", json={"class_id": world["cls"], "subject_id": world["sub"], "title": "Lecture 1"}, headers=admin).json()
    world["session"] = sess["id"]
    from app.db import db, oid
    recognised, wrong = {}, 0
    for name, st in world["students"].items():
        pid = client.post("/api/pipeline/start", json={"mode": "attendance", "session_id": sess["id"]}, headers=admin).json()["pid"]
        test_paths = imgs(st["dir"])[st["enrol_last_index"] + 1:][:30]       # photos never used for enrolment
        out = frames_for(client, pid, admin, test_paths, until=lambda j: any(f["status"] in ("marked", "already_marked") for f in j["faces"]), max_frames=30)
        for j in out:
            for f in j["faces"]:
                if f["student"] and f["student"]["id"] != st["id"]:
                    wrong += 1
        recognised[name] = any(f["status"] == "marked" for j in out for f in j["faces"])
        client.delete(f"/api/pipeline/{pid}", headers=admin)
    RESULTS["recognised_registered"] = recognised
    assert wrong == 0, "a student was labelled as someone else"
    assert sum(recognised.values()) >= 3, f"registered students recognised: {recognised}"
    marked = db.attendance_records.count_documents({"session_id": oid(sess["id"])})
    assert marked == sum(recognised.values())


def test_unregistered_person_is_never_marked(client, admin, world):
    from app.db import db, oid
    before = db.attendance_records.count_documents({})
    pid = client.post("/api/pipeline/start", json={"mode": "attendance", "session_id": world["session"]}, headers=admin).json()["pid"]
    out = frames_for(client, pid, admin, imgs(world["unreg"])[:25], max_frames=25)
    statuses = {f["status"] for j in out for f in j["faces"]}
    assert not statuses & {"marked", "verified", "already_marked"}, statuses
    assert all(not f["student"] for j in out for f in j["faces"] if f["status"] == "unknown")
    assert db.attendance_records.count_documents({}) == before
    RESULTS["unregistered_statuses"] = sorted(statuses)


def test_no_duplicate_attendance(client, admin, world):
    from app.db import db, oid
    name, st = next((n, s) for n, s in world["students"].items() if RESULTS["recognised_registered"].get(n))
    pid = client.post("/api/pipeline/start", json={"mode": "attendance", "session_id": world["session"]}, headers=admin).json()["pid"]
    paths = imgs(st["dir"])[st["enrol_last_index"] + 1:][:40]
    frames_for(client, pid, admin, paths + paths, max_frames=60)
    n = db.attendance_records.count_documents({"student_id": oid(st["id"]), "session_id": oid(world["session"])})
    assert n == 1
    from pymongo.errors import DuplicateKeyError
    rec = db.attendance_records.find_one({"student_id": oid(st["id"])})
    rec.pop("_id")
    with pytest.raises(DuplicateKeyError):
        db.attendance_records.insert_one(rec)               # unique (studentId, sessionId) index


def test_static_photo_cannot_pass_liveness(client, admin, world):
    """A single still image (printed-photo / phone-photo proxy) must never satisfy the blink / head-turn challenge."""
    from app.db import db, oid
    client.post(f"/api/attendance/sessions/{world['session']}/stop", headers=admin)
    _set_liveness(client, admin, True, timeout=3)
    sess = client.post("/api/attendance/sessions", json={"class_id": world["cls"], "subject_id": world["sub"], "title": "Lecture 2"}, headers=admin).json()
    name, st = next((n, s) for n, s in world["students"].items() if RESULTS["recognised_registered"].get(n))
    pid = client.post("/api/pipeline/start", json={"mode": "attendance", "session_id": sess["id"]}, headers=admin).json()["pid"]
    photo = imgs(st["dir"])[st["enrol_last_index"] + 1:][0]
    import time
    seen = set()
    t0 = time.time()
    while time.time() - t0 < 14:
        j = client.post(f"/api/pipeline/{pid}/frame", content=photo.read_bytes(), headers=admin).json()
        seen |= {f["status"] for f in j["faces"]}
    assert db.attendance_records.count_documents({"session_id": oid(sess["id"])}) == 0
    assert seen & {"liveness", "liveness_failed"}, seen                      # a challenge was issued and was not satisfied
    assert not seen & {"marked", "verified"}
    RESULTS["static_photo_statuses"] = sorted(seen)
    d = client.get(f"/api/attendance/sessions/{sess['id']}", headers=admin).json()
    assert any(q["student_id"] == st["id"] for q in d["review_queue"])       # routed to manual review, not auto-absent
    # manual review path with recorded reason + audit
    r = client.post(f"/api/attendance/sessions/{sess['id']}/manual", json={"student_id": st["id"], "reason": "Teacher visually confirmed"}, headers=admin)
    assert r.status_code == 200
    assert db.audit_logs.count_documents({"action": "attendance_manual_mark"}) == 1
    client.post(f"/api/attendance/sessions/{sess['id']}/stop", headers=admin)
    _set_liveness(client, admin, False)


def test_recognition_survives_restart(client, admin, world):
    """Embeddings live in MongoDB: dropping the in-memory cache and reloading must still recognise a registered student (1:1)."""
    from app.ml.store import store
    from app.ml.pipeline import invalidate_student_cache
    store.mat, store.owners, store.counts, store.loaded = store.mat[:0], [], {}, False
    invalidate_student_cache()
    name, st = next((n, s) for n, s in world["students"].items() if RESULTS["recognised_registered"].get(n))
    pid = client.post("/api/pipeline/start", json={"mode": "verify", "student_id": st["id"]}, headers=admin).json()["pid"]
    out = frames_for(client, pid, admin, imgs(st["dir"])[st["enrol_last_index"] + 1:], until=lambda j: any(f["status"] == "verified" for f in j["faces"]), max_frames=30)
    assert any(f["status"] == "verified" and f["student"]["id"] == st["id"] for j in out for f in j["faces"])


def test_student_panel_self_attendance(client, admin, world):
    """Student signs in, enters the teacher's session code and is verified 1:1 against their OWN face only."""
    from app.db import db, oid
    names = [n for n in world["students"] if RESULTS["recognised_registered"].get(n)]
    me, other = world["students"][names[0]], world["students"][names[1]]
    cred = client.post(f"/api/students/{me['id']}/login", headers=admin).json()
    r = client.post("/api/auth/login", json={"email": cred["email"], "password": cred["password"]})
    assert r.status_code == 200 and r.json()["user"]["role"] == "student"
    stu = {"Authorization": f"Bearer {r.json()['token']}"}
    # students cannot reach any staff endpoint
    for url in ("/api/students", "/api/dashboard", "/api/reports", "/api/settings", "/api/users", "/api/attendance/sessions"):
        assert client.get(url, headers=stu).status_code == 403, url
    ov = client.get("/api/student/overview", headers=stu).json()
    assert ov["student"]["face_enrolled"] and ov["student"]["roll_no"]
    # teacher opens a session for self-marking
    sess = client.post("/api/attendance/sessions", json={"class_id": world["cls"], "subject_id": world["sub"], "title": "Lecture 3"}, headers=admin).json()
    assert client.post("/api/student/mark/start", json={"session_id": sess["id"], "code": "000000"}, headers=stu).status_code == 403   # not enabled yet
    en = client.post(f"/api/attendance/sessions/{sess['id']}/self-mark", json={"enabled": True}, headers=admin).json()
    assert len(en["code"]) == 6
    bad = "000000" if en["code"] != "000000" else "111111"
    assert client.post("/api/student/mark/start", json={"session_id": sess["id"], "code": bad}, headers=stu).status_code == 403
    ok = client.post("/api/student/mark/start", json={"session_id": sess["id"], "code": en["code"]}, headers=stu)
    assert ok.status_code == 200, ok.text
    pid = ok.json()["pid"]
    assert client.post(f"/api/pipeline/{pid}/frame", content=b"x", headers=admin).status_code == 403      # staff cannot hijack it
    # somebody else's face on this student's camera must never mark attendance
    out = frames_for(client, pid, stu, imgs(other["dir"])[other["enrol_last_index"] + 1:], max_frames=12)
    assert not any(f["status"] in ("marked", "verified") for j in out for f in j["faces"])
    assert all(not f["student"] for j in out for f in j["faces"])                                           # no names leaked
    assert db.attendance_records.count_documents({"session_id": oid(sess["id"])}) == 0
    # the student's own face is accepted
    out = frames_for(client, pid, stu, imgs(me["dir"])[me["enrol_last_index"] + 1:], until=lambda j: any(f["status"] == "marked" for f in j["faces"]), max_frames=30)
    rec = db.attendance_records.find_one({"session_id": oid(sess["id"])})
    assert rec and str(rec["student_id"]) == me["id"] and rec["source"] == "student"
    assert client.get("/api/student/overview", headers=stu).json()["attendance"]["present"] >= 1
    client.post(f"/api/attendance/sessions/{sess['id']}/stop", headers=admin)


def test_reports_match_database(client, admin, world):
    from app.db import db
    rep = client.get("/api/reports", params={"kind": "custom", "date_from": "2000-01-01", "date_to": "2100-01-01", "class_id": world["cls"]}, headers=admin).json()
    present_db = db.attendance_records.count_documents({})
    assert sum(r["present"] for r in rep["students"]) == present_db
    assert rep["summary"]["sessions"] == db.attendance_sessions.count_documents({})
    csvr = client.get("/api/reports/export", params={"format": "csv", "kind": "custom", "date_from": "2000-01-01", "date_to": "2100-01-01", "class_id": world["cls"]}, headers=admin)
    rows = list(csv.reader(io.StringIO(csvr.content.decode("utf-8-sig"))))
    assert len(rows) - 1 == len(rep["students"]) and sum(int(r[5]) for r in rows[1:]) == present_db
    x = client.get("/api/reports/export", params={"format": "xlsx", "kind": "custom", "date_from": "2000-01-01", "date_to": "2100-01-01", "class_id": world["cls"]}, headers=admin)
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(x.content))
    assert wb["Students"].max_row - 1 == len(rep["students"])
    pdf = client.get("/api/reports/export", params={"format": "pdf", "kind": "custom", "date_from": "2000-01-01", "date_to": "2100-01-01", "class_id": world["cls"]}, headers=admin)
    assert pdf.content[:4] == b"%PDF" and len(pdf.content) > 2000


def test_dashboard_uses_database_values(client, admin, world):
    from app.db import db
    d = client.get("/api/dashboard", headers=admin).json()
    assert d["totals"]["students"] == db.students.count_documents({}) == 4
    assert d["totals"]["enrolled"] == 4
    assert d["today"]["present"] == db.attendance_records.count_documents({})


def test_zz_print_summary():
    print("\nE2E SUMMARY:", json.dumps(RESULTS, indent=1))
