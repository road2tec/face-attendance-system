"""Download / cache the pretrained model weights once (MTCNN ships with the package; VGGFace2 weights are fetched on first use)."""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from app.ml.engine import FaceEngine  # noqa: E402

if __name__ == "__main__":
    e = FaceEngine.get()
    print("MTCNN + InceptionResnetV1 (VGGFace2) loaded on", e.device)
