"""Trains the handwriting reader on the processor: data/cells.npy -> runs/reader.pt.

    python train.py              about an hour on six cores
    python train.py --epochs 2   a quick test that everything works

1. The model learns from the scoresheets, which are all algebraic.
2. Having learnt where each character is, it cuts them out, and they are put together
   again as descriptive moves.
3. It learns from both.
4. Castling is rare in them, so it practises that: real ones more often, and drawn ones.
   Cells of your own sheets come in here too.

A third of all pictures get a printed pattern behind the writing, as some forms have.
"""

import argparse
import copy
import json
import math
import random
import time
from collections import defaultdict
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageDraw, ImageFilter
from torch.nn import functional as F

from model import ALPHABET, HEIGHT, INDEX, WIDTH, Reader, decode, normalise
from prepare import DATA, ROW_HEIGHT, ROWS, SHIFTS, SPILL

RUNS = Path(__file__).parent / "runs"
BATCH = 64
# Pages whose printed move numbers do not show clearly which row is which are left out.
CLEAR = 0.05
CELL_HEIGHT, CELL_WIDTH = ROW_HEIGHT + 2 * SPILL, 330
# The share of pictures with a printed pattern drawn behind them. The scoresheets have none.
PATTERNED = 0.35
# The four columns of moves on the form: White and Black of each block.
CELL_WIDTHS = [[233, 297], [231, 319]]


def is_test(page: str) -> bool:
    """One game in seven is never trained on, with both players' sheets."""
    return int(page.split("_")[0]) % 7 == 3


def clean(label: str) -> str | None:
    label = label.replace("0", "O")
    return label if label and all(char in INDEX for char in label) else None


def printed(n: int) -> torch.Tensor:
    """What some forms have behind the writing: fanned or wavy lines, and grey shapes.

    Values run from 0 for paper to 1 for the writing in the same cell.
    """
    def some(low: float, high: float) -> torch.Tensor:
        return (torch.rand(n) * (high - low) + low)[:, None, None]

    x = torch.arange(WIDTH)[None, None, :].float()
    y = torch.arange(HEIGHT)[None, :, None].float()
    # Lines run mostly down, or mostly across, and lean more to one side of the picture.
    turned = some(0, 1) < 0.35
    along, over = torch.where(turned, y, x), torch.where(turned, x, y)
    lean = some(-1.2, 1.2) + some(-0.8, 0.8) * (x / WIDTH - 0.5)
    bend = some(0, 6) * torch.sin(over / some(6, 30) + some(0, 6) + along * some(0, 0.05))
    apart = some(4, 14)
    place = (along + lean * over * torch.where(turned, 0.3, 1.0) + bend) / apart
    place = place + 0.35 * torch.sin(place * 1.7 + some(0, 6))
    from_line = ((place % 1) - 0.5).abs() * apart
    lines = (some(0.5, 1.6) - from_line).clamp(0, 1) * some(0.15, 0.65)
    # Here and there a line is printed more faintly.
    lines = lines * (0.7 + 0.3 * torch.sin(x * some(0.02, 0.1) + y * some(0.02, 0.1) + some(0, 6)))
    side = x * some(-1, 1) + y * some(-1, 1) + some(-60, 60)
    shape = (side > 0) * some(0.03, 0.35)
    kind = some(0, 1)
    return torch.where(kind < 0.6, lines, torch.where(kind < 0.8, shape, torch.maximum(lines, shape)))


