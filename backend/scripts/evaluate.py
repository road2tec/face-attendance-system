"""Open-set evaluation of the recognition pipeline on a folder dataset.

Layout:  <dataset>/<person>/*.jpg   (people with >= --min-images images)
  * A subset of people is "registered" (--registered-ratio). Their first N images -> ENROLMENT, next M -> VALIDATION
    (threshold calibration only), the rest -> TEST. All remaining people are "unregistered" impostors (never enrolled).
  * Enrolment, validation and test images are strictly disjoint.

Reports accuracy, precision, recall, F1, FAR, FRR, per-image processing time and FPS using the production code path
(MTCNN -> alignment -> FaceNet -> top-k cosine -> best/second-best margin rule). Results are saved to MongoDB (`evaluations`).

For your own class: put photos in  <dataset>/<student name>/  (different days, clothes, backgrounds) and run
    .venv\\Scripts\\python scripts\\evaluate.py --dataset path\\to\\photos --name "Class A photos" --registered-ratio 0.8
"""
import argparse
import json
import pathlib
import random
import sys
import time

import cv2
import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from app.config import DEFAULT_SETTINGS  # noqa: E402
from app.ml.engine import FaceEngine, assess_quality  # noqa: E402
from app.ml.store import decide  # noqa: E402


def embed_files(files, eng, cfg, skip_quality):
    out, rejected, times = {}, 0, []
    for f in files:
        bgr = cv2.imread(str(f))
        if bgr is None:
            continue
        t0 = time.time()
        faces = eng.detect(bgr)
        if not faces:
            rejected += 1
            continue
        face = faces[0]
        if not skip_quality:
            face.quality = assess_quality(face, bgr.shape, cfg)
            if not face.quality["ok"]:
                rejected += 1
                continue
        e = eng.embed([face.crop])[0]
        times.append(time.time() - t0)
        out[f] = e
    return out, rejected, times


def scores_for(e, enrol, top_k):
    sc = []
    for pid, M in enrol.items():
        s = np.sort(M @ e)[::-1]
        sc.append((pid, float(s[:min(top_k, len(s))].mean())))
    sc.sort(key=lambda x: -x[1])
    return sc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", required=True)
    ap.add_argument("--name", default="evaluation")
    ap.add_argument("--min-images", type=int, default=12)
    ap.add_argument("--registered-ratio", type=float, default=0.5)
    ap.add_argument("--enrol", type=int, default=4)
    ap.add_argument("--val", type=int, default=3)
    ap.add_argument("--far-target", type=float, default=0.001)
    ap.add_argument("--threshold", type=float, default=None, help="fixed threshold; default = calibrated on the validation set")
    ap.add_argument("--max-people", type=int, default=0)
    ap.add_argument("--skip-quality", action="store_true", help="evaluate recognition only (no quality gating)")
    ap.add_argument("--no-db", action="store_true")
    ap.add_argument("--seed", type=int, default=7)
    a = ap.parse_args()
    cfg = DEFAULT_SETTINGS["recognition"]
    rnd = random.Random(a.seed)
    people = sorted([p for p in pathlib.Path(a.dataset).iterdir() if p.is_dir() and len(list(p.glob("*.jpg"))) >= a.min_images])
    if a.max_people:
        people = people[:a.max_people]
    rnd.shuffle(people)
    nreg = max(2, int(len(people) * a.registered_ratio))
    reg, unreg = people[:nreg], people[nreg:]
    eng = FaceEngine.get()
    enrol, val_g, val_i, test_g, test_i = {}, [], [], [], []
    rejected, times = 0, []
    t_start = time.time()
    for p in reg:
        files = sorted(p.glob("*.jpg"))
        emb, r, t = embed_files(files, eng, cfg, a.skip_quality)
        rejected += r
        times += t
        fl = [f for f in files if f in emb]
        if len(fl) < a.enrol + 2:
            continue
        enrol[p.name] = np.stack([emb[f] for f in fl[:a.enrol]])
        val_g += [(p.name, emb[f]) for f in fl[a.enrol:a.enrol + a.val]]
        test_g += [(p.name, emb[f]) for f in fl[a.enrol + a.val:]]
    for p in unreg:
        files = sorted(p.glob("*.jpg"))
        emb, r, t = embed_files(files, eng, cfg, a.skip_quality)
        rejected += r
        times += t
        fl = [f for f in files if f in emb]
        third = len(fl) // 3
        val_i += [(p.name, emb[f]) for f in fl[:third]]
        test_i += [(p.name, emb[f]) for f in fl[third:]]
    print(f"registered={len(enrol)} unregistered={len(unreg)} val genuine/impostor={len(val_g)}/{len(val_i)} "
          f"test genuine/impostor={len(test_g)}/{len(test_i)} rejected(detect/quality)={rejected}")

    top_k = cfg["top_k"]
    val_best = [scores_for(e, enrol, top_k)[0][1] for _, e in val_i]
    if a.threshold is None:
        thr = 0.95
        for t in np.arange(0.30, 0.96, 0.01):
            if (np.mean(np.array(val_best) >= t) if val_best else 0) <= a.far_target:
                thr = float(round(t, 2))
                break
    else:
        thr = a.threshold
    margin = cfg["ambiguity_margin"]
    tp = fp_wrong = fn = tn = fa_imp = 0
    for true, e in test_g:
        d = decide(scores_for(e, enrol, top_k), thr, margin)
        if d["decision"] == "match" and d["student_id"] == true:
            tp += 1
        elif d["decision"] == "match":
            fp_wrong += 1
        else:
            fn += 1
    for _, e in test_i:
        d = decide(scores_for(e, enrol, top_k), thr, margin)
        if d["decision"] == "match":
            fa_imp += 1
        else:
            tn += 1
    G, I = len(test_g), len(test_i)
    fp = fp_wrong + fa_imp
    prec = tp / (tp + fp) if tp + fp else 0.0
    rec = tp / G if G else 0.0
    res = {"kind": "evaluation", "name": a.name, "dataset": str(a.dataset), "registered_people": len(enrol), "unregistered_people": len(unreg),
           "enrol_images_per_person": a.enrol, "val_images": [len(val_g), len(val_i)], "test_genuine": G, "test_impostor": I,
           "threshold": thr, "threshold_source": "fixed" if a.threshold is not None else f"calibrated on validation set (FAR<={a.far_target})",
           "margin": margin, "correct_accepts": tp, "wrong_identity_accepts": fp_wrong, "impostor_accepts": fa_imp, "false_rejects": fn, "true_rejects": tn,
           "accuracy": round((tp + tn) / (G + I), 4), "precision": round(prec, 4), "recall": round(rec, 4),
           "f1": round(2 * prec * rec / (prec + rec), 4) if prec + rec else 0.0,
           "far": round(fp / (G + I), 5), "far_impostor_only": round(fa_imp / I, 5) if I else None,
           "frr": round(fn / G, 4) if G else None, "rejected_images": rejected, "skip_quality": a.skip_quality,
           "avg_ms_per_image": round(1000 * float(np.mean(times)), 1) if times else None,
           "fps": round(1 / float(np.mean(times)), 2) if times else None,
           "device": str(eng.device), "elapsed_s": round(time.time() - t_start),
           "note": "Public-benchmark images (not live webcam sessions)."}
    print(json.dumps(res, indent=2))
    if not a.no_db:
        from app.db import db, now
        res["at"] = now()
        db.evaluations.insert_one(res)
        print("saved to MongoDB evaluations")


if __name__ == "__main__":
    main()
