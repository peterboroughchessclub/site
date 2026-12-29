"""What the model reads on games recorded by both players: -> data/pairs.json.

`npm run measure` uses it to see how much a second sheet helps. Both sheets of each game
were kept out of training.
"""

import base64
import json
import re
from itertools import combinations

import numpy as np
import torch

from model import Reader
from prepare import DATA
from train import CLEAR, RUNS, clean, collect, is_test, read


def moves_of(page: dict) -> dict[tuple[int, str], str]:
    # Players differ in whether they note captures and checks.
    return {(number, side): re.sub(r"[x+#=]", "", text) for number, side, text in page["labels"]}


def same_game(a: dict, b: dict) -> bool:
    a, b = moves_of(a), moves_of(b)
    shared = a.keys() & b.keys()
    return len(shared) >= 15 and sum(a[key] == b[key] for key in shared) > 0.4 * len(shared)


def main() -> None:
    store = np.load(DATA / "cells.npy", mmap_mode="r")
    pages = json.loads((DATA / "pages.json").read_text(encoding="utf8"))
    places = {page["page"]: i for i, page in enumerate(pages)}
    model = Reader()
    model.load_state_dict(torch.load(RUNS / "reader.pt"))

    def sheet(page: dict) -> dict:
        cells = collect(store[places[page["page"]]][None], [page], lambda _: True)
        # `collect` keeps the same ones, in the same order.
        kept = [label for label in page["labels"] if clean(label[2])]
        scores = read(model, cells).numpy().astype(np.float32)
        return {
            "page": page["page"],
            "cells": [
                {"number": number, "side": side, "label": text, "scores": base64.b64encode(row.tobytes()).decode()}
                for (number, side, text), row in zip(kept, scores)
            ],
        }

    held_out = [page for page in pages if page["clear"] >= CLEAR and is_test(page["page"])]
    pairs = [[sheet(a), sheet(b)] for a, b in combinations(held_out, 2) if same_game(a, b)]
    (DATA / "pairs.json").write_text(json.dumps(pairs), encoding="utf8")
    print(len(pairs), "pairs:", ", ".join(f"{a['page']} + {b['page']}" for a, b in pairs))


if __name__ == "__main__":
    main()