class Cells:
    """Pictures with their labels, and where in each picture the writing is."""

    def __init__(self, images: np.ndarray, texts: list[str], widths: list[int]) -> None:
        self.images = torch.from_numpy(images)
        self.texts = texts
        # The extent of the writing, away from the ruled lines above and below.
        middle = 255 - self.images[:, SPILL + 9 : SPILL + 39].float()
        # The cell itself is centred; what lies further out belongs to the neighbours.
        beside = (CELL_WIDTH - torch.tensor(widths)[:, None]) / 2 + 5
        position = torch.arange(CELL_WIDTH)[None]
        outside = (position < beside) | (position >= CELL_WIDTH - beside)
        middle = middle * ~outside[:, None]
        # A vertical rule fills its column; strokes do not.
        columns = middle.mean(1)
        columns[(middle > 60).float().mean(1) > 0.9] = 0
        share = columns.clamp(min=6).sub(6).cumsum(1)
        share = share / share[:, -1:].clamp(min=1)
        self.left = (share < 0.01).sum(1).float()
        self.right = (share < 0.99).sum(1).float()
        # The app's cells show this little of what lies beside them.
        self.start = beside[:, 0] - 5 - torch.tensor(widths) * 0.04

    def batch(
        self, index: torch.Tensor, vary: bool, patterned: float | None = None
    ) -> tuple[torch.Tensor, torch.Tensor]:
        """Pictures ready for the network, and where the writing starts and ends in each.

        `patterned` is the share of pictures that get a printed pattern behind the writing.
        """
        n = len(index)
        left, right = self.left[index], self.right[index]
        width = (right - left).clamp(min=20)

        def between(low: float, high: float) -> torch.Tensor:
            return torch.rand(n) * (high - low) + low if vary else torch.full((n,), (low + high) / 2)

        # How many stored pixels one pixel of the result covers.
        down = ROW_HEIGHT / 40 * between(0.8, 1.2)
        across = torch.maximum(down * between(0.85, 1.15), width / (WIDTH - 12))
        room = (WIDTH - width / across).clamp(min=0) / 2 - 4
        x0 = (left + right) / 2 + between(-1, 1) * room.clamp(min=0) * across
        y0 = CELL_HEIGHT / 2 + between(-4, 4)
        slant, tilt = between(-0.3, 0.3), between(-0.05, 0.05)

        x = torch.arange(WIDTH)[None, None, :] - WIDTH / 2
        y = torch.arange(HEIGHT)[None, :, None] - HEIGHT / 2
        shape = lambda values: values[:, None, None]  # noqa: E731
        u = shape(x0) + shape(across) * x + shape(slant) * y
        v = shape(y0) + shape(down) * y + shape(tilt) * x
        grid = torch.stack(
            [(u + 0.5) / CELL_WIDTH * 2 - 1, (v + 0.5) / CELL_HEIGHT * 2 - 1], dim=3
        )
        # Outside the picture counts as paper, so the grey values are turned round first.
        ink = 1 - self.images[index].float()[:, None] / 255
        ink = F.grid_sample(ink, grid.float(), align_corners=False)
        # The app shows only one cell, so what lies beside it is cut off here too. Its cells
        # also differ in width, so sometimes the cut is closer to the writing.
        first, last = self.start[index], CELL_WIDTH - self.start[index]
        if vary:
            gap = torch.rand(n, 2) * 60 + 14 + (torch.rand(n, 2) < 0.4) * 400
            first = torch.maximum(first, left - gap[:, 0])
            last = torch.minimum(last, right + gap[:, 1])
        ink = ink * ((u >= shape(first)) & (u <= shape(last)))[:, None]
        share = PATTERNED if vary and patterned is None else patterned or 0
        if share:
            # As dark as the writing, not as the ruled lines above and below it: pencil is pale.
            middle = ink[:, :, 9:39].flatten(1)
            strong = middle.kthvalue(int(middle.shape[1] * 0.96), dim=1).values
            behind = printed(n) * strong[:, None, None] * (torch.rand(n) < share)[:, None, None]
            behind = behind * ((u >= shape(first)) & (u <= shape(last)))
            ink = torch.maximum(ink, behind[:, None])
        if vary:
            ink = self.vary_ink(ink, n)
        span = torch.stack([left - x0, right - x0], dim=1) / across[:, None] + WIDTH / 2
        return normalise(1 - ink), span

    @staticmethod
    def vary_ink(ink: torch.Tensor, n: int) -> torch.Tensor:
        """Thicker, thinner, blurred and grainy strokes, as from other pens and cameras."""
        pick = torch.rand(n)[:, None, None, None]
        thick = F.max_pool2d(ink, 3, 1, 1)
        soft = F.avg_pool2d(ink, 3, 1, 1)
        ink = torch.where(pick < 0.2, (ink + thick) / 2, torch.where(pick < 0.4, soft, ink))
        ink = ink.clamp(min=0) ** (torch.rand(n)[:, None, None, None] * 0.9 + 0.6)
        grain = torch.randn_like(ink) * torch.rand(n)[:, None, None, None] * 0.06
        return (ink + grain).clamp(0, 1)


