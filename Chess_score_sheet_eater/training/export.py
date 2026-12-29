"""Turns the trained model into the file the app loads: runs/reader.pt -> public/reader/reader.onnx.

Also writes tests/fixtures/ink.json: one picture and the model's answer, with which the
app's tests check that TypeScript and Python agree.
"""

import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime
import torch
from torch.nn import functional as F

from model import ALPHABET, HEIGHT, WIDTH, Reader

ROOT = Path(__file__).parent.parent


def main() -> None:
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "training" / "runs" / "reader.pt"
    target = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "public" / "reader" / "reader.onnx"
    model = Reader()
    if source.exists():
        model.load_state_dict(torch.load(source))
    else:
        print("No trained model: exporting an untrained one, only to test the export")
    model.eval()
    target.parent.mkdir(parents=True, exist_ok=True)

    example = torch.rand(2, 1, HEIGHT, WIDTH)
    torch.onnx.export(
        model,
        (example,),
        str(target),
        input_names=["ink"],
        output_names=["scores"],
        dynamic_axes={"ink": {0: "cells"}, "scores": {0: "cells"}},
        opset_version=17,
        dynamo=False,
    )

    session = onnxruntime.InferenceSession(str(target), providers=["CPUExecutionProvider"])
    batch = torch.rand(5, 1, HEIGHT, WIDTH)
    with torch.no_grad():
        expected = model(batch).numpy()
    actual = session.run(None, {"ink": batch.numpy()})[0]
    print("shape", actual.shape, "largest difference", float(np.abs(actual - expected).max()))
    print("size", target.stat().st_size, "bytes")
    if np.abs(actual - expected).max() > 1e-3:
        raise SystemExit("The exported model gives different answers")

    # Scores for made-up probabilities, computed by PyTorch's own CTC.
    torch.manual_seed(7)
    scores = (torch.randn(1, 40, len(ALPHABET) + 1) * 2).log_softmax(2)
    answers = {}
    for text in ["e4", "Nf3", "O-O", "Qxb8+", "cc"]:
        wanted = torch.tensor([[ALPHABET.index(char) + 1 for char in text]])
        loss = F.ctc_loss(
            scores.transpose(0, 1), wanted, torch.tensor([40]), torch.tensor([len(text)]), reduction="sum"
        )
        answers[text] = -loss.item()
    fixture = ROOT / "tests" / "fixtures" / "ctc.json"
    fixture.parent.mkdir(exist_ok=True)
    values = [round(value, 4) for value in scores.flatten().tolist()]
    fixture.write_text(json.dumps({"alphabet": ALPHABET, "answers": answers, "scores": values}))


if __name__ == "__main__":
    main()
