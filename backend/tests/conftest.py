import os
import pathlib
import sys

# Isolated database for tests - the production database is never touched.
os.environ["MONGO_DB"] = "face_attendance_test"
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import pytest  # noqa: E402

LFW = pathlib.Path(__file__).resolve().parents[1] / "data" / "lfw"


@pytest.fixture(scope="session")
def client():
    from fastapi.testclient import TestClient
    from app.db import _client
    _client.drop_database("face_attendance_test")
    from app.main import app
    with TestClient(app) as c:
        yield c
    _client.drop_database("face_attendance_test")
