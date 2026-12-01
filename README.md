# Automated Face Recognition Attendance System (Webcam)

React + FastAPI + MongoDB + OpenCV + MTCNN + FaceNet (InceptionResnetV1 / VGGFace2, 512-d embeddings, cosine similarity).
Runs on localhost on a normal Windows laptop (CPU is enough). No face data leaves the machine.

> Note: the project report PDF was not available to the developer, so the stack and requirements follow the project brief.

## Three panels
**Admin** (users, structure, settings), **Teacher** (register student faces, run attendance, reports) and **Student** (own dashboard, self-marking with a session code + face + liveness).
Five switchable colour themes (one dark). Details: `docs/THEMES_AND_PANELS.md`.

## Setup on a new Windows 10/11 computer (step by step)

**1. Install once** (skip what you already have):
| Software | Version | Notes |
|---|---|---|
| Python | 3.10.x | python.org - tick **Add python.exe to PATH** |
| Node.js | 18 or newer | nodejs.org (LTS) |
| MongoDB Community Server | 7.x | mongodb.com - choose **Install as a Windows Service** (runs on `localhost:27017`) |
| Git | any | git-scm.com |
| Chrome or Edge + a webcam | - | camera works on `localhost` without HTTPS |

**2. Get the code and set it up** (open *Command Prompt* or *PowerShell*):
```
git clone https://github.com/<your-account>/face-attendance-system.git
cd face-attendance-system
setup.bat
```
`setup.bat` (about 10 minutes, needs internet once) creates the Python environment, installs packages, creates `.env` with fresh random secrets,
builds the web UI, creates the database and downloads the face model weights (~110 MB).

**3. Start it**
```
start.bat
```
Open **http://localhost:8000** (the browser opens automatically after ~15 s; the first start loads the AI models).

**4. First login (administrator)**

| | |
|---|---|
| Email | `admin@college.edu` |
| Password | `Admin@12345` |

Change it immediately: *My Profile -> Change password*. (Both values live in `.env` as `ADMIN_EMAIL` / `ADMIN_PASSWORD`; they are only used when the database has no administrator yet.)

**5. Create the other accounts and start working** (all inside the app)
1. *Administration -> User Management -> Add user* -> role **Teacher** (give them an email + password).
2. *Departments & Classes* -> add a department, then a class/division. *Subjects* -> add subjects for the class.
3. Sign in as the teacher -> *Student Registration* -> fill details, tick consent -> **Start face registration** (follow the on-screen poses).
   A **student login** is created automatically: the temporary password is shown once (reset later from the student profile).
4. Teacher -> *Live Attendance* -> choose class + subject -> **Start attendance**. Optionally turn on **Student self-marking** and read out the 6-digit code.
5. Student signs in (their registered email + temporary password) -> *Mark Attendance* -> enter the code -> look at the camera and follow the challenge.

| Role | Sign-in | Can do |
|---|---|---|
| Admin | created by setup (above) | everything |
| Teacher | created by admin | register faces, attendance, reports |
| Student | created automatically at registration | own attendance + self-marking |