def targets(texts: list[str]) -> tuple[torch.Tensor, torch.Tensor]:
    flat = torch.tensor([INDEX[char] for text in texts for char in text])
    return flat, torch.tensor([len(text) for text in texts])


def losses(scores: torch.Tensor, texts: list[str]) -> torch.Tensor:
    flat, lengths = targets(texts)
    steps = torch.full((len(texts),), scores.shape[1])
    return F.ctc_loss(scores.transpose(0, 1), flat, steps, lengths, reduction="none", zero_infinity=True)


def guide(scores: torch.Tensor, texts: list[str], spans: torch.Tensor) -> torch.Tensor:
    """How far each character is from being seen about where it must be.

    CTC does not say where in the picture a character is, and finding that out by chance
    takes very long. But characters are spread fairly evenly, which is a good first hint.
    """
    rows, places, wanted = [], [], []
    for i, (text, (left, right)) in enumerate(zip(texts, spans.tolist())):
        for k, char in enumerate(text):
            rows.append(i)
            at = (left + (right - left) * (k + 0.5) / len(text)) / 4
            places.append(min(scores.shape[1] - 1, max(0, int(at))))
            wanted.append(INDEX[char])
    return -scores[rows, places, wanted].mean()


def fit(
    model: Reader, parts: list[tuple[Cells, int]], epochs: int, rate: float, log, guided: int = 0
) -> None:
    """Each part is a set of cells, and how many of them to use in every epoch."""
    optimiser = torch.optim.AdamW(model.parameters(), lr=rate, weight_decay=0.02)
    per_epoch = sum(count for _, count in parts) // BATCH
    schedule = torch.optim.lr_scheduler.OneCycleLR(
        optimiser, rate, total_steps=epochs * per_epoch + 1, pct_start=0.15
    )
    for epoch in range(epochs):
        model.train()
        started, total = time.time(), 0.0
        order = [torch.randperm(len(cells.texts))[:count] for cells, count in parts]
        for step in range(per_epoch):
            images, texts, spans = [], [], []
            for (cells, _), indices in zip(parts, order):
                own = indices[step::per_epoch]
                if len(own) == 0:
                    continue
                pictures, span = cells.batch(own, vary=True)
                images.append(pictures)
                spans.append(span)
                texts += [cells.texts[i] for i in own.tolist()]
            scores = model(torch.cat(images))
            loss = losses(scores, texts)
            # Some labels are wrong, so no single cell may dominate. A plain limit would stop
            # all learning at the start, when every loss is above it.
            loss = torch.where(loss > 12, 12 * (1 + (loss.clamp(min=12) / 12).log()), loss).mean()
            if epoch < guided:
                loss = loss + 3 * guide(scores, texts, torch.cat(spans))
            optimiser.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 5)
            optimiser.step()
            schedule.step()
            total += loss.item()
        log(epoch, total / per_epoch, time.time() - started)


@torch.no_grad()
def read(model: Reader, cells: Cells, patterned: float = 0) -> torch.Tensor:
    model.eval()
    indices = torch.arange(len(cells.texts)).split(256)
    return torch.cat([model(cells.batch(index, False, patterned)[0]) for index in indices])


