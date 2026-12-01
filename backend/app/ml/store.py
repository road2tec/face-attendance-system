"""In-memory cache of registered embeddings (MongoDB is the source of truth) with vectorised cosine matching."""
from __future__ import annotations

import threading

import numpy as np

from ..db import db
from ..security import decrypt_embedding


class EmbeddingStore:
    def __init__(self):
        self.lock = threading.RLock()
        self.mat = np.zeros((0, 512), dtype=np.float32)
        self.owners: list[str] = []
        self.counts: dict[str, int] = {}
        self.loaded = False

    def reload(self):
        vecs, owners = [], []
        for d in db.face_embeddings.find({"active": {"$ne": False}}):
            try:
                vecs.append(decrypt_embedding(d["vector"]))
                owners.append(str(d["student_id"]))
            except Exception:
                continue  # corrupt / wrong key: skip, never crash recognition
        with self.lock:
            self.mat = np.stack(vecs).astype(np.float32) if vecs else np.zeros((0, 512), dtype=np.float32)
            self.owners = owners
            self.counts = {}
            for o in owners:
                self.counts[o] = self.counts.get(o, 0) + 1
            self.loaded = True

    def ensure(self):
        if not self.loaded:
            self.reload()

    def scores(self, emb: np.ndarray, top_k: int = 3, only: str | None = None) -> list[tuple[str, float]]:
        """Per-student score = mean of top-k cosine similarities. Sorted best first."""
        self.ensure()
        with self.lock:
            if not len(self.owners):
                return []
            sims = self.mat @ emb          # L2-normalised vectors -> dot product == cosine similarity
            owners = np.asarray(self.owners)
        out = []
        for sid in (set(self.owners) if only is None else ({only} & set(self.owners))):
            s = np.sort(sims[owners == sid])[::-1]
            out.append((sid, float(s[: max(1, min(top_k, len(s)))].mean())))
        out.sort(key=lambda x: -x[1])
        return out

    def student_count(self) -> int:
        self.ensure()
        return len(self.counts)


store = EmbeddingStore()


def decide(scores_all: list[tuple[str, float]], thr: float, margin: float) -> dict:
    """Open-set decision: accept only if best >= thr AND best beats the second-best identity by `margin`."""
    if not scores_all:
        return {"decision": "unknown", "student_id": None, "score": 0.0, "second": 0.0}
    best_id, best = scores_all[0]
    second = scores_all[1][1] if len(scores_all) > 1 else 0.0
    if best < thr:
        return {"decision": "unknown", "student_id": None, "score": best, "second": second, "nearest": best_id}
    if len(scores_all) > 1 and best - second < margin:
        return {"decision": "ambiguous", "student_id": None, "score": best, "second": second, "nearest": best_id}
    return {"decision": "match", "student_id": best_id, "score": best, "second": second}
