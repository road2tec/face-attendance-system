"""Calibrate the similarity threshold from genuine / impostor validation samples.

Layout:  <folder>/<student name>/*.jpg   - photos of each person on DIFFERENT days / outfits / backgrounds (>= 6 each, >= 5 people).
Genuine scores  = cosine similarity between different photos of the same person.
Impostor scores = cosine similarity between photos of different people.

    .venv\\Scripts\\python scripts\\calibrate.py --folder path\\to\\validation --far-target 0.001
    .venv\\Scripts\\python scripts\\calibrate.py --folder path\\to\\validation --far-target 0.001 --apply   (writes the threshold to MongoDB)

The recommended threshold is the LOWEST value whose impostor false-acceptance rate is <= the target. Never lower it just to make
faces "recognise": false acceptance (marking the wrong student) is the costlier error.
"""
import argparse
import pathlib
import sys

import cv2
import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from app.config import DEFAULT_SETTINGS  # noqa: E402
from app.ml.engine import FaceEngine, assess_quality  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--folder", required=True)
    ap.add_argument("--far-target", type=float, default=0.001)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--skip-quality", action="store_true")
    a = ap.parse_args()
    eng, cfg = FaceEngine.get(), DEFAULT_SETTINGS["recognition"]
    embs, labels, skipped = [], [], 0
    for person in sorted(p for p in pathlib.Path(a.folder).iterdir() if p.is_dir()):
        for f in sorted(list(person.glob("*.jpg")) + list(person.glob("*.png"))):
            img = cv2.imread(str(f))
            faces = eng.detect(img) if img is not None else []
            if len(faces) != 1:
                skipped += 1
                continue
            if not a.skip_quality:
                faces[0].quality = assess_quality(faces[0], img.shape, cfg)
                if not faces[0].quality["ok"]:
                    skipped += 1
                    continue
            embs.append(eng.embed([faces[0].crop])[0])
            labels.append(person.name)
    E, L = np.stack(embs), np.array(labels)
    S = E @ E.T
    iu = np.triu_indices(len(E), 1)
    same = (L[:, None] == L[None, :])[iu]
    g, i = S[iu][same], S[iu][~same]
    if len(g) < 20 or len(i) < 200:
        sys.exit(f"Not enough samples ({len(g)} genuine / {len(i)} impostor pairs, {skipped} images skipped). Need more photos per person and more people.")
    print(f"{len(E)} images used, {skipped} skipped | genuine pairs {len(g)} (mean {g.mean():.3f}) | impostor pairs {len(i)} (mean {i.mean():.3f}, max {i.max():.3f})")
    print(f"{'thr':>5} {'FAR':>9} {'FRR':>9}")
    rec = None
    for t in np.arange(0.30, 0.96, 0.02):
        far, frr = float((i >= t).mean()), float((g < t).mean())
        print(f"{t:5.2f} {far*100:8.3f}% {frr*100:8.2f}%")
        if rec is None and far <= a.far_target:
            rec = round(float(t), 2)
    rec = rec or 0.95
    print(f"\nRecommended threshold for FAR <= {a.far_target*100:.2f}%: {rec}  (current default 0.70)")
    if a.apply:
        from app.db import db
        db.settings.update_one({"_id": "system"}, {"$set": {"recognition.similarity_threshold": rec}}, upsert=True)
        print("Applied to MongoDB settings.")


if __name__ == "__main__":
    main()