**Useful commands**
| Command | Purpose |
|---|---|
| `start.bat` | run the app (http://localhost:8000) |
| `start-dev.bat` | development mode with hot reload (UI on :5173) |
| `run-tests.bat` | backend tests (downloads the public LFW photo set once, ~200 MB) |
| `cd frontend && npm test` | UI unit tests |
| `backend\.venv\Scripts\python backend\scripts\init_db.py` | re-create indexes / check the database |
| `net start MongoDB` (admin prompt) | start MongoDB if it is not running |

**Updating later:** `git pull`, then `setup.bat` again (keeps your `.env` and data), then `start.bat`.
Back up `.env`: `BIOMETRIC_KEY` encrypts all stored face profiles; without it registered faces cannot be read.

## How recognition works
Webcam frame (browser) → OpenCV decode (BGR→RGB) → **MTCNN** detection + 5 landmarks → similarity-transform **alignment** to 160×160 →
quality gate (size, blur, brightness, over-exposure, rotation, partial/covered face) → `(x-127.5)/128` standardisation →
**InceptionResnetV1** → L2-normalised 512-d embedding → cosine similarity against every registered student (score = mean of top-3 sample similarities)
→ open-set decision: accept only if best ≥ threshold **and** best beats the second-best student by the margin → same identity on 3 consecutive frames
→ randomised **liveness** challenge → attendance row in MongoDB (unique index `student_id + session_id`).
Only the aligned face is used; clothing, background and body never influence identity, so changing outfit needs no re-registration.
Registration and recognition share the identical code path. Models load once at server start. Face profiles are stored encrypted (Fernet) in MongoDB,
never returned by the API, and survive restarts. Registration/recognition never train or modify the model.

## Testing — what was actually run
`run-tests.bat` (or `cd backend && .venv\Scripts\python -m pytest tests -v -s`): **18 tests passed** (6 unit, 12 end-to-end, incl. the student panel). Frontend: `cd frontend && npm test` (8 theme tests).
The end-to-end tests drive the real MTCNN + FaceNet pipeline with **real photos from the public LFW dataset** (different clothes, backgrounds, lighting,
expressions) against an isolated test database. Verified: authentication required; enrolment; biometric data encrypted and absent from API responses;
duplicate-face registration blocked (override needs an administrator and a reason); all 4 registered people recognised from photos *not* used for
enrolment with **zero wrong-identity labels**; an unregistered person shown as Unknown and never marked; no duplicate attendance (unique index);
a static photo replayed for 14 s never passed liveness and was routed to manual review; recognition after dropping the in-memory cache (restart
simulation); PDF/XLSX/CSV exports equal database records; dashboard values equal database counts.

Open-set benchmark (`scripts/evaluate.py`, LFW, 40 registered + 40 unregistered people, only **4 enrolment photos** each, threshold calibrated on separate validation images,
1505 genuine / 710 impostor test attempts, CPU):
accuracy 89.8 %, precision 99.46 %, recall 85.05 %, F1 91.69 %, FAR 0.32 % (1 impostor + 6 wrong-identity of 2215 attempts), FRR 14.55 %, ~330 ms/image (≈3 FPS in that offline run).
LFW is unconstrained and much harder than a cooperative webcam with 18 guided samples, but these numbers show **100 % accuracy cannot be promised**.
The system is tuned to reject rather than guess. Results also appear on the *Recognition Performance* page.

**Not yet tested (need you and the webcam — marked pending in the app):** same student in different clothes/uniform/background on the real camera, spectacles on/off,
low light, distances, similar-looking classmates, **printed-photo and phone-screen spoofing**, **blink/head-turn liveness with a real person**, recognition on another day.
Procedure for each: register 3+ students with the guided capture, then on *Face Verification* / *Live Attendance* repeat the scenario ≥ 20 times, note failures,
and record Pass/Fail with notes on the Performance page. Liveness thresholds (`turn_yaw_threshold`, `depth_residual_min`, blink ratio) were set from geometry and
unit-tested with synthetic landmarks only — if real people fail the head-turn check, lower `depth_residual_min` slightly in System Settings.

## Calibrating the threshold
0.70 is only the starting value. Collect ≥ 5 people × ≥ 6 photos on different days/outfits and run  
`backend\.venv\Scripts\python backend\scripts\calibrate.py --folder <photos> --far-target 0.001` (add `--apply` to store it).
For a full held-out evaluation use `scripts\evaluate.py --dataset <photos> --registered-ratio 0.8`. Do not lower the threshold just to get more matches.

## Liveness and its limits
Random pair of challenges (blink, turn left, turn right; at least one turn), identity must be re-confirmed afterwards, and head turns must show 3-D parallax
(planar photos/screens fail). No pretrained anti-spoof network is bundled (none is reliably available offline). Limits: a good pre-recorded or live-replayed video that
performs the requested action, a 3-D mask or a deepfake can defeat webcam-only liveness. Failed liveness never marks absent — it goes to the manual-review list.
Blink detection depends on frame rate (~5–8 FPS on CPU), so ask students to close their eyes briefly.

## Privacy and security
bcrypt passwords, JWT sessions (8 h), roles (admin/teacher), account lock after 5 bad sign-ins, audit log of every sensitive action, consent required before
capture, withdrawing consent erases the face profile, manual attendance for non-consenting students, no external AI services. The app is meant for localhost; put it behind HTTPS
before exposing it to a network (browsers only allow camera on localhost/HTTPS).

## Troubleshooting
- **Camera permission / "in use"**: allow the camera in the address bar; close Zoom/Teams/other tabs; press refresh in the camera picker.
- **MongoDB connection error**: `net start MongoDB` (administrator prompt).
- **"JWT_SECRET not configured"**: run `setup.bat`.
- **Faces rejected as dark/blurred**: improve front lighting; adjust limits in System Settings.
- **Registered faces not recognised after restoring a backup**: `.env` `BIOMETRIC_KEY` must be the original one.
- **First start slow**: models load once (~20 s). Port 8000 busy: stop the other process.
- **Package conflicts**: always use `backend\.venv` (isolated; MediaPipe breaks with a global TensorFlow 2.10/protobuf 3).

## Layout
`backend/app` (FastAPI: routers, `ml/` engine, pipeline, liveness, store) · `backend/scripts` (init_db, calibrate, evaluate, fetch_lfw) · `backend/tests` · `frontend/src` (React pages) · `*.bat` launchers.
