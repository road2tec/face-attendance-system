"""Live recognition pipeline: detect -> align -> quality -> embed -> match -> multi-frame confirm -> liveness -> verify.

One `Pipeline` instance exists per live camera session (verification page or attendance session). Each detected
face is followed by a `Track`; identity and liveness are decided per track, so several students in the same frame
are processed independently.
"""
from __future__ import annotations

import collections
import time
import uuid
from typing import Callable

import numpy as np

from ..db import audit, db, oid
from .engine import FaceEngine, assess_quality
from .liveness import LivenessState, face_mesh_points
from .store import decide, store

RUNTIME = {"frames": 0, "faces": 0, "t_detect": 0.0, "t_embed": 0.0, "t_total": 0.0, "since": time.time(), "last_frame": 0.0}

_student_cache: dict[str, tuple[float, dict]] = {}


def student_brief(sid: str) -> dict | None:
    hit = _student_cache.get(sid)
    if hit and time.time() - hit[0] < 30:
        return hit[1]
    d = db.students.find_one({"_id": oid(sid)}, {"name": 1, "roll_no": 1, "prn": 1, "class_id": 1, "department_id": 1, "photo": 1, "status": 1})
    if not d:
        return None
    b = {"id": sid, "name": d["name"], "roll_no": d["roll_no"], "prn": d["prn"], "class_id": str(d["class_id"]),
         "department_id": str(d["department_id"]), "status": d.get("status", "active")}
    _student_cache[sid] = (time.time(), b)
    return b


def invalidate_student_cache():
    _student_cache.clear()


def _iou(a, b):
    ix1, iy1, ix2, iy2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / ua if ua > 0 else 0.0


class Track:
    def __init__(self, tid: int, box, liveness_cfg: dict):
        self.id = tid
        self.box = box
        self.last_seen = time.time()
        self.votes: collections.deque = collections.deque(maxlen=12)
        self.live = LivenessState(liveness_cfg)
        self.reset_identity()
        self.blocked_until = 0.0
        self.frames_since_embed = 0

    def reset_identity(self):
        self.stage = "scanning"       # scanning | liveness | confirming | verified
        self.sid: str | None = None
        self.final: dict | None = None
        self.votes.clear()
        self.live = LivenessState(self.live.cfg)
        self.score = 0.0
        self.second = 0.0


