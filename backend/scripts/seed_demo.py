"""Fill a SEPARATE demo database (MONGO_DB=face_attendance_demo) with sample academic data through the public API.
Used for screenshots / UI review only. Names are generic placeholders; no biometric data is created.

    set MONGO_DB=face_attendance_demo  &  start a server on port 8001, then:
    python scripts/seed_demo.py http://localhost:8001
"""
import datetime as dt
import pathlib
import random
import sys

import requests

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from app import config  # noqa: E402

base = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8001"
s = requests.Session()
tok = s.post(f"{base}/api/auth/login", json={"email": config.ADMIN_EMAIL, "password": config.ADMIN_PASSWORD}).json()["token"]
s.headers["Authorization"] = f"Bearer {tok}"
P = lambda path, **b: s.post(f"{base}/api{path}", json=b)  # noqa: E731

dept = P("/departments", name="Artificial Intelligence & Data Science", code="AIDS").json()["id"]
P("/departments", name="Computer Engineering", code="COMP")
cls = P("/classes", department_id=dept, year="Third Year", name="TE-AIDS", division="A").json()["id"]
cls2 = P("/classes", department_id=dept, year="Third Year", name="TE-AIDS", division="B").json()["id"]
subs = [P("/subjects", name=n, code=c, class_id=cls).json()["id"] for n, c in (("Machine Learning", "ML301"), ("Computer Vision", "CV302"), ("Data Engineering", "DE303"))]
names = ["Aarav Sharma", "Diya Patel", "Kabir Singh", "Meera Iyer", "Rohan Gupta", "Ananya Nair", "Vihaan Rao", "Isha Kulkarni", "Arjun Mehta", "Saanvi Joshi", "Yash Verma", "Tara Menon"]
ids = []
for i, n in enumerate(names):
    r = P("/students", name=n, roll_no=f"{i+1:02d}", prn=f"PRN24{1000+i}", class_id=cls, email=f"student{i+1}@example.edu", consent=(i % 4 != 3))
    ids.append(r.json()["id"])
    if i % 3 == 0:
        P(f"/students/{ids[-1]}/login")
random.seed(3)
today = dt.date.today()
from app.db import db, now  # noqa: E402
from bson import ObjectId  # noqa: E402
for d in range(10, -1, -1):
    day = today - dt.timedelta(days=d)
    if day.weekday() > 4:
        continue
    for sidx in (d % 3, (d + 1) % 3):
        sess = db.attendance_sessions.insert_one({"class_id": ObjectId(cls), "subject_id": ObjectId(subs[sidx]), "department_id": ObjectId(dept), "title": f"Lecture {d}",
                                                  "date": day.isoformat(), "status": "closed", "started_at": now(), "ended_at": now(), "teacher": "Demo Teacher"}).inserted_id
        for sid in ids:
            if random.random() < 0.82:
                db.attendance_records.insert_one({"student_id": ObjectId(sid), "session_id": sess, "class_id": ObjectId(cls), "subject_id": ObjectId(subs[sidx]), "date": day.isoformat(),
                                                  "status": "present", "method": random.choice(["face", "face", "manual"]), "timestamp": now(), "marked_by": "demo",
                                                  "similarity": round(random.uniform(.74, .93), 4)})
print("demo data ready:", db.students.count_documents({}), "students,", db.attendance_records.count_documents({}), "records")