def distance(a: str, b: str) -> int:
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        last, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            last, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, last + (x != y))
    return row[-1]


def accuracy(model: Reader, cells: Cells, patterned: float = 0) -> str:
    # The same patterns every time, and no effect on those of the training.
    with torch.random.fork_rng():
        torch.manual_seed(7)
        texts = decode(read(model, cells, patterned))
    wrong = sum(distance(a, b) for a, b in zip(texts, cells.texts))
    exact = np.mean([a == b for a, b in zip(texts, cells.texts)])
    return f"characters {1 - wrong / sum(map(len, cells.texts)):.1%}, whole moves {exact:.1%}"


def collect(store: np.ndarray, pages: list[dict], keep) -> Cells:
    images, texts, widths = [], [], []
    for i, page in enumerate(pages):
        if not keep(page):
            continue
        for number, side, label in page["labels"]:
            block, row = divmod(number - 1, ROWS)
            text = clean(label)
            if text:
                images.append(store[i, row + SHIFTS + page["shift"], block, int(side == "black")])
                texts.append(text)
                widths.append(CELL_WIDTHS[block][int(side == "black")])
    return Cells(np.array(images), texts, widths)


def glyphs(model: Reader, cells: Cells) -> list[dict[str, list[np.ndarray]]]:
    """Cuts out single characters, grouped by the page they came from (a run of cells)."""
    scores = read(model, cells)
    texts = decode(scores)
    groups: list[dict[str, list[np.ndarray]]] = []
    for start in range(0, len(texts), 60):
        group: dict[str, list[np.ndarray]] = defaultdict(list)
        for i in range(start, min(start + 60, len(texts))):
            if texts[i] != cells.texts[i]:
                continue
            best = scores[i].argmax(1).tolist()
            spots, previous = [], 0
            for at, char in enumerate(best):
                if char and char != previous:
                    spots.append([at, at])
                elif char:
                    spots[-1][1] = at
                previous = char
            centres = [(a + b + 1) / 2 * 4 for a, b in spots]
            picture = cells.batch(torch.tensor([i]), vary=False)[0][0, 0].numpy()
            for k, char in enumerate(texts[i]):
                left = (centres[k - 1] + centres[k]) / 2 if k else centres[k] - 13
                right = (centres[k] + centres[k + 1]) / 2 if k + 1 < len(centres) else centres[k] + 13
                piece = picture[:, max(0, round(left)) : round(right)]
                if 5 <= piece.shape[1] <= 36:
                    group[char].append(piece)
        groups.append(group)
    return groups


