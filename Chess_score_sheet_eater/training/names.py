"""Prepares the name reader for the app: data/trocr/ -> public/names/.

The players' names are read by TrOCR, a general model for handwriting that was not made here.
Only its vocabulary is rewritten, because the original file holds much that the app has no use for.
"""

import json
import shutil
from pathlib import Path

ROOT = Path(__file__).parent.parent
SOURCE = ROOT / "training" / "data" / "trocr"
TARGET = ROOT / "public" / "names"


def main() -> None:
    TARGET.mkdir(parents=True, exist_ok=True)
    for name in ("encoder.onnx", "decoder.onnx"):
        shutil.copyfile(SOURCE / name, TARGET / name)
    vocab = json.loads((SOURCE / "tokenizer.json").read_text(encoding="utf8"))["model"]["vocab"]
    compact = {"pieces": [piece for piece, _ in vocab], "scores": [round(score, 2) for _, score in vocab]}
    text = json.dumps(compact, ensure_ascii=False, separators=(",", ":"))
    (TARGET / "vocabulary.json").write_text(text, encoding="utf8")


if __name__ == "__main__":
    main()
