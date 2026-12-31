"""Everything for improving the reader with sheets that people sent. See docs/updating-the-reader.md.

    python training/update.py remember                keep the owner's password on this computer, once
    python training/update.py collect                 fetch new sheets, and remove withdrawn ones
    python training/update.py review                  make a picture of each, to check it
    python training/update.py changes                 what the app would still get wrong on checked sheets
    python training/update.py add ID --use test       use one, for testing or for training
    python training/update.py solve ID --moves "..."   give the moves of a sheet that the app got wrong
    python training/update.py drop ID                 delete one that is no good
    python training/update.py measure                 how good is the reader now?
    python training/update.py train                   make a new reader, and compare it with the present one
    python training/update.py accept                  put the new reader in the app
    python training/update.py status                  what is waiting, and what is used for what
    python training/update.py feedback                everything that people said about their sheets
"""

import argparse
import getpass
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path

import keyring
import keyring.errors
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
# Private: git ignores it.
SHEETS = ROOT / "scoresheets"
INCOMING = SHEETS / "incoming"
RUNS = ROOT / "training" / "runs"
# Public: these are committed.
PUBLIC = ROOT / "shared-sheets"
RECORD = ROOT / "measure" / "sheets.json"
RESULTS = ROOT / "measure" / "results.json"
READER = ROOT / "public" / "reader" / "reader.onnx"

# Where the password is kept, such as the Credential Manager of Windows or the Keychain of a Mac.
KEPT_AS = ("Chess_score_sheet_eater", "OWNER_KEY")
ID = re.compile(r"[0-9a-f]{32}")
# From this version on, the writer agreed that the sheet becomes public. See shared-sheet.ts.
PUBLIC_SINCE = 2
# So many corrections more or fewer say little about a reader.
CHANCE = 2


# --- The upload service


def call(method: str, path: str) -> bytes:
    # Cloudflare turns away Python's own name.
    headers = {"Authorization": f"Bearer {os.environ['OWNER_KEY']}", "User-Agent": "scoresheets"}
    request = urllib.request.Request(os.environ["SHEETS_URL"] + path, method=method, headers=headers)
    with urllib.request.urlopen(request, timeout=60) as reply:
        return reply.read()


def ids_in(area: str) -> list[str]:
    ids, cursor = [], ""
    while cursor is not None:
        page = json.loads(call("GET", f"/{area}" + (f"?cursor={cursor}" if cursor else "")))
        ids += page["ids"]
        cursor = page["cursor"]
    return [own for own in ids if ID.fullmatch(own)]


def waiting_sheets() -> list[str]:
    if "SHEETS_URL" not in os.environ:
        settings = (ROOT / ".env.production").read_text(encoding="utf8")
        os.environ["SHEETS_URL"] = re.search(r"^VITE_SHEETS_URL=(\S+)", settings, re.M)[1]
    try:
        return ids_in("sheets")
    except urllib.error.HTTPError as error:
        raise SystemExit("The password is wrong." if error.code == 403 else f"The service answered {error}.")


def ask_password() -> str:
    return getpass.getpass("OWNER_KEY (nothing shows while you type or paste): ").strip()


def remember() -> None:
    os.environ["OWNER_KEY"] = ask_password()
    # A wrong one is better noticed now.
    waiting = waiting_sheets()
    try:
        keyring.set_password(*KEPT_AS, os.environ["OWNER_KEY"])
    except keyring.errors.KeyringError as error:
        raise SystemExit(f"This computer has no safe place for it, so 'collect' will ask each time. ({error})")
    print(f"The password is right, and kept safely. 'collect' no longer asks for it. Sheets waiting: {len(waiting)}.")


