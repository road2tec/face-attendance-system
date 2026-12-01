"""FastAPI application entry point."""
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import config
from .db import db, init_db

log = logging.getLogger("attendance")


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    from .ml.engine import FaceEngine
    from .ml.store import store
    store.reload()                       # embeddings persisted in MongoDB are available after any restart
    FaceEngine.get()                     # load MTCNN + FaceNet once at start-up (never per request)
    log.info("Ready: %d embeddings for %d students", len(store.owners), store.student_count())
    yield


app = FastAPI(title="Face Recognition Attendance System", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=config.CORS_ORIGINS, allow_credentials=True, allow_methods=["*"], allow_headers=["*"],
                   expose_headers=["Content-Disposition"])

from .routers import attendance, auth, dashboard, enroll, org, recognition, reports, student, students  # noqa: E402

for r in (auth.router, org.router, students.router, enroll.router, recognition.router, attendance.router, reports.router, dashboard.router, student.router):
    app.include_router(r)


@app.get("/api/health")
def health():
    db.command("ping")
    return {"status": "ok"}


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    log.exception("Unhandled error on %s", request.url.path)
    return JSONResponse({"detail": "Internal server error. Please try again or check the server log."}, status_code=500)


if config.FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=config.FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        f = config.FRONTEND_DIST / path
        if path and f.is_file() and config.FRONTEND_DIST in f.resolve().parents:
            return FileResponse(f)
        return FileResponse(config.FRONTEND_DIST / "index.html")
