"""Cuts the HCS scoresheets into cells: data/hcs -> data/cells.npy and data/pages.json.

Every page is the same printed form, already straightened: two blocks of 30 rows. What
is left is to find the printed lines, which bend a little with the paper.
"""

import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

DATA = Path(__file__).parent / "data"
ROWS = 30
# Where the vertical lines are, as a share of the width: number, White, Black, twice.
COLUMNS = np.array([11, 47, 186, 363, 397, 535, 725]) / 725
STRIPS = 12
SHIFTS = 3
# Stored cells: one row is 48 pixels high, plus some of the rows above and below.
ROW_HEIGHT, SPILL = 48, 9
HEIGHT, WIDTH = ROW_HEIGHT + 2 * SPILL, 330


def load(path: Path) -> np.ndarray:
    """The page with its shading divided out, so that paper is 1 and ink is near 0."""
    image = Image.open(path).convert("L")
    small = image.resize((image.width // 4, image.height // 4), Image.Resampling.BOX)
    paper = small.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MedianFilter(9))
    paper = paper.filter(ImageFilter.GaussianBlur(3)).resize(image.size, Image.Resampling.BILINEAR)
    page, light = np.asarray(image, np.float32), np.asarray(paper, np.float32)
    return np.clip(page / np.maximum(light, 1), 0, 1)


def smooth(values: np.ndarray, size: int) -> np.ndarray:
    kernel = np.ones(size) / size
    return np.convolve(np.pad(values, size // 2, mode="edge"), kernel, mode="valid")


def edges(profile: np.ndarray) -> np.ndarray:
    """Keeps thin dark lines, and drops anything broader."""
    return np.maximum(profile - smooth(profile, 15), 0)


def find_rows(ink: np.ndarray) -> np.ndarray | None:
    """The height of each of the 31 row lines, in every vertical strip of the page."""
    height, width = ink.shape
    bounds = np.linspace(0.02 * width, 0.98 * width, STRIPS + 1).astype(int)
    profiles = [edges(ink[:, a:b].mean(axis=1)) for a, b in zip(bounds, bounds[1:])]
    lines = np.arange(ROWS + 1)

    def comb(profile, tops, pitches):
        soft = np.maximum(np.maximum(profile, np.roll(profile, 1)), np.roll(profile, -1))
        at = np.rint(tops[:, None, None] + pitches[None, :, None] * lines).astype(int)
        valid = at < height
        score = np.where(valid, soft[np.minimum(at, height - 1)], 0).sum(axis=2)
        i, j = np.unravel_index(score.argmax(), score.shape)
        return tops[i], pitches[j]

    result = np.zeros((STRIPS, ROWS + 1))
    middle = STRIPS // 2
    pitches = np.arange(height / 32.5, height / 29.6, 0.05)
    start = comb(profiles[middle], np.arange(0, 0.06 * height), pitches)
    # Outwards from the middle: each strip can differ only a little from the one before.
    for order in (range(middle, STRIPS), range(middle - 1, -1, -1)):
        top, pitch = start
        for s in order:
            top, pitch = comb(
                profiles[s],
                np.arange(max(0, top - 7), top + 8),
                np.arange(pitch - 0.25, pitch + 0.26, 0.05),
            )
            for k in lines:
                guess = int(round(top + pitch * k))
                a, b = max(0, guess - 7), min(height, guess + 8)
                near = profiles[s][a:b]
                result[s, k] = a + near.argmax() if len(near) and near.max() > 0.04 else guess
    # A line is smooth, so one strip misled by writing is corrected by the others.
    centres = (bounds[:-1] + bounds[1:]) / 2
    for k in lines:
        weights = np.ones(STRIPS)
        for _ in range(4):
            curve = np.polyval(np.polyfit(centres, result[:, k], 2, w=weights), centres)
            weights = 1 / (1 + np.abs(result[:, k] - curve))
        result[:, k] = curve
    gaps = np.diff(result, axis=1)
    if gaps.min() < 0.6 * np.median(gaps) or gaps.max() > 1.5 * np.median(gaps):
        return None
    return result


def find_columns(ink: np.ndarray) -> np.ndarray:
    """The x of each vertical line, separately for five bands of the page."""
    height, width = ink.shape
    found = []
    for band in np.array_split(np.arange(height), 5):
        soft = smooth(edges(ink[band].mean(axis=0)), 3)
        best, answer = -1.0, COLUMNS * width
        for left in range(-25, 26, 2):
            for right in range(-25, 26, 2):
                at = (COLUMNS * (width + right - left) + left).astype(int).clip(0, width - 1)
                score = soft[at].sum()
                if score > best:
                    best, answer = score, at
        snapped = []
        for x in answer:
            a, b = max(0, int(x) - 10), min(width, int(x) + 11)
            near = soft[a:b]
            snapped.append(a + near.argmax() if near.max() > 0.03 else x)
        found.append(snapped)
    return np.median(np.array(found), axis=0) * 0.5 + np.array(found) * 0.5


def best_shift(page, rows, columns, labels) -> tuple[int, int]:
    """How many rows to move the lines, and by how many cells that beats the next best.

    Every row looks alike, so the lines can be found one or two rows too low or high. The
    labels say which cells hold writing, and only one placement agrees with that.
    """
    pitch = np.median(np.diff(rows, axis=1))
    written = {(number, side) for number, side, _ in labels}
    ink = {}
    for row in range(-SHIFTS, ROWS + SHIFTS):
        for block in range(2):
            for side, column in (("white", 1), ("black", 2)):
                band = min(4, max(0, int((row + 0.5) / ROWS * 5)))
                left, right = columns[band][block * 3 + column : block * 3 + column + 2]
                middle = rows[STRIPS // 2, 0] + pitch * row
                top, bottom = int(middle + 0.25 * pitch), int(middle + 0.8 * pitch)
                inside = page[max(0, top) : max(0, bottom), int(left + 10) : int(right - 10)]
                # Row lines may cross a tilted cell, so only the strokes' extent counts.
                ink[row, block, side] = (inside < 0.8).any(axis=0).mean() if inside.size else 0.0
    level = np.array(list(ink.values()))
    threshold = 0.06 if level.max() > 0 else 1.0
    scores = {}
    for shift in range(-SHIFTS, SHIFTS + 1):
        scores[shift] = sum(
            (ink[row + shift, block, side] > threshold) == ((block * ROWS + row + 1, side) in written)
            for row in range(ROWS)
            for block in range(2)
            for side in ("white", "black")
        )
    order = sorted(scores, key=lambda shift: (-scores[shift], abs(shift)))
    return order[0], scores[order[0]] - scores[order[1]]

def cut(page: np.ndarray, rows: np.ndarray, columns: np.ndarray, row: int, column: int) -> np.ndarray:
    height, width = page.shape
    band = min(4, int((row + 0.5) / ROWS * 5))
    left, right = columns[band][column], columns[band][column + 1]
    scale = ROW_HEIGHT / np.median(np.diff(rows, axis=1))
    cell_width = (right - left) * scale
    # Centred on the cell, at the same scale both ways, so that letters keep their shape.
    x = left + (np.arange(WIDTH) - (WIDTH - cell_width) / 2) / scale
    centres = np.linspace(0.02 * width, 0.98 * width, STRIPS + 1)
    centres = (centres[:-1] + centres[1:]) / 2
    top = np.interp(x, centres, rows[:, row])
    bottom = np.interp(x, centres, rows[:, row + 1])
    share = (np.arange(HEIGHT) - SPILL) / ROW_HEIGHT
    y = top[None, :] + share[:, None] * (bottom - top)[None, :]
    x = np.broadcast_to(x, y.shape)

    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - x0, y - y0

    def at(yy, xx):
        inside = (yy >= 0) & (yy < height) & (xx >= 0) & (xx < width)
        return np.where(inside, page[yy.clip(0, height - 1), xx.clip(0, width - 1)], 1)

    value = (at(y0, x0) * (1 - fx) + at(y0, x0 + 1) * fx) * (1 - fy)
    value += (at(y0 + 1, x0) * (1 - fx) + at(y0 + 1, x0 + 1) * fx) * fy
    return np.rint(value * 255).astype(np.uint8)


def read_page(name: str, labels: list[tuple[int, str, str]]):
    page = load(DATA / "hcs" / "data" / f"{name}.png")
    rows = find_rows(1 - page)
    if rows is None:
        return None
    columns = find_columns(1 - page)
    shift, margin = best_shift(page, rows, columns, labels)
    pitch = np.median(np.diff(rows, axis=1))
    rows = np.concatenate(
        [rows[:, :1] + pitch * np.arange(-SHIFTS, 0), rows]
        + [rows[:, -1:] + pitch * np.arange(1, SHIFTS + 1)],
        axis=1,
    )
    # Every row, and a few beyond, so that training can still correct the placement.
    cells = [
        [[cut(page, rows, columns, row, block * 3 + side) for side in (1, 2)] for block in range(2)]
        for row in range(ROWS + 2 * SHIFTS)
    ]
    numbers = [
        [cut(page, rows, columns, row, block * 3)[SPILL:-SPILL, 135:195] for block in range(2)]
        for row in range(ROWS + 2 * SHIFTS)
    ]
    return np.array(cells), np.array(numbers), shift, margin


def align(numbers: np.ndarray, shifts: list[int]) -> tuple[np.ndarray, np.ndarray]:
    """Lines the pages up by their printed move numbers, which are the same on all of them.

    Averaging the pages gives a picture of each number, blurred by the pages that are a row
    off. Those then match better one row up or down, are moved there, and the average gets
    sharper. Returns the shifts, and how clearly each page prefers its own.
    """
    pages, rows, blocks = numbers.shape[:3]
    small = numbers.reshape(pages, rows, blocks, 16, 3, 20, 3).mean((4, 6))
    small -= small.mean((3, 4), keepdims=True)
    small /= np.linalg.norm(small, axis=(3, 4), keepdims=True) + 1e-3
    options = np.arange(-SHIFTS, SHIFTS + 1)
    current = np.array(shifts)
    for _ in range(20):
        placed = np.stack([small[i, SHIFTS + s : SHIFTS + s + ROWS] for i, s in enumerate(current)])
        # What the numbers share, such as the grey background, says nothing about the row.
        total = placed.sum(0)
        scores = np.zeros((pages, len(options)))
        for i in range(pages):
            others = (total - placed[i]) / (pages - 1)
            others = others - others.mean((0, 1))
            for k, s in enumerate(options):
                scores[i, k] = (small[i, SHIFTS + s : SHIFTS + s + ROWS] * others).sum()
        best = options[scores.argmax(1)]
        if (best == current).all():
            break
        current = best
    ordered = np.sort(scores, axis=1)
    return current, (ordered[:, -1] - ordered[:, -2]) / ordered[:, -1]


def read_labels() -> dict[str, list[tuple[int, str, str]]]:
    pages: dict[str, list[tuple[int, str, str]]] = {}
    for line in (DATA / "hcs" / "train.jsonl").read_text(encoding="utf8").splitlines():
        if not line.strip():
            continue
        name, text = json.loads(line)["text"].split(" ", 1)
        game, sheet, number, side = name.removesuffix(".png").split("_")
        if 1 <= int(number) <= 2 * ROWS:
            pages.setdefault(f"{game}_{sheet}", []).append((int(number), side, text.strip()))
    return {
        name: labels
        for name, labels in pages.items()
        if (DATA / "hcs" / "data" / f"{name}.png").exists()
    }


def main() -> None:
    labels = read_labels()
    pages, numbers, info = [], [], []
    with ProcessPoolExecutor(max_workers=5) as pool:
        for name, result in zip(labels, pool.map(read_page, labels, labels.values())):
            if result is None:
                print("No lines found on", name)
                continue
            cells, own_numbers, shift, margin = result
            pages.append(cells)
            numbers.append(own_numbers)
            info.append({"page": name, "shift": shift, "margin": int(margin), "labels": labels[name]})
    shifts, clear = align(np.array(numbers), [page["shift"] for page in info])
    moved = sum(int(page["shift"] != s) for page, s in zip(info, shifts))
    print(f"{moved} pages moved by their printed numbers; least clear:", np.sort(clear)[:12].round(2))
    for page, s, c in zip(info, shifts, clear):
        page["shift"], page["clear"] = int(s), round(float(c), 3)
    # Page, row, block (moves 1-30 or 31-60), side, then the picture itself.
    np.save(DATA / "cells.npy", np.array(pages))
    (DATA / "pages.json").write_text(json.dumps(info), encoding="utf8")
    print(len(pages), "pages,", sum(len(page["labels"]) for page in info), "labelled cells")


if __name__ == "__main__":
    main()