def collect() -> None:
    if "OWNER_KEY" not in os.environ:
        try:
            kept = keyring.get_password(*KEPT_AS)
        except keyring.errors.KeyringError:
            kept = None
        os.environ["OWNER_KEY"] = kept or ask_password()
    waiting = waiting_sheets()
    INCOMING.mkdir(parents=True, exist_ok=True)
    for own in waiting:
        target = INCOMING / f"{own}.scoresheet"
        target.write_bytes(call("GET", f"/sheets/{own}"))
        read(target)
        # Only now that it is safely here.
        call("DELETE", f"/sheets/{own}")
    print(f"{len(waiting)} new sheets.")

    withdrawn = set(ids_in("withdrawn"))
    for path in list(INCOMING.glob("*.scoresheet")):
        if path.stem in withdrawn:
            forget_incoming(path.stem)
            print(f"{path.stem} was withdrawn, and is deleted.")
    record = read_record()
    for number, sheet in list(record["sheets"].items()):
        if sheet.get("id") in withdrawn:
            for path in [*SHEETS.glob(f"sheet-{number}.*"), *PUBLIC.glob(f"sheet-{number}.*")]:
                path.unlink()
            # The number stays, so that it never means another sheet.
            record["sheets"][number] = {**sheet, "use": "none", "writer": None, "id": None, "note": "Withdrawn"}
            print(f"Sheet {number} was withdrawn, and is deleted. It was for: {sheet['use']}. Commit and publish this.")
    write_record(record)
    old = [path.stem for path in INCOMING.glob("*.scoresheet") if time.time() - path.stat().st_mtime > 330 * 86400]
    if old:
        print("Waiting for 11 months. The privacy notice promises to delete unused sheets within 12:", *old)


# --- Files


def read(path: Path) -> tuple[dict, bytes]:
    line, photo = path.read_bytes().split(b"\n", 1)
    return json.loads(line), photo


def find_incoming(start: str) -> Path:
    # A file that someone saved in the app and sent in another way may have any name.
    found = [path for path in INCOMING.glob("*.scoresheet") if start in (path.stem, read(path)[0]["id"])]
    found = found or [path for path in INCOMING.glob("*.scoresheet") if path.stem.startswith(start)]
    if len(found) != 1:
        raise SystemExit(f"{len(found)} sheets in {INCOMING.relative_to(ROOT)} begin with '{start}'.")
    return found[0]


def forget_incoming(stem: str) -> None:
    for path in INCOMING.glob(f"{stem}.*"):
        path.unlink()


def read_record() -> dict:
    return json.loads(RECORD.read_text(encoding="utf8"))


def write_record(record: dict) -> None:
    rows = ",\n".join(f"    {json.dumps(n)}: {json.dumps(own)}" for n, own in record["sheets"].items())
    about = json.dumps(record["about"], indent=4).replace("\n]", "\n  ]")
    text = f'{{\n  "about": {about},\n  "sheets": {{\n{rows}\n  }}\n}}\n'
    if json.loads(RECORD.read_text(encoding="utf8")) != record:
        RECORD.write_text(text, encoding="utf8", newline="\n")


def write_json(path: Path, value: object) -> None:
    path.write_text(json.dumps(value, indent=2) + "\n", encoding="utf8", newline="\n")