def draw_pawn(rng: random.Random) -> np.ndarray:
    """A handwritten P, which algebraic scoresheets do not have."""
    scale, height = 4, rng.uniform(20, 30)
    width = height * rng.uniform(0.45, 0.8)
    image = Image.new("L", (int(width + 10) * scale, HEIGHT * scale))
    draw = ImageDraw.Draw(image)
    top, left, lean = (HEIGHT - height) / 2, 4, rng.uniform(-0.05, 0.2)
    pen = int(rng.uniform(1.6, 3.2) * scale)

    def line(points):
        points = [((x + lean * (HEIGHT / 2 - y)) * scale, y * scale) for x, y in points]
        draw.line(points, fill=255, width=pen, joint="curve")

    wobble = lambda: rng.uniform(-0.8, 0.8)  # noqa: E731
    line([(left + wobble(), top + wobble()), (left + wobble(), top + height)])
    bowl, start = height * rng.uniform(0.4, 0.62), rng.uniform(-2, 1)
    depth = rng.uniform(0.6, 1)
    line(
        [
            (left + start * (1 - t) + width * depth * math.sin(math.pi * t) ** 0.7, top + bowl * t)
            for t in np.linspace(0, rng.uniform(0.9, 1.05), 16)
        ]
    )
    image = image.filter(ImageFilter.GaussianBlur(scale * 0.4))
    small = image.resize((image.width // scale, HEIGHT), Image.Resampling.BOX)
    return np.asarray(small, np.float32) / 255


def descriptive(rng: random.Random) -> str:
    piece = rng.choice(["P"] * 4 + ["N", "N", "B", "B", "R", "Q", "K"])
    mover = rng.choice(["", "", "", "K", "Q"]) + piece if piece in "NBR" else piece
    if piece == "P" and rng.random() < 0.15:
        mover = rng.choice(["K", "Q", "B", "N", "R"]) + "P"
    if rng.random() < 0.3:
        text = f"{mover}x{rng.choice(['P', 'P', 'N', 'B', 'R', 'Q', 'BP', 'NP', 'KP', 'QP'])}"
    else:
        wing = rng.choice(["", "", "K", "Q"])
        file = rng.choice([wing + "R", wing + "N", wing + "B", "K", "Q"])
        text = f"{mover}-{file}{rng.randint(1, 8)}"
    return text + ("+" if rng.random() < 0.06 else "")


def compose(groups: list[dict[str, list[np.ndarray]]], count: int) -> Cells:
    """Descriptive moves in which every character comes from the same writer."""
    rng = random.Random(1)
    full = [group for group in groups if sum(map(len, group.values())) > 60]
    # Few pages have every character, so gaps are filled from any other page.
    spare: dict[str, list[np.ndarray]] = defaultdict(list)
    for group in full:
        for char, pieces in group.items():
            spare[char] += pieces
    images, texts = [], []
    while len(texts) < count:
        text, group = descriptive(rng), rng.choice(full)
        pieces = []
        for char in text:
            if char == "P":
                pieces.append(draw_pawn(rng))
            else:
                own = group.get(char) or spare[char]
                pieces.append(rng.choice(own) if own else None)
        if any(piece is None for piece in pieces):
            continue
        line = np.zeros((HEIGHT, 330), np.float32)
        x = rng.randint(4, 12)
        for piece in pieces:
            piece = np.roll(piece, rng.randint(-2, 2), axis=0)
            end = min(330, x + piece.shape[1])
            line[:, x:end] = np.maximum(line[:, x:end], piece[:, : end - x])
            x += piece.shape[1] + rng.randint(-2, 2)
        # Back to the scale of the stored cells, where one row is 48 pixels high.
        line = np.roll(line, 165 - x // 2, axis=1) if x < 300 else line
        image = Image.fromarray(np.uint8(255 - 255 * line.clip(0, 1)))
        big = image.resize((396, 58), Image.Resampling.BILINEAR).crop((33, 0, 363, 58))
        cell = Image.new("L", (CELL_WIDTH, CELL_HEIGHT), 255)
        cell.paste(big, (0, 4))
        images.append(np.asarray(cell))
        texts.append(text)
    return Cells(np.array(images), texts, [CELL_WIDTH] * len(texts))


def draw_castling(rng: random.Random) -> tuple[np.ndarray, str]:
    """Castling, which is only one move in forty, in more ways than the scoresheets show."""
    scale, long = 4, rng.random() < 0.3
    image = Image.new("L", (CELL_WIDTH * scale, CELL_HEIGHT * scale), 255)
    draw = ImageDraw.Draw(image)
    ink = rng.randint(0, 110)
    pen = rng.uniform(1.4, 3.4)

    def line(points: list[tuple[float, float]], shade: int = ink, width: float = pen) -> None:
        draw.line([(x * scale, y * scale) for x, y in points], shade, max(1, round(width * scale)), "curve")

    size, slope, lean = rng.uniform(13, 34), rng.uniform(-0.06, 0.06), rng.uniform(-0.1, 0.35)
    middle = CELL_HEIGHT / 2 + rng.uniform(-4, 4)
    gap = rng.uniform(0.3, 1.5) * size if not long else rng.uniform(0.3, 0.9) * size
    # Some people write 0-0, some 0:0 or 00, and some let the dash touch what is beside it.
    sign = rng.choices(["dash", "colon", "none"], [8, 1, 1])[0]
    spots, x = [], 0.0
    for _ in range(3 if long else 2):
        high = size * rng.uniform(0.75, 1.25)
        wide = high * rng.uniform(0.6, 1.25)
        spots.append((x + wide / 2, wide / 2, high / 2))
        x += wide + gap * rng.uniform(0.8, 1.2)
    offset = (CELL_WIDTH - (x - gap)) / 2 + rng.uniform(-15, 15)

    ends = []
    for at, half, tall in spots:
        cx, cy = at + offset, middle + slope * at + rng.uniform(-2, 2)
        # A pen seldom ends a circle exactly where it began.
        begin, turn = rng.uniform(-2.4, -0.6), rng.uniform(1.8, 2.45) * math.pi
        wobble, phase = rng.uniform(0, 0.12), rng.uniform(0, 6)
        drift = rng.uniform(-0.15, 0.15)
        points = []
        for t in np.linspace(0, 1, 40):
            angle = begin - turn * t
            far = 1 + wobble * math.sin(2 * angle + phase) + drift * t
            dy = tall * far * math.sin(angle)
            points.append((cx + half * far * math.cos(angle) - lean * dy * 0.5, cy + dy))
        line(points)
        ends.append((cx - half, cx + half, cy))
    for (_, left, y0), (right, _, y1) in zip(ends, ends[1:]):
        room, y = right - left, (y0 + y1) / 2
        if sign == "dash":
            a = left + room * rng.uniform(-0.05, 0.35)
            b = right - room * rng.uniform(-0.1, 0.35)
            rise = rng.uniform(-3, 3)
            shade = min(170, max(0, ink + rng.randint(-60, 40)))
            line([(a, y - rise), ((a + b) / 2, y + rng.uniform(-1, 1)), (b, y + rise)], shade)
        elif sign == "colon":
            for dy in (-size / 5, size / 5):
                cx = (left + right) / 2
                line([(cx, y + dy - 1), (cx + rng.uniform(-1, 1), y + dy + 2)])

    # What else is in a cell: its lines, and strokes that hang down from the row above.
    if rng.random() < 0.7:
        for y in (SPILL, SPILL + ROW_HEIGHT):
            line([(0, y), (CELL_WIDTH, y)], rng.randint(40, 120), 2)
    for _ in range(rng.choice([0, 0, 1, 2])):
        x, reach = rng.uniform(60, CELL_WIDTH - 60), rng.uniform(4, 20)
        line([(x, 0), (x + rng.uniform(-6, 6), reach)])
    image = image.filter(ImageFilter.GaussianBlur(scale * rng.uniform(0.4, 1)))
    small = image.resize((CELL_WIDTH, CELL_HEIGHT), Image.Resampling.BOX)
    return np.asarray(small), "O-O-O" if long else "O-O"


def castling(cells: Cells, drawn: int) -> tuple[Cells, Cells]:
    """The real castling moves among these cells, and as many drawn ones as asked for."""
    own = [i for i, text in enumerate(cells.texts) if text.startswith("O-O")]
    real = copy.copy(cells)
    real.images, real.texts = cells.images[own], [cells.texts[i] for i in own]
    real.left, real.right, real.start = cells.left[own], cells.right[own], cells.start[own]
    rng = random.Random(2)
    images, texts = zip(*(draw_castling(rng) for _ in range(drawn)))
    return real, Cells(np.array(images), list(texts), [CELL_WIDTH - 40] * drawn)


def own_cells() -> Cells | None:
    """Cells of your own sheets, if any, as cut out by measure/training-cells.measure.ts."""
    if not (DATA / "own.json").exists():
        return None
    raw = (DATA / "own.raw").read_bytes()
    images, texts, widths, at = [], [], [], 0
    for cell in json.loads((DATA / "own.json").read_text(encoding="utf8")):
        width, height = cell["width"], cell["height"]
        picture = Image.frombytes("L", (width, height), raw[at : at + width * height])
        at += width * height
        # The app squeezes its cells; these are its SCALE in ink-reading.ts, in stored pixels.
        per_pixel = ROW_HEIGHT / 40
        small = picture.resize(
            (round(width / 2.6 * per_pixel), round(height / 2.35 * per_pixel)), Image.Resampling.BOX
        )
        page = Image.new("L", (CELL_WIDTH, CELL_HEIGHT), 255)
        page.paste(small, ((CELL_WIDTH - small.width) // 2, (CELL_HEIGHT - small.height) // 2))
        images.append(np.asarray(page))
        texts.append(cell["text"])
        # They show 4% on each side of what lies beside them.
        widths.append(round(small.width / 1.08))
    return Cells(np.array(images), texts, widths)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--epochs", type=int, default=16)
    parser.add_argument("--polish", action="store_true", help="only step 4, on runs/reader.pt")
    parser.add_argument("--out", default="reader.pt", help="the name of the file in runs/")
    options = parser.parse_args()
    out = RUNS / options.out
    epochs = options.epochs
    torch.set_num_threads(5)
    torch.manual_seed(1)
    np.random.seed(1)
    RUNS.mkdir(exist_ok=True)

    store = np.load(DATA / "cells.npy", mmap_mode="r")
    pages = json.loads((DATA / "pages.json").read_text(encoding="utf8"))
    cells = collect(store, pages, lambda page: page["clear"] >= CLEAR and not is_test(page["page"]))
    test = collect(store, pages, lambda page: page["clear"] >= CLEAR and is_test(page["page"]))
    print(len(cells.texts), "cells to train on,", len(test.texts), "to test", flush=True)

    model = Reader()

    def log(epoch, loss, seconds):
        print(f"{epoch}: loss {loss:.3f}, {seconds:.0f} s, {accuracy(model, test)}", flush=True)
        torch.save(model.state_dict(), out)

    if options.polish:
        model.load_state_dict(torch.load(RUNS / "reader.pt"))
    else:
        fit(model, [(cells, len(cells.texts))], epochs, 2e-3, log, guided=3)
        torch.save(model.state_dict(), RUNS / "algebraic.pt")
    made = compose(glyphs(model, cells), 12000)
    print("descriptive moves made, for example:", made.texts[:6], flush=True)
    if not options.polish:
        fit(model, [(cells, len(cells.texts)), (made, 4000)], epochs, 1e-3, log)

    real, drawn = castling(cells, 6000)
    seen, _ = castling(test, 1)
    print(f"{len(real.texts)} castling moves to learn from; before: {accuracy(model, seen)}", flush=True)
    print(f"on patterns: {accuracy(model, test, 1)}", flush=True)

    def log_polish(epoch, loss, seconds):
        log(epoch, loss, seconds)
        print(f"   castling ({len(seen.texts)}): {accuracy(model, seen)}", flush=True)
        print(f"   on patterns: {accuracy(model, test, 1)}", flush=True)

    parts = [(cells, len(cells.texts)), (made, 4000), (real, len(real.texts)), (drawn, 1500)]
    own = own_cells()
    if own:
        print(f"{len(own.texts)} cells from your own sheets", flush=True)
        # There are few, so each is used several times in a round, always a little different.
        parts += [(own, len(own.texts))] * 6
    start = {name: value.clone() for name, value in model.state_dict().items()}
    fit(model, parts, max(1, epochs * 3 // 8), 6e-4, log_polish)
    if options.polish:
        # Halfway between two good models is usually a little better than either.
        end = model.state_dict()
        model.load_state_dict(
            {name: (start[name] + end[name]) / 2 if end[name].is_floating_point() else end[name] for name in end}
        )
        torch.save(model.state_dict(), out)
        print(f"averaged: {accuracy(model, test)}; on patterns: {accuracy(model, test, 1)}", flush=True)


if __name__ == "__main__":
    main()
