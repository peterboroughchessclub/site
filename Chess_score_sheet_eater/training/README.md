# Training the handwriting reader

The app loads a small neural network, `public/reader/reader.onnx`. This folder is how it was made. None
of it is needed to run or change the app.

## Steps

You need Python 3.13. From the project folder:

```powershell
python -m venv training\.venv
training\.venv\Scripts\pip install torch numpy pillow onnx onnxruntime --extra-index-url https://download.pytorch.org/whl/cpu
```

Then get the data. Everything in `training/data` is ignored by Git.

1. Unpack `data.tar` from huggingface.co/datasets/Chesscorner/HCS_pictures into `training/data/hcs`.
2. Save `train.jsonl` from huggingface.co/datasets/Chesscorner/jsonl-chess-dataset beside it.

```powershell
training\.venv\Scripts\python training\prepare.py   # half a minute: cuts the pages into cells
training\.venv\Scripts\python training\train.py     # about an hour on six cores, no graphics card
training\.venv\Scripts\python training\export.py    # writes the model, and a fixture for the tests
training\.venv\Scripts\python training\pairs.py     # optional: games recorded by both players
npm run measure                                     # is it better on your own sheets?
```

## What each file does

- **`prepare.py`** finds the ruled lines and cuts out each move. All rows look alike, so a page can end up
  one row off, and then every label is wrong. The printed move numbers settle it: they are the same on
  every page, so pages are lined up on them.
- **`model.py`** is the network, and how a picture is prepared for it. `src/core/recognition/ink-reading.ts`
  repeats that preparation, so a change to one must be made to both.
- **`train.py`** trains it. With `--polish` it repeats only the last step, on an existing `runs/reader.pt` (about ten
  minutes), and averages the result with what it started from. Every picture is slanted, stretched, blurred and trimmed a little differently
  each time, because your pen, camera and form are not the ones in the data. One game in seven is kept
  aside to test on.
- **`measure/training-cells.measure.ts`** cuts cells from your own sheets, exactly as the app does. See below.
- **`export.py`** writes the ONNX file and checks that it gives the same answers as PyTorch.
- **`pairs.py`** saves what the model reads on ten games that both players recorded, none of them used for
  training. `npm run measure` then shows how much a second sheet helps.

**When you change something, look at the pictures.** Three mistakes made here (a wrong column position,
pages one row off, letters trimmed away) gave no error. Training simply learnt nothing. All three were
obvious as soon as a few of the network's inputs were drawn next to their labels.

## Adding your own sheets

`measure/sheets.json` says what each sheet is used for. **One writer is either for testing or for training, never both.**

From a file that the app saved ("Save as verified sheet"), or that `training/sheets.py collect` fetched:

```powershell
training\.venv\Scripts\python training\sheets.py add scoresheets\incoming\FILE.scoresheet --use test
```

This makes all the files, adds the sheet to the record, and refuses to put a writer on both sides. Look at the picture first. For
training, the moves are in `unchecked` at first, because people write `cd5` where the game says `cxd5`. Compare them
with the photo, correct them, and move them to `written`. Then go on with step 3.

By hand, for training:

1. Put the photo in `scoresheets` as `sheet-N.jpg`, and as an upright grey `sheet-N.pgm`. Add it to `measure/sheets.json`.
2. Write `sheet-N.train.json`: `{ "written": { "1w": "e4", "1b": "c6" } }`. Give the characters that are really
   there (`Ne4`, not the official `Nxe4`), and leave out every cell that is not clear. The game helps: what looks
   like Kd3 may have to be Rd3.
3. `npm run measure -- training-cells`, then `train.py --polish`, `export.py` and `pairs.py`.

A sheet used for training says nothing about how good the reader is, so it must not have a `.pgn` as well.

## The players' names

These are read by another model, TrOCR small, which was not made here. To prepare it, save three files from
huggingface.co/Xenova/trocr-small-handwritten in `training/data/trocr`: `onnx/encoder_model_quantized.onnx` as
`encoder.onnx`, `onnx/decoder_model_quantized.onnx` as `decoder.onnx`, and `tokenizer.json`. Then run
`training/names.py`. `npm run measure -- names` shows how well it reads the sheets in `scoresheets/names.json`.

**It is not published.** That copy says MIT, but Microsoft's own page for the model states none, and it was trained on
the IAM handwriting database, which has terms of its own. So git ignores `public/names`. The app reads names only where
those files are, such as on the development PC, and otherwise asks people to type them. A build made there contains
the model, so let GitHub make the published one.

## The data

The Handwritten Chess Scoresheet dataset (HCS): 211 pages from 158 games, with 13,810 labelled moves.

> O. Eicher, D. Farmer, Y. Li, N. Majid. *Handwritten Chess Scoresheet Recognition Using a Convolutional
> BiLSTM Network.* Springer, 2021, pages 245–259.

**Permission.** The authors call the data "public and free to use for researchers". The copy on Hugging Face says
CC BY 3.0, but was not uploaded by them, and the labels state no licence. The owner of this project reported on 29 December 2026 that permission was given to use it here. Keep
the written answer: it is the only proof.

Two limits come from this data:

- **It is all algebraic.** Descriptive notation (`P-K4`) is covered by cutting out single characters and
  putting them together again. No sheet has a `P`, so those are drawn.
- **It is all one printed form.** Handwriting habits also differ from place to place: a crossed 7, or a 1
  with a long upstroke, may be rare in it.