def in_its_place(photo: bytes, box: dict) -> Image.Image:
    """Grey, and as large as the first photo was, because the reader scales a photo by its height."""
    part = Image.open(io.BytesIO(photo)).convert("L")
    size = round(part.width / box["width"]), round(part.height / box["height"])
    levels = sorted(part.resize((50, 50)).tobytes())
    whole = Image.new("L", size, levels[len(levels) // 2])
    whole.paste(part, (round(box["x"] * size[0]), round(box["y"] * size[1])))
    return whole


def npm_measure(*names: str, **settings: str) -> None:
    command = [shutil.which("npm") or "npm", "run", "--silent", "measure", "--", *names]
    done = subprocess.run(command, cwd=ROOT, env={**os.environ, **settings}, capture_output=True, encoding="utf8")
    if done.returncode != 0:
        print(done.stdout, done.stderr)
        raise SystemExit(f"Measuring failed: {' '.join(names)}")


# --- Looking at new sheets


def review() -> None:
    waiting = sorted(INCOMING.glob("*.scoresheet"))
    if not waiting:
        print("Nothing is waiting.")
        return
    for path in waiting:
        sheet, photo = read(path)
        in_its_place(photo, sheet["box"]).save(path.with_suffix(".pgm"))
        path.with_suffix(".json").write_text(json.dumps(sheet), encoding="utf8")
        path.with_suffix(".jpg").write_bytes(photo)
    npm_measure("incoming", INCOMING="1")

    writers = {own["writer"]: own["use"] for own in read_record()["sheets"].values() if own["writer"]}
    for path in waiting:
        sheet, _ = read(path)
        looked = json.loads(path.with_suffix(".cells.json").read_text(encoding="utf8"))
        if looked["cells"]:
            draw_cells(looked["cells"], path.with_suffix(".cells.raw").read_bytes(), path.with_suffix(".cells.png"))
        before = writers.get(sheet["writer"])
        print(f"\n{path.stem}")
        rows = "+".join(str(count) for count in looked["rows"]) or "none found"
        print(f"  {len(sheet['moves'])} moves, rows in each block: {rows}, {sheet['notation']}, saved on {sheet['savedOn']}")
        if sheet.get("result") == "wrong":
            print("  THE APP GOT IT WRONG, or the sender gave up. Its moves are only the app's guess.")
            if not looked["rows"]:
                print("  Even now no grid is found. Keep it to improve src/core/scoresheet/find-form.ts.")
            else:
                print("  Its .cells.png shows what the reader sees in each written cell, which may well be wrong.")
                print("  Read the picture, then 'solve' it with the moves really played, and 'review' again.")
        if sheet["version"] < PUBLIC_SINCE:
            print("  NOT USABLE: the writer did not agree that it becomes public. Drop it.")
        if looked["problem"]:
            print(f"  NOT USABLE: {looked['problem']}")
        if sheet["writer"] is None:
            print("  Written by someone else: needs --writer, a code, the same for all sheets in that handwriting.")
        elif before:
            print(f"  This writer's other sheets are for '{before}', so this one has to be as well.")
        else:
            print("  A new writer.")
        odd = [f"{cell['id']} {cell['move']} looks like '{cell['reads']}'" for cell in looked["cells"] if cell["odd"]]
        if odd:
            print("  Look well at:", "; ".join(odd))
        if sheet.get("names"):
            print("  Has the players' names, with their permission to publish them. A test sheet's PGN will show them.")
        if sheet.get("history"):
            print("  " + told(sheet))
        if sheet.get("game"):
            print("  The game:", ", ".join(value for value in sheet["game"].values() if value not in ("", "*")))
        if sheet.get("feedback"):
            print("  THE SENDER SAYS (private, so do not publish it):", indented(sheet["feedback"]), sep="\n")
        print(f"  Look at {path.with_suffix('.jpg').relative_to(ROOT)}: nothing private? Names are fine if saved after 2026-12-31.")
        if looked["cells"]:
            print(f"  Look at {path.with_suffix('.cells.png').relative_to(ROOT)}: does each cell say what is under it?")


def move_name(ply: int) -> str:
    return f"{ply // 2 + 1}{'wb'[ply % 2]}"


def told(sheet: dict) -> str:
    """What the app read before anyone changed it, and what the sender did about it."""
    first, corrected, checked = (sheet["history"][key] for key in ("first", "corrected", "checked"))
    moves = sheet["moves"]
    changed = [
        f"{move_name(ply)} {first[ply] if ply < len(first) else 'nothing'} -> {moves[ply]}"
        for ply in corrected
        if ply < len(moves)
    ]
    return f"The sender confirmed {min(checked, len(moves))} of {len(moves)} moves, and corrected: {', '.join(changed) or 'none'}"


def changes() -> None:
    """Reads the checked sheets once more, as the app does now. So a change to the app can be tried on them."""
    for path in INCOMING.glob("*.changes.json"):
        path.unlink()
    if not list(INCOMING.glob("*.pgm")):
        raise SystemExit("Run 'review' first.")
    npm_measure("changes", CHANGES="1")
    for path in sorted(INCOMING.glob("*.changes.json")):
        found = json.loads(path.read_text(encoding="utf8"))
        print(f"\n{path.name[:8]}: {found['corrections']} corrections in {found['played']} moves, {found['rightAtOnce']} right at once")
        for move in found["wrong"]:
            seen = f"cell {move['cell']} looks like '{move['reads']}'" if move["cell"] else "not written on the sheet"
            offered = "" if move["offered"] else ", and not offered"
            sure = f"{move['probability']:.0%} sure"
            print(f"  {move_name(move['ply'])}: {move['was'] or 'nothing'} -> {move['now']}  ({seen}; {sure}{offered})")


def indented(text: str) -> str:
    return "\n".join(f"    | {line}" for line in text.split("\n"))


def feedback() -> None:
    """Of sheets that are waiting, and of those in use. It goes when its sheet goes."""
    said = {f"{path.stem}, waiting": read(path)[0].get("feedback") for path in INCOMING.glob("*.scoresheet")}
    said |= {path.name.split(".")[0]: path.read_text(encoding="utf8") for path in SHEETS.glob("sheet-*.feedback.txt")}
    found = {name: text for name, text in said.items() if text}
    for name, text in sorted(found.items()):
        print(f"\n{name}", indented(text), sep="\n")
    print(f"\n{len(found)} sheets with something said about them.")


def draw_cells(cells: list[dict], raw: bytes, target: Path) -> None:
    """Every cell, with the move it is said to hold. Red: the reader sees something else."""
    columns, wide, high, room = 6, 210, 62, 24
    page = Image.new("RGB", (columns * wide, -(-len(cells) // columns) * (high + room)), "white")
    draw, font = ImageDraw.Draw(page), ImageFont.load_default(16)
    at = 0
    for index, cell in enumerate(cells):
        size = cell["width"], cell["height"]
        picture = Image.frombytes("L", size, raw[at : at + size[0] * size[1]])
        at += size[0] * size[1]
        picture.thumbnail((wide - 8, high))
        x, y = index % columns * wide, index // columns * (high + room)
        page.paste(picture, (x, y))
        draw.text((x + 2, y + high + 1), f"{cell['id']}  {cell['move']}", "red" if cell["odd"] else "black", font)
    page.save(target)


def solve(start: str, text: str, skip: str, unwritten: str, notation: str | None) -> None:
    """Turns a sheet that went wrong, or whose sender missed a mistake, into a right one, once someone has read it."""
    path = find_incoming(start)
    sheet, photo = read(path)
    looked = path.with_suffix(".cells.json")
    if not looked.exists():
        raise SystemExit("Run 'review' first, and look at the pictures.")
    grid = json.loads(looked.read_text(encoding="utf8"))["grid"]
    if grid is None:
        raise SystemExit("The app finds no grid on this sheet, so it cannot be used yet.")
    words = [move for move in re.sub(r"\d+\.+", " ", text).split() if move not in ("*", "1-0", "0-1", "1/2-1/2")]
    moves = [word.strip("()") for word in words]
    skipped = {cell for cell in skip.split(",") if cell}
    forgotten = {cell for cell in unwritten.split(",") if cell}
    # The next move goes in the next cell, except where someone skipped one, or forgot to write.
    cells: dict[str, int] = {}
    index = 0
    for ply, word in enumerate(words):
        if word.startswith("("):
            continue
        while f"{index // 2 + 1}{'wb'[index % 2]}" in skipped:
            index += 1
        cell = f"{index // 2 + 1}{'wb'[index % 2]}"
        if cell not in forgotten:
            cells[cell] = ply
        index += 1
    if len(cells) != sum(not word.startswith("(") for word in words) - len(forgotten):
        raise SystemExit("--unwritten names cells after the end of the game, or that are skipped.")
    # Fitting a grid again moves it a little, so one that someone has checked stays.
    place = {} if sheet.get("result", "right") == "right" else grid
    solved = {**sheet, **place, "result": "right", "moves": moves, "cells": cells, "unlike": []}
    solved["notation"] = notation or sheet["notation"]
    path.write_bytes(json.dumps(solved).encode() + b"\n" + photo)
    looked.unlink()
    print(f"{len(moves)} moves. Now 'review' again: each cell has to say the move below it.")


def pgn_tags(sheet: dict) -> str:
    """What the sender said about the game. Names are only there if someone confirmed that both players allow it."""
    game, names = sheet.get("game", {}), sheet.get("names", {})
    tags = {
        "Event": game.get("event"),
        "Date": game.get("date", "").replace("-", "."),
        "White": names.get("white"),
        "Black": names.get("black"),
        "Result": game.get("result", "*").replace("*", ""),
    }
    quoted = {tag: value.replace("\\", "\\\\").replace('"', '\\"') for tag, value in tags.items() if value}
    lines = "".join(f'[{tag} "{value}"]\n' for tag, value in quoted.items())
    return lines and lines + "\n"


def add(start: str, use: str, writer: str | None, written: str, leave_out: str) -> None:
    path = find_incoming(start)
    sheet, photo = read(path)
    record = read_record()
    sheets = record["sheets"]
    if sheet.get("result") == "wrong":
        raise SystemExit("The app got this one wrong. First 'solve' it with the moves really played.")
    if sheet["version"] < PUBLIC_SINCE:
        raise SystemExit("The writer did not agree that this sheet becomes public.")
    if any(own.get("id") == sheet["id"] for own in sheets.values()):
        raise SystemExit("This sheet was added before.")
    looked = path.with_suffix(".cells.json")
    if not looked.exists():
        raise SystemExit("Run 'review' first, and look at the pictures.")
    if problem := json.loads(looked.read_text(encoding="utf8"))["problem"]:
        raise SystemExit(problem)
    writer = writer or sheet["writer"]
    if writer is None:
        raise SystemExit("Someone else wrote this sheet. Give that person a code with --writer, the same each time.")
    for number, own in sheets.items():
        if own["writer"] == writer and own["use"] not in (use, "none"):
            raise SystemExit(f"This writer's sheet {number} is for '{own['use']}', so this one has to be as well.")

    moves = sheet["moves"]
    corrected = dict(item.split("=", 1) for item in written.split(",") if item)
    without = {item for item in leave_out.split(",") if item}
    if unknown := (corrected.keys() | without) - sheet["cells"].keys():
        raise SystemExit(f"No such cells on this sheet: {', '.join(sorted(unknown))}")
    if use == "test" and corrected:
        raise SystemExit("--written is for training. A test needs the moves really played, so leave such cells as they are.")
    cells = {cell: ply for cell, ply in sheet["cells"].items() if cell not in without}

    number = max(map(int, sheets), default=0) + 1
    target = SHEETS / f"sheet-{number}"
    # `box` is where this picture was in the first photo.
    notes: dict = {"box": sheet["box"], "grid": {"form": sheet["form"], "corners": sheet["corners"]}}
    if use == "test":
        plies = {f"{ply // 2 + 1}{'wb'[ply % 2]}": ply for ply in range(len(moves))}
        names = list(plies)
        notes["notation"] = sheet["notation"]
        notes["moved"] = {cell: names[ply] for cell, ply in cells.items() if plies.get(cell) != ply}
        notes["skip"] = {cell: "Not clear, or no move of the game" for cell in plies if cell not in cells}
        rows = [f"{ply // 2 + 1}. {' '.join(moves[ply : ply + 2])}" for ply in range(0, len(moves), 2)]
        text = pgn_tags(sheet) + " ".join([*rows, sheet.get("game", {}).get("result", "*")]) + "\n"
        target.with_suffix(".pgn").write_text(text, encoding="utf8", newline="\n")
        write_json(target.with_suffix(".json"), notes)
    else:
        notes["written"] = {cell: corrected.get(cell, moves[ply]) for cell, ply in cells.items()}
        write_json(target.with_suffix(".train.json"), notes)
    if sheet.get("feedback"):
        # Private: only .pgn and .json are copied below.
        target.with_suffix(".feedback.txt").write_text(sheet["feedback"], encoding="utf8", newline="\n")
    target.with_suffix(".jpg").write_bytes(photo)
    in_its_place(photo, sheet["box"]).save(target.with_suffix(".pgm"))

    PUBLIC.mkdir(exist_ok=True)
    for made in SHEETS.glob(f"sheet-{number}.*"):
        if made.suffix in (".pgn", ".json"):
            shutil.copyfile(made, PUBLIC / made.name)
    # Saved anew, so that nothing hidden in the file, such as a place, is published.
    Image.open(io.BytesIO(photo)).convert("RGB").save(PUBLIC / f"sheet-{number}.jpg", quality=88)

    sheets[str(number)] = {
        "use": use,
        "form": sheet["form"] if isinstance(sheet["form"], str) else "other",
        "writer": writer,
        "verified": f"whoever sent it, {sheet['savedOn']}, and looked at on {date.today()}",
        "permission": f"{sheet['permission']}, to publish",
        "id": sheet["id"],
    }
    write_record(record)
    forget_incoming(path.stem)
    print(f"Added as sheet {number}, to {use}.")


def status() -> None:
    print(len(list(INCOMING.glob("*.scoresheet"))), "sheets waiting to be looked at")
    sheets = read_record()["sheets"]
    for use in ("test", "train"):
        own = {number: sheet for number, sheet in sheets.items() if sheet["use"] == use}
        writers = {sheet["writer"] for sheet in own.values() if sheet["writer"]}
        print(f"{use}: {len(own)} sheets ({', '.join(own)}), {len(writers)} writers known by a code")
    if RESULTS.exists():
        last = json.loads(RESULTS.read_text(encoding="utf8"))[-1]
        print(f"last result, {last['date']}: {last['corrections']} corrections in {last['moves']} moves")


# --- Measuring and training


def measure(reader: Path) -> dict[str, dict]:
    """Each test sheet: its moves, and how many a careful user has to correct."""
    folder = RUNS / "measured"
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    npm_measure("games-", READER="model", MODEL=str(reader), RESULTS=str(folder))
    found: dict[str, dict] = {}
    for path in folder.glob("*.json"):
        found |= json.loads(path.read_text(encoding="utf8"))
    return dict(sorted(found.items(), key=lambda item: int(item[0])))


def total(results: dict[str, dict], key: str) -> int:
    return sum(own[key] for own in results.values())


def show(columns: dict[str, dict[str, dict]]) -> None:
    writers = {number: own["writer"] for number, own in read_record()["sheets"].items()}
    print(f"\n{'sheet':8}{'moves':>7}" + "".join(f"{name:>13}" for name in columns) + "   writer")
    first = next(iter(columns.values()))
    for number, own in first.items():
        counts = "".join(f"{column[number]['corrections']:>13}" for column in columns.values())
        print(f"{number:8}{own['moves']:>7}{counts}   {(writers[number] or 'not recorded')[:12]}")
    print(f"{'all':8}{total(first, 'moves'):>7}" + "".join(f"{total(own, 'corrections'):>13}" for own in columns.values()))


def save_result(results: dict[str, dict], change: str) -> None:
    """For measure/results.json, which shows over time whether the reader gets better."""
    history = json.loads(RESULTS.read_text(encoding="utf8")) if RESULTS.exists() else []
    trained = [number for number, own in read_record()["sheets"].items() if own["use"] == "train"]
    history.append(
        {
            "date": str(date.today()),
            "change": change,
            "moves": total(results, "moves"),
            "corrections": total(results, "corrections"),
            "corrections by sheet": {number: own["corrections"] for number, own in results.items()},
            "own sheets trained on": trained,
        }
    )
    write_json(RESULTS, history)


def run_python(script: str, *options: str) -> None:
    if subprocess.run([sys.executable, str(ROOT / "training" / script), *options], cwd=ROOT).returncode != 0:
        raise SystemExit(f"{script} failed. The app still has its old reader.")


def train(everything: bool, epochs: int | None) -> None:
    print("Measuring the present reader.", flush=True)
    before = measure(READER)
    npm_measure("training-cells")
    options = ["--out", "new.pt"] + ([] if everything else ["--polish"])
    run_python("train.py", *options, *(["--epochs", str(epochs)] if epochs else []))
    run_python("export.py", str(RUNS / "new.pt"), str(RUNS / "new.onnx"))
    print("Measuring the new one.", flush=True)
    after = measure(RUNS / "new.onnx")
    write_json(RUNS / "compared.json", {"before": before, "after": after})
    print("\nCorrections that a careful user has to make:")
    show({"present": before, "new": after})
    better = total(before, "corrections") - total(after, "corrections")
    if 0 < better <= CHANCE:
        print(f"\nThe new reader needs {better} fewer, which may be chance. Accept it only if it learned from new sheets.")
    elif better > 0:
        print(f"\nThe new reader needs {better} fewer. Look for sheets that got worse, then 'accept' it.")
    else:
        print("\nThe new reader is NOT better. Leave it, unless you know why. The app still has the present one.")


def accept() -> None:
    new = RUNS / "new.pt"
    if not new.exists():
        raise SystemExit("There is no new reader. Run 'train' first.")
    after = json.loads((RUNS / "compared.json").read_text(encoding="utf8"))["after"]
    tested = {number for number, own in read_record()["sheets"].items() if own["use"] == "test"}
    if set(after) != tested:
        raise SystemExit("The test sheets have changed since. Run 'train' again.")
    old = RUNS / f"before-{date.today()}"
    if not old.with_suffix(".pt").exists():
        shutil.copyfile(RUNS / "reader.pt", old.with_suffix(".pt"))
        shutil.copyfile(READER, old.with_suffix(".onnx"))
    new.replace(RUNS / "reader.pt")
    (RUNS / "new.onnx").replace(READER)
    run_python("pairs.py")
    save_result(after, "New reader")
    print(f"The app has the new reader. The old one is kept as training/runs/{old.name}.onnx and .pt.")


def main() -> None:
    # People can type any character, and not every terminal can show it.
    sys.stdout.reconfigure(errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("remember", "collect", "review", "changes", "accept", "status", "feedback"):
        commands.add_parser(name)
    adding = commands.add_parser("add")
    adding.add_argument("id", help="its first letters are enough")
    adding.add_argument("--use", choices=["test", "train"], required=True)
    adding.add_argument("--writer", help="a code for whoever wrote it; never a name")
    adding.add_argument("--written", default="", help="for training, what is really there: 12w=cd5,14b=Nd7")
    adding.add_argument("--leave-out", default="", help="cells that are not clear: 7b,9w")
    solving = commands.add_parser("solve")
    solving.add_argument("id")
    solving.add_argument("--moves", required=True, help='the whole game: "1. e4 e5 2. Nf3". In brackets if the sheet has no row for it: "(e6)"')
    solving.add_argument("--skip", default="", help="cells left empty, or crossed out: 12b,20w")
    solving.add_argument("--unwritten", default="", help="empty cells whose move was played all the same: 29w")
    solving.add_argument("--notation", choices=["algebraic", "descriptive"], help="if the app took it for the other")
    commands.add_parser("drop").add_argument("id")
    measuring = commands.add_parser("measure")
    measuring.add_argument("--save", metavar="WHY", help="add the result to measure/results.json")
    training = commands.add_parser("train")
    training.add_argument("--everything", action="store_true", help="from the start: over an hour instead of half an hour")
    training.add_argument("--epochs", type=int, help="fewer, only to try the steps")
    options = parser.parse_args()

    match options.command:
        case "remember":
            remember()
        case "collect":
            collect()
        case "review":
            review()
        case "changes":
            changes()
        case "add":
            add(options.id, options.use, options.writer, options.written, options.leave_out)
        case "solve":
            solve(options.id, options.moves, options.skip, options.unwritten, options.notation)
        case "drop":
            stem = find_incoming(options.id).stem
            forget_incoming(stem)
            print(f"{stem} is deleted.")
        case "measure":
            results = measure(READER)
            show({"corrections": results})
            if options.save:
                save_result(results, options.save)
        case "train":
            train(options.everything, options.epochs)
        case "accept":
            accept()
        case "status":
            status()
        case "feedback":
            feedback()


if __name__ == "__main__":
    main()
