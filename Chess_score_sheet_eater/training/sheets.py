"""Collects verified sheets, and adds them to the ones used for testing or training.

    python training/sheets.py collect
    python training/sheets.py add scoresheets/incoming/1a2b3c4d.scoresheet --use test

`collect` needs two environment variables: SHEETS_URL and OWNER_KEY (see server/README.md).
`add` also takes a file that someone saved in the app and sent you.
"""

import argparse
import io
import json
import os
import re
import urllib.request
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SHEETS = ROOT / "scoresheets"
INCOMING = SHEETS / "incoming"
RECORD = ROOT / "measure" / "sheets.json"
ID = re.compile(r"[0-9a-f]{32}")


def call(method: str, path: str) -> bytes:
    url = os.environ["SHEETS_URL"].rstrip("/") + path
    # Cloudflare turns away Python's own name.
    headers = {"Authorization": f"Bearer {os.environ['OWNER_KEY']}", "User-Agent": "scoresheets"}
    with urllib.request.urlopen(urllib.request.Request(url, method=method, headers=headers), timeout=60) as reply:
        return reply.read()


def ids_in(area: str) -> list[str]:
    ids, cursor = [], ""
    while cursor is not None:
        page = json.loads(call("GET", f"/{area}" + (f"?cursor={cursor}" if cursor else "")))
        ids += page["ids"]
        cursor = page["cursor"]
    return [own for own in ids if ID.fullmatch(own)]


def read(path: Path) -> tuple[dict, bytes]:
    line, photo = path.read_bytes().split(b"\n", 1)
    return json.loads(line), photo


def in_its_place(photo: bytes, box: dict) -> Image.Image:
    """Grey, and as large as the first photo was, because the reader scales a photo by its height."""
    part = Image.open(io.BytesIO(photo)).convert("L")
    size = round(part.width / box["width"]), round(part.height / box["height"])
    levels = sorted(part.resize((50, 50)).tobytes())
    whole = Image.new("L", size, levels[len(levels) // 2])
    whole.paste(part, (round(box["x"] * size[0]), round(box["y"] * size[1])))
    return whole


def collect() -> None:
    INCOMING.mkdir(parents=True, exist_ok=True)
    for own in ids_in("sheets"):
        target = INCOMING / f"{own}.scoresheet"
        target.write_bytes(call("GET", f"/sheets/{own}"))
        read(target)
        # Only now that it is safely here.
        call("DELETE", f"/sheets/{own}")
        print(f"collected {target.relative_to(ROOT)}")

    withdrawn = set(ids_in("withdrawn"))
    for number, sheet in json.loads(RECORD.read_text(encoding="utf8"))["sheets"].items():
        if sheet.get("id") in withdrawn:
            print(f"WITHDRAWN: delete scoresheets/sheet-{number}.* and sheet {number} in measure/sheets.json")
    for path in INCOMING.glob("*.scoresheet"):
        if read(path)[0]["id"] in withdrawn:
            print(f"WITHDRAWN: delete {path.relative_to(ROOT)}")


def add(path: Path, use: str, writer: str | None) -> None:
    sheet, photo = read(path)
    record = json.loads(RECORD.read_text(encoding="utf8"))
    sheets = record["sheets"]
    if any(own.get("id") == sheet["id"] for own in sheets.values()):
        raise SystemExit("This sheet was added before.")
    writer = writer or sheet["writer"]
    if writer is None:
        raise SystemExit("Someone else wrote this sheet. Give that person a code with --writer, the same each time.")
    for number, own in sheets.items():
        if own["writer"] == writer and own["use"] not in (use, "none"):
            raise SystemExit(f"This writer's sheet {number} is for '{own['use']}', so this one has to be as well.")

    number = max(map(int, sheets), default=0) + 1
    target = SHEETS / f"sheet-{number}"
    grey = in_its_place(photo, sheet["box"])
    grid = {"form": sheet["form"], "corners": sheet["corners"]}
    cells, moves = sheet["cells"], sheet["moves"]
    if use == "test":
        plies = {f"{ply // 2 + 1}{'wb'[ply % 2]}": ply for ply in range(len(moves))}
        names = list(plies)
        notes = {
            "notation": sheet["notation"],
            "grid": grid,
            "moved": {cell: names[ply] for cell, ply in cells.items() if plies.get(cell) != ply},
            "skip": {cell: "No move of the game was found here" for cell in plies if cell not in cells},
        }
        rows = [f"{ply // 2 + 1}. {' '.join(moves[ply : ply + 2])}" for ply in range(0, len(moves), 2)]
        target.with_suffix(".pgn").write_text(" ".join(rows) + " *\n", encoding="utf8", newline="\n")
    else:
        notes = {
            "about": "Move a cell from 'unchecked' to 'written' once it says letter by letter what is written there.",
            "grid": grid,
            "written": {},
            "unchecked": {cell: moves[ply] for cell, ply in cells.items() if cell not in sheet["unlike"]},
        }
    suffix = ".json" if use == "test" else ".train.json"
    target.with_suffix(suffix).write_text(json.dumps(notes, indent=2) + "\n", encoding="utf8", newline="\n")
    target.with_suffix(".jpg").write_bytes(photo)
    grey.save(target.with_suffix(".pgm"))

    sheets[str(number)] = {
        "use": use,
        "form": sheet["form"],
        "writer": writer,
        "verified": f"whoever saved it, {sheet['savedOn']}",
        "permission": sheet["permission"],
        "id": sheet["id"],
    }
    rows = ",\n".join(f"    {json.dumps(n)}: {json.dumps(own)}" for n, own in sheets.items())
    about = json.dumps(record["about"], indent=4).replace("\n]", "\n  ]")
    RECORD.write_text(f'{{\n  "about": {about},\n  "sheets": {{\n{rows}\n  }}\n}}\n', encoding="utf8", newline="\n")
    print(f"Added as sheet {number}, to {use}. Look at the picture before you rely on it.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("collect")
    adding = commands.add_parser("add")
    adding.add_argument("file", type=Path)
    adding.add_argument("--use", choices=["test", "train"], required=True)
    adding.add_argument("--writer", help="a code for whoever wrote it; never a name")
    options = parser.parse_args()
    if options.command == "collect":
        collect()
    else:
        add(options.file, options.use, options.writer)


if __name__ == "__main__":
    main()
