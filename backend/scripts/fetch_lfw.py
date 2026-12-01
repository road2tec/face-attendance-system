"""Download LFW (public benchmark) and export people with >=N images as jpg folders for evaluation."""
import sys, pathlib
import numpy as np, cv2
from sklearn.datasets import fetch_lfw_people

out = pathlib.Path(sys.argv[1]); minf = int(sys.argv[2]) if len(sys.argv) > 2 else 12
d = fetch_lfw_people(data_home=str(out / "_cache"), min_faces_per_person=minf, color=True, resize=1.0,
                     slice_=(slice(0, 250), slice(0, 250)), funneled=False)
n = 0
for img, t in zip(d.images, d.target):
    name = d.target_names[t].replace(" ", "_")
    p = out / "lfw" / name; p.mkdir(parents=True, exist_ok=True)
    arr = img if img.dtype == np.uint8 else (img * (255 if img.max() <= 1.0 else 1)).astype(np.uint8)
    cv2.imwrite(str(p / f"{len(list(p.glob('*.jpg'))):03d}.jpg"), cv2.cvtColor(arr, cv2.COLOR_RGB2BGR)); n += 1
print("exported", n, "images,", len(d.target_names), "people")