class Pipeline:
    def __init__(self, mode: str, settings: dict, session: dict | None = None, target_student: str | None = None,
                 on_verified: Callable[[str, dict], dict] | None = None, user=None, anonymize: bool = False):
        self.anonymize = anonymize
        self.pid = uuid.uuid4().hex
        self.mode = mode
        self.rec = settings["recognition"]
        self.lv = settings["liveness"]
        self.session = session
        self.target = target_student
        self.on_verified = on_verified
        self.user = user
        self.tracks: dict[int, Track] = {}
        self._next = 1
        self.last_active = time.time()
        self.events: list[dict] = []

    # --- tracking -------------------------------------------------------------------------------
    def _assign(self, boxes):
        now = time.time()
        for tid in [t for t, tr in self.tracks.items() if now - tr.last_seen > 1.6]:
            del self.tracks[tid]
        assigned, used = {}, set()
        pairs = sorted(((_iou(tr.box, b), tid, i) for tid, tr in self.tracks.items() for i, b in enumerate(boxes)), reverse=True)
        for iou, tid, i in pairs:
            if iou < 0.25 or tid in assigned.values() or i in used:
                continue
            assigned[i] = tid
            used.add(i)
        out = []
        for i, b in enumerate(boxes):
            if i in assigned:
                tr = self.tracks[assigned[i]]
                tr.box = b
            else:
                tr = Track(self._next, b, self.lv)
                self.tracks[tr.id] = tr
                self._next += 1
            tr.last_seen = now
            out.append(tr)
        return out

    # --- main entry -----------------------------------------------------------------------------
    def process(self, bgr: np.ndarray) -> dict:
        t0 = time.time()
        self.last_active = t0
        eng = FaceEngine.get()
        h, w = bgr.shape[:2]
        faces = eng.detect(bgr)
        t1 = time.time()
        results: list[dict] = []
        if not faces:
            self._after(t0, t1, t1, 0)
            return {"faces": [], "frame": {"w": w, "h": h}, "message": "No face detected. Please look at the camera.",
                    "timing_ms": {"detect": round((t1 - t0) * 1000), "embed": 0}}
        tracks = self._assign([f.box.tolist() for f in faces])
        need_embed = []
        for f, tr in zip(faces, tracks):
            f.quality = assess_quality(f, bgr.shape, self.rec)
            tr._face = f
            tr.frames_since_embed += 1
            live_active = tr.stage == "liveness"
            reverify = tr.stage == "verified" and tr.frames_since_embed >= 10
            if f.quality["ok"] and not live_active and (tr.stage != "verified" or reverify) and time.time() >= tr.blocked_until:
                need_embed.append((f, tr))
        embs = eng.embed([f.crop for f, _ in need_embed]) if need_embed else np.zeros((0, 512))
        t2 = time.time()
        votes = {}
        for (f, tr), e in zip(need_embed, embs):
            tr.frames_since_embed = 0
            sc = store.scores(e, int(self.rec["top_k"]))
            d = decide(sc, float(self.rec["similarity_threshold"]), float(self.rec["ambiguity_margin"]))
            if self.target:
                d["target_score"] = next((s for sid, s in sc if sid == self.target), 0.0)
            votes[tr.id] = d
        for f, tr in zip(faces, tracks):
            results.append(self._step(tr, f, votes.get(tr.id), bgr, w, h))
        self._after(t0, t1, t2, len(faces))
        msg = next((r["message"] for r in results if r["message"]), "")
        return {"faces": results, "frame": {"w": w, "h": h}, "message": msg,
                "timing_ms": {"detect": round((t1 - t0) * 1000), "embed": round((t2 - t1) * 1000)}}

    def _after(self, t0, t1, t2, nfaces):
        t3 = time.time()
        RUNTIME["frames"] += 1
        RUNTIME["faces"] += nfaces
        RUNTIME["t_detect"] += t1 - t0
        RUNTIME["t_embed"] += t2 - t1
        RUNTIME["t_total"] += t3 - t0
        RUNTIME["last_frame"] = t3

    # --- per-track state machine --------------------------------------------------------------------
    def _step(self, tr: Track, f, vote: dict | None, bgr, w, h) -> dict:
        n = int(self.rec["confirm_frames"])
        q = f.quality
        status, message = "scanning", ""
        if time.time() < tr.blocked_until:
            status, message = "liveness_failed", tr.live.fail_reason or "Liveness could not be established."
        elif tr.stage == "liveness":
            pts = face_mesh_points(bgr, f.box)
            st = tr.live.update(pts)
            if st["state"] == "passed":
                tr.stage, tr.votes = "confirming", collections.deque(maxlen=12)
            elif st["state"] == "failed":
                reason = tr.live.fail_reason
                self._liveness_failed(tr, reason)
                status, message = "liveness_failed", reason
            else:
                status, message = "liveness", st["instruction"]
        elif tr.stage == "verified":
            status = tr.final.get("status", "verified") if tr.final else "verified"
            message = tr.final.get("message", "") if tr.final else ""
            if vote and (vote["decision"] != "match" or vote["student_id"] != tr.sid):
                tr.votes.append(vote["decision"] + str(vote.get("student_id")))
                if sum(1 for v in tr.votes if v != "match" + str(tr.sid)) >= 3:   # person changed under the same track
                    tr.reset_identity()
            elif vote:
                tr.votes.clear()
        if tr.stage in ("scanning", "confirming") and time.time() >= tr.blocked_until:
            if not q["ok"]:
                message = q["message"]
            elif vote is not None:
                tr.score, tr.second = vote["score"], vote["second"]
                tr.votes.append((vote["decision"], vote["student_id"]))
                last = list(tr.votes)[-n:]
                if len(last) == n and all(v[0] == "match" and v[1] == last[0][1] for v in last):
                    sid = last[0][1]
                    if tr.stage == "confirming" and sid != tr.sid:
                        self._liveness_failed(tr, "Identity changed during the liveness check.")
                        status, message = "liveness_failed", tr.live.fail_reason
                    elif self.target and sid != self.target:
                        status, message = "mismatch", "Face does not match the selected student."
                        tr.sid = sid
                    else:
                        tr.sid = sid
                        if self.lv.get("required", True) and tr.stage == "scanning":
                            tr.stage = "liveness"
                            tr.live.start()
                            tr.votes.clear()
                            status, message = "liveness", tr.live.public()["instruction"]
                        else:
                            self._verify(tr, f)
                            status = tr.final["status"]
                            message = tr.final["message"]
                elif len(last) == n and all(v[0] == "unknown" for v in last):
                    status, message = "unknown", "Unregistered person. Unable to verify identity."
                elif len(last) >= 2 and last[-1][0] == "ambiguous":
                    status, message = "uncertain", "Unable to verify identity. Please look directly at the camera and try again."
                else:
                    status = "scanning" if tr.stage == "scanning" else "confirming"
                    message = "Verifying identity..." if len(last) < n else "Unable to verify identity. Please try again."
        if tr.stage == "confirming" and status == "scanning":
            status, message = "confirming", "Liveness passed. Look at the camera to complete verification."
        if tr.stage == "verified" and tr.final:
            status, message = tr.final["status"], tr.final["message"]
        brief = student_brief(tr.sid) if tr.sid and status in ("liveness", "confirming", "verified", "marked", "already_marked", "not_in_class", "mismatch", "liveness_failed") else None
        if status == "unknown" or (self.anonymize and tr.sid != self.target):
            brief = None          # a student's own camera never reveals other people's names
        x1, y1, x2, y2 = f.box
        return {"track_id": tr.id, "box": [float(x1 / w), float(y1 / h), float(x2 / w), float(y2 / h)], "status": status,
                "label": brief["name"] if brief else ("Unknown Person" if status == "unknown" else ("Not you" if self.anonymize and status == "mismatch" else "")),
                "student": brief, "similarity": round(float(tr.score), 4) if tr.score else None,
                "second_similarity": round(float(tr.second), 4) if tr.second else None,
                "liveness": tr.live.public(), "message": message,
                "quality": {k: (round(v, 3) if isinstance(v, float) else v) for k, v in q.items() if k in ("ok", "reason", "blur", "brightness", "size", "yaw")},
                "verified_at": tr.final.get("at") if tr.final else None}

    def _liveness_failed(self, tr: Track, reason: str):
        sid = tr.sid
        tr.blocked_until = time.time() + 6
        tr.live.fail(reason)
        tr.stage = "scanning"
        tr.sid = None
        tr.votes.clear()
        if self.mode == "attendance" and sid:
            audit(self.user, "liveness_failed", sid, {"session_id": str(self.session["_id"]) if self.session else None, "reason": reason})

    def _verify(self, tr: Track, f):
        from ..db import now
        tr.stage = "verified"
        info = {"at": now().isoformat(), "status": "verified", "message": "Identity verified."}
        if self.on_verified:
            res = self.on_verified(tr.sid, {"similarity": float(tr.score), "second": float(tr.second), "liveness": tr.live.state if self.lv.get("required", True) else "disabled"})
            r = res.get("result")
            info["status"] = {"marked": "marked", "already": "already_marked", "not_in_class": "not_in_class"}.get(r, "verified")
            info["message"] = res.get("message", info["message"])
            info["at"] = res.get("at", info["at"])
        tr.final = info
        tr.votes.clear()
        self.events.append({"student_id": tr.sid, **info})
