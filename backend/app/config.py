"""Application configuration (environment + default recognition settings)."""
import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")

MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017")
MONGO_DB = os.getenv("MONGO_DB", "face_attendance")
JWT_SECRET = os.getenv("JWT_SECRET", "")
BIOMETRIC_KEY = os.getenv("BIOMETRIC_KEY", "")
ACCESS_TOKEN_MINUTES = int(os.getenv("ACCESS_TOKEN_MINUTES", "480"))
ADMIN_NAME = os.getenv("ADMIN_NAME", "Administrator")
ADMIN_EMAIL = os.getenv("ADMIN_EMAIL", "admin@college.edu")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "")
CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://localhost:8000").split(",") if o.strip()]
FRONTEND_DIST = ROOT / "frontend" / "dist"

if not JWT_SECRET or JWT_SECRET == "change-me" or not BIOMETRIC_KEY or BIOMETRIC_KEY == "change-me":
    raise RuntimeError("JWT_SECRET / BIOMETRIC_KEY are not configured. Run setup.bat (or copy .env.example to .env and set real secrets).")

# Stored in the `settings` collection (editable from System Settings). These are the *initial* values.
DEFAULT_SETTINGS = {
    "_id": "system",
    "institution": {
        "name": "Your Institute of Technology",
        "address": "City, State",
        "email": "",
        "logo_text": "YIT",
    },
    "recognition": {
        "similarity_threshold": 0.70,      # initial value from the report; calibrate with scripts/calibrate.py
        "ambiguity_margin": 0.08,          # best identity must beat the 2nd-best identity by this much
        "duplicate_threshold": 0.70,       # registration: similarity to an existing student that triggers review
        "confirm_frames": 3,               # consecutive agreeing frames needed
        "top_k": 3,                        # per-student score = mean of top-k embedding similarities
        "min_face_px": 80,                 # min face box size (after downscale to <=640px wide)
        "min_blur_var": 25.0,              # Laplacian variance of aligned face
        "min_brightness": 55,
        "max_brightness": 215,
        "max_overexposed_ratio": 0.18,
        "min_detection_prob": 0.95,
        "max_yaw": 0.55,                   # extreme head rotation limit (landmark ratio)
        "samples_required": 18,
    },
    "liveness": {
        "required": True,
        "challenge_timeout_s": 12,
        "challenges_required": 2,
        "turn_yaw_threshold": 0.13,        # face-mesh yaw ratio for a head turn
        "depth_residual_min": 0.020,       # 3D parallax check for head turns (flat photos fail)
        "blink_ratio": 0.72,               # EAR below baseline*ratio = eye closed
    },
    "attendance": {"low_attendance_percent": 75},
    "camera": {"width": 640, "height": 480, "frame_interval_ms": 120, "jpeg_quality": 0.8},
}
