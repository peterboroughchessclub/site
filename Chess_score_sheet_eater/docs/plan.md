# Staged plan

Each stage ends with something that runs, is tested, and answers a question.

| Stage | Builds | Question it answers | State |
| --- | --- | --- | --- |
| 1 | Layout, board, PGN | How does React differ from Vue in practice? | **Done** |
| 2 | Stockfish in a worker | Can a native engine run in a tab without freezing it? | **Done** |
| 3 | Photo capture and correction | Can we reliably cut a scoresheet into move cells? | **Done** |
| 4 | Recogniser interface, accuracy measurement, Tesseract baseline | How bad is general OCR, in numbers? | **Done** |
| 5 | Beam-search reconstruction | How much can chess rules make up for poor reading? | **Done** |
| 6 | Handwriting model through ONNX | Is a specialist model good enough, and small enough? | **Done** |
| 7 | Two sheets, storage, offline, sharing | Does it hold together as a product? | **Done** |

## Changes I suggest to the brief

**Keep collecting scoresheets.** Stages 3 to 6 all need real photos with the correct moves
known, and nothing can be measured without them. About 20 sheets from several writers, each with
its PGN, is enough to begin. The app can already produce those PGNs. Keep some aside and never
tune against them.

**Build Stage 5 against simulated errors first.** The reconstruction engine needs scores, not
images. Taking a real game and corrupting it (confusing `e`/`c`, `5`/`S`, `B`/`8`; dropping a
move; repeating a move number) tests it thoroughly with the answer known. It also shows how accurate
the recogniser must be *before* we invest in one.

**Treat Stage 4 as measurement, not a feature.** Tesseract does not support handwriting (see
[technology.md](technology.md)). The lasting output is the recogniser interface and the
accuracy test, which Stage 6 reuses.

## Stage 2: what we learned

The engine runs in a worker beside the board, with an evaluation bar, a best-move arrow, one to
five lines, and a choice of depth or time. Everything on the "done when" list was met:

- Stepping rapidly through a game never shows a stale evaluation (tested on the real engine).
- The page stays smooth during analysis.
- Leaving the board ends the worker.
- A failed load shows a message and a way to retry.

Measurements and the reasoning behind the design are in [architecture.md](architecture.md).

Not built yet: marking blunders, mistakes and critical positions across a whole game, and
branching variations.

## Stage 3: what we learned

The Scan screen takes a photo or a file and shows every move as a numbered crop, beside the photo with
the grid drawn on it. The "done when" list was met:

- All three real sheets give 60 correctly numbered rows with **no** adjustment by hand. Every written
  cell was told apart from every blank one.
- A photo takes under 3 seconds in the browser, including loading OpenCV the first time.
- The page stays responsive, with one pause of about 0.15 seconds as the results are drawn.
- Corners can be dragged or moved with the arrow keys, and then snap to the printed lines.

What surprised us:
- Finding the lines was easy. Knowing *which* line was hard, because all rows look alike.
- One brightness limit cannot separate ink from paper on every sheet: the faintest pen is close to the
  darkest printed artwork. Each sheet now sets its own limit.
- **Three sheets are too few to trust.** The settings were chosen while looking at these same photos.
  New photos are the real test.

Not checked: the camera button and finger dragging on a real phone.

## What the first three real scoresheets tell us

**Helpful for Stage 3**
- All three use the same grid: three blocks of 20 rows, with solid ruled lines. Looking for a known
  grid is much easier than discovering an unknown one.

**Difficult for Stage 3**
- Faint decorative artwork is printed behind the moves, darkest around the first rows.
- There are strong shadows, curled paper, a thumb over some cells, and one sheet with its left edge
  outside the photo. The code must cope with missing cells.
- The photos are stored sideways with a rotation tag, which has to be respected.

**Important for Stages 4 and 5**
- **People do not write standard notation.** These sheets contain `cd` for cxd5, `ef` marked e.p.,
  lower-case `k` for the king, `0-0`, `ch` and `++`. Each legal move must therefore be scored
  against *all the ways someone might write it*, not only its official spelling.
- **Correct reading is not always enough.** One clearly written game has 8... Ng4 when either
  black knight could go there. Only later moves can settle it, which is exactly what the beam
  search is for.
- There are crossings-out, overwritten moves, and an arrow showing that entries were swapped.
- The handwriting ranges from very clear to very hard. Accuracy should be reported per
  sheet, because an average would hide this.

## A fourth sheet: another form, another notation

This form has two blocks of 27 moves, time columns between White and Black, open sides, and the
numbers outside the lines. The scanner could not read it at first, although the line detection worked
well. **It is now supported:** forms are descriptions in `layout.ts`, and the scanner chooses the one
that fits. All 84 written cells were found, with no adjustment by hand.

The moves are in **descriptive notation** (`P-Q4`, `N-KB3`), where squares are named from each
player's own side. So "all the ways someone might write a move" includes a second notation.
Matching a human reading of the sheet against the legal moves gave one definite move at 82 of 83
turns. The exception is 35... P-R3, where either rook's pawn could go and no later move settles it.
The app must be able to show such a tie instead of hiding it.

## Stage 4: what we learned

`npm run measure` compares a recogniser with the correct moves of the four sheets, 300 cells in all.
For each cell it is given the correct position and scores every legal move. Tesseract's best setup, on
28 December 2026:

| Sheet | Cells | Correct move first | In the first three | Guessing: first | Guessing: first three |
| --- | --- | --- | --- | --- | --- |
| 1, clear writing | 31 | 59% | 72% | 8% | 19% |
| 2, hard writing | 94 | 21% | 45% | 7% | 20% |
| 3, faint and shaded | 92 | 23% | 46% | 6% | 17% |
| 4, clear, descriptive | 83 | 60% | 78% | 6% | 12% |
| **All** | **300** | **36%** | **57%** | 6% | 17% |

- **As a reader, Tesseract fails:** only 22 of 300 cells were read without a mistake. On sheets 2 and 3
  it often returned nothing at all.
- **Scoring legal moves rescues a surprising amount.** The same poor text picks the right move 36% of
  the time, because `NFG` is a bad reading of Nf6 but a worse one of anything else.
- **Cutting away the ruled lines mattered most:** 20% to 36%. Limiting the alphabet to chess characters
  added almost nothing.
- **The notation can be detected.** On all four sheets the right notation scored better overall.

Read these numbers with care. Each cell was given the correct position, which a real scan does not
have, so they are an upper limit for judging one cell at a time. The answers came from one careful reading
by eye, confirmed by the rules of chess but not yet by the players. The crops were developed on
these same sheets.

### What the answers revealed
Working out the correct moves was itself a trial of Stage 5. A rough, partly wrong reading by eye was
given to a small beam search, and the legal moves settled each sheet into a complete game. It also showed
what people really do:

- **They write the wrong move.** Four cells are legible but impossible, such as Qc3 when the king is in double
  check. Stage 5 must allow an entry to be wrong at a price, and never insist on it.
- **They use the wrong cell.** Sheet 2 has moves 2 to 10 in the wrong columns, with two moves in one
  cell and one move written twice. Stage 5 cannot assume that cell 12 is move 12.
- **They miss moves out.** Sheet 3 has no 48th move for White, but one for Black.
- **They stop writing moves.** Sheet 4 ends with "Resigns".

## Stage 5: what we learned

The search reads the sheet as one game. On text from a fairly good reader it repairs nearly everything;
on Tesseract's text it can only do so much. `npm run measure` plays the part of a careful user, who
corrects the first wrong move, lets the search run again, and repeats until the game is right:

| Sheet | Moves | Right at once | Corrections needed | Rated over 90% sure | Of those, right |
| --- | --- | --- | --- | --- | --- |
| 1, clear writing | 32 | 13% | 11 | 72% | 83% |
| 2, hard writing | 97 | 3% | 77 | 44% | 30% |
| 3, faint and shaded | 94 | 5% | 69 | 47% | 36% |
| 4, clear, descriptive | 83 | 28% | 24 | 66% | 85% |

The same on two famous games (78 moves) with simulated mistakes:

| Characters misread | Right at once | Corrections needed | Rated over 90% sure | Of those, right |
| --- | --- | --- | --- | --- |
| 5% | 96% | 2 | 83% | 100% |
| 10% | 88% | 5 | 85% | 100% |
| 20% | 86% | 6 | 77% | 100% |
| 30% | 55% | 19 | 74% | 83% |

- **This gives Stage 6 its target:** a reader that gets 4 characters in 5 right is enough.
- **"Right at once" looks worse than it is.** One early mistake puts every later move in doubt, and one
  correction often repairs many. The number of corrections is what the user feels.
- **Sheets 2 and 3 are not usable yet.** The app warns about them, but its confidence is also wrong
  there, because the text is almost random.
- **The notation was detected correctly on all four sheets.** Sheet 2's moves in the wrong columns are
  handled in principle, because a cell's position on the sheet is not taken as its move number.

### Mistakes on the way
- **False certainty.** The first version was over 90% sure of 82 moves on sheet 2, with 3 right. After a
  long search all surviving games share the same early moves, so those looked unanimous. Now only the
  next few cells may speak for a move, and its probability assumes that the moves before it are right.
- **Error costs that did not add up.** They are probabilities, so an added stray character must cost more
  than a lost one: it could have been any character.
- **chess.js was too slow.** Describing the moves of one position takes 0.9 ms, and a search needs tens of
  thousands of positions. `position.ts` is a small, fast generator, checked against chess.js and against
  published move counts.

The share of nonsense in the text (`OCR_GARBLED`) was estimated on these same four sheets, so the real
sheets flatter it slightly. More sheets would settle that.

## Stage 6: what we learned

The app now has its own handwriting model, trained on other people's scoresheets. Three more sheets were
added, so there are seven, and none of them was used in training. Corrections needed until every move is
right, on 28 December 2026:

| Sheet | Moves | Tesseract | Our model | Rated over 90% sure | Of those, right |
| --- | --- | --- | --- | --- | --- |
| 1, clear writing | 32 | 11 | **0** | 94% | 100% |
| 2, hard writing | 97 | 77 | **7** | 85% | 96% |
| 3, faint and shaded | 94 | 69 | **6** | 80% | 100% |
| 4, clear, descriptive | 83 | 24 | **2** | 82% | 100% |
| 5, clear, block cut off by the photo | 68 | 45 | **0** | 96% | 100% |
| 6, curled, artwork behind the grid | 61 | 45 | **3** | 82% | 96% |
| 7, slanted writing | 93 | 81 | **11** | 76% | 94% |
| **All** | **528** | **352** | **29** | | |

- **The model alone is not that good.** It reads 58% of the cells without a mistake (297 of 512). Chess does the
  rest: given the right position, the correct move comes first 90% of the time, and in the first three 98%.
- **On the training data's own kind of sheet** it gets 90.5% of characters and 76% of whole moves right, on
  games kept aside. The data's authors report 94% and 88% with a larger network.
- **Descriptive notation works without any descriptive training data.** Characters cut from algebraic
  moves were put together as `P-KB4`, with a drawn `P`.
- **Confidence can be trusted.** At least 94% of the moves rated over 90% sure are right, on every sheet.

### Mistakes on the way
- **Labels on the wrong pictures.** Pages one row off, a wrong column position and trimmed letters gave
  no error; the network just learnt nothing. Looking at its inputs showed all three.
- **CTC would not start.** It must discover by itself where each character is. A rough hint for three
  rounds (characters are spread evenly) did in four minutes what ten had not.
- **The scanner failed on two of the three new photos.** A block may be cut off or joined to another by
  artwork, and curled paper bends all columns together. Both are fixed and tested.

### Read these numbers with care
Seven sheets are few. The answers were read by eye and checked by the rules of chess, not by the players.
Sixteen cells that hold something impossible are left out where single cells are judged. The scale and the
trust in the model (`ink-reading.ts`) are reasoned values, not tuned on these sheets.

### Known gaps
- Long tails of letters can make the empty cells after the last move look written, which adds moves at the end.
  (Mostly solved in Stage 7.)
- The licence of the training data must be settled before the model is published. See
  [training/README.md](../training/README.md).

## Stage 7: what we learned

A game now goes from one or two photos to a saved game with live analysis, without a connection. The
"done when" was checked in the finished build at phone size with the web server switched off: photo tools,
handwriting model, search and Stockfish all ran. **It has not been tried on a real phone.**

### Two sheets
Your seven sheets are all of different games. But the training data has games recorded by both players, and
nine of those pairs were never trained on and have moves we can be sure of. Corrections needed:

| 563 moves | Corrections | Right at once | Rated over 90% sure | Of those, right |
| --- | --- | --- | --- | --- |
| The first sheet alone | 9 | 98% | 94% | 99% |
| The second sheet alone | 22 | 87% | 88% | 99% |
| **Both together** | **5** | **99%** | **98%** | **100%** |

- **It helps most when one sheet is hard to read.** Now and then a poor second sheet costs a correction
  that the better one alone did not need (2 of the 9 pairs).
- **These sheets are easier than yours**: they are the same printed form as in training. Expect the same
  direction, not the same numbers.
- **A wrong photo is easy to notice.** Sheets of one game disagree by at most 0.2, sheets of different games by
  at least 7.9. The app warns from 2.

### The end of a game
A cell that the model finds empty now counts as empty. That removed the made-up moves after the end of
sheet 6. Sheet 7 still gets two, so the review also has "The game ended before this". The corrections on the
seven sheets did not change: 29 of 528.

### Afterwards: no buttons between photo and board
The first version asked for "Read the moves" and then "Open on board". Neither was a real decision, so both
are gone. See [architecture.md](architecture.md#from-photo-to-board-without-a-button).

### Afterwards: later moves and Stockfish settle doubts
The app asked whether a move was e6 or c6, although only e6 allowed the moves that followed. The percentage
looked just six cells ahead. Now the whole game counts, and Stockfish weighs the choices that stay open.

| Your seven sheets, 528 moves | Corrections | Right moves asked about needlessly |
| --- | --- | --- |
| Before | 29 | 74 |
| **After** | **23** | **49** |

By sheet, the corrections are now 0, 7, 3, 1, 0, 3 and 9.

- **On the nine pairs of held-out games** the corrections hardly changed: 9, 23 and 5, against 9, 22 and 5. More
  moves are rated over 90% sure (96%, 93% and 99%), and 97% to 100% of those are right. So fewer questions is the
  safe claim. Fewer corrections was seen only on the seven sheets that the settings were chosen on.
- **Engine opinion everywhere did harm.** Used on every doubt, it overruled moves that the rest of the game had
  proved. It helps only where the choice is open.
- **A cell that is misread with confidence is still not questioned.** In the browser, Black's move 16 on sheet 6 is
  read as Qh8 and not marked, though it was probably Qh5. The measurements use a slightly different copy of the photo
  and do mark it.
- **Real moves do lose games.** Among the doubtful moves, those really played gave away up to 49% of the
  winning chances. That is why a blunder stays possible.

### Afterwards: castling
A clearly written 0-0 was read as Qe1. Castling is only one move in forty, so the model had seen few
examples, nearly all alike, and preferred castling over Qe1 by almost nothing. It now practises on the 281 real
ones more often, and on drawn ones in many styles. The search also uses castling to judge earlier king moves.

| | Before | After |
| --- | --- | --- |
| Castling cells of unseen games read fully right (50) | 74% | 82% |
| All moves of unseen games read fully right | 76.2% | 75.5% |
| Corrections on your seven sheets | 23 | 23 |
| Moves of sheet 3 right at once | 38% | 99% |
| Corrections on 18 held-out sheets, one at a time | 32 | 25 |
| The same games with both sheets together | 5 | 5 |

The last three rows compare the two models, both with the new search. By sheet, the corrections are now 0, 8, 1,
1, 0, 4 and 9: sheet 3 gained two, and sheets 2 and 6 lost one each.

### Afterwards: evidence that was thrown away
On sheet 1 the app asked whether 1...e5 was e5 or e6 (58% to 42%), although White's Nxe5 needs a pawn there. The
model reads that cell as "eQ". The rest of the game had settled it, 500 to 1, but the comparison of rivals gave up
everything when it lost track of the best game near the end. Now what it had learnt up to there counts.

Right moves marked as doubtful on the seven sheets went from 50 to 42, and corrections from 23 to 24 (sheet 4 needs one
more). The held-out games did not change.

### Afterwards: printed patterns
The reader misread a clear e4 and e5 on sheet 1 as "eN" and "eQ". With the form's printed lines erased, both were
read perfectly, and changing their size did not help. Erasing whatever is pale would also erase pencil, so
the reader learned to look past patterns instead: a third of its training pictures now have lines, waves and grey
shapes drawn behind the writing. It also learned from 61 clear cells of two new sheets (9 and 10).

| | Before | After |
| --- | --- | --- |
| Moves of unseen games read fully right, with a pattern drawn behind them | 64.4% | 74.7% |
| The same without a pattern | 75.5% | 76.5% |
| Cells of your seven sheets read without a mistake, before any chess knowledge | 286 of 512 | 317 of 512 |
| Right moves asked about needlessly on the seven sheets | 42 | 32 |
| Corrections on the seven sheets | 24 | 24 |
| Corrections on 18 held-out sheets, one at a time | 25 | 27 |

- **Your own cells alone changed little**: 313 with the patterns only, 315 with the cells added, 317 for the average of
  those two models. 61 cells are few beside 11,700. More sheets should show more.
- Corrections did not improve. What is left is mostly unclear or wrong writing on sheets 2 and 7.
- **Sheet 9 also showed a fault in the search.** Its last move is number 24, but stray marks at 27 and 40 counted as
  written, so every empty cell in between became an invented move. Now, after six or more empty cells, the game
  only goes on if more cells are written there than were left out. The measurements above did not change.
- Sheet 8 is a third printed form, which the app did not know then. It finds its grid now, see architecture.md, 11.

### Afterwards: one game on every screen, and the players' names
**Scan and Board disagreed.** The app kept one scan, and the Scan screen always showed that one, whatever game was on
the board. Now each game keeps its own photos, and the Scan screen shows those of the game on the board. If it has
none, the screen says so, and a photo starts a new game.

**Names are read from the header.** The app recognises four printed headers by their labels. The names were found on all
nine sheets it was tried on. The third form (sheet 8) was not known yet.

| 16 names on eight sheets | Right | Wrong | Left empty |
| --- | --- | --- | --- |
| Tesseract, which was already installed | 0 | | |
| TrOCR, a general handwriting model, by itself | 3 | 2 | 11 |
| TrOCR, choosing among names from earlier games | 13 | 1 | 2 |

- **Names used before make the difference.** The app asks the model how well each known name fits the ink, as it does with
  legal moves. In this test every name was known, and the limits were chosen on these same sheets, so expect less on
  new ones.
- A name that was read is marked until someone confirms or changes it. Unconfirmed names are not used for later sheets.

### Afterwards: verified sheets, and a second opinion
**A record of what each sheet is for.** `measure/sheets.json` lists every photo as "test", "train" or "none". The
measurements and the training follow it, and refuse to run if a sheet is missing or if one writer is used for both.
The photos stay out of git. **Most of the first ten
sheets were written by one person**, on both sides of that division. So the figures in this plan are probably better than what other
people will see. Sheets by other writers, used only for testing, will show the real figure.

**"Send this sheet"** (at first "Save as verified sheet") is below the moves, and also for sheets that went wrong. It keeps only the grid, so names, date and
surroundings are gone, and asks who wrote the sheet. Permission is a box of its own, for saving
as well as sending, and has to be ticked again if the writer changes. The service refuses a sheet without it. On all nine readable sheets no name
was left, and 1 of 1,068 cells changed between written and empty.

**"Check with my AI"** makes a picture of the moves in doubt and a question to go with it. The user takes both to Claude,
ChatGPT or another AI, and pastes the answer. How well any AI reads these moves has not been measured.

**An upload service** (`server`) is online since 29 December 2026. People who send a sheet agree that
it becomes public. [updating-the-reader.md](updating-the-reader.md) says how those sheets make the reader better.

### Afterwards: part of the club's website
The app moved to the folder `Chess_score_sheet_eater` in the website's repository, and is published with it. It has its own
tests and dependencies. Each screen also gets a page of its own in the build (`offline/screens.ts`), because
GitHub Pages would answer "not found" to someone who opens `/board` directly.

### Afterwards: equal blocks, a second look, and checking without buttons
The first sheet that came in through the upload service showed what was missing: the grid was not found, and a pawn capture on g3
was read as another move.

- **The rules were there, only too faint.** Rows of fine dots now count, and the blocks agree on their columns and rows. The dotted
  form is found with 29, 29 and 22 rows on both photos of it.
- **A second look at odd moves.** Right at once, before any correction: about 455 of 528 moves, from 380.
  Corrections on the seven test sheets: 21, from 24. On 18 held-out sheets: 27, from 25, and 4 for
  the nine pairs, from 5. The engine's answers differ a little from run to run, so two more or fewer say nothing. The safe claim is that
  more moves are right at once on difficult sheets, not that fewer have to be corrected.
- **Checking starts by itself** with the first move in doubt, and the board follows after the last.
- **The board seemed empty** because hidden words of later rows made the page longer than what is on it.
- People leave out more than expected: `g3(h)` or `e5` for a pawn capture, and once a whole move.

### Afterwards: forgotten rows, and updating a shared sheet
A sheet came in on which one row, a move by each side, was never written down. A later move was clear, but illegal.

- **The app now looks for such rows** ([architecture.md](architecture.md) says how). It can show that something is missing and roughly
  where, but the moves are not on the paper. So they are a proposal, and always have to be checked.
- **A shared sheet can be updated** after a correction, and has the names only if someone ticks that everyone named agreed.
- **Captures that name the piece taken**, such as `BxB` and `NxP`, are read between moves in the usual notation. On 1,500 made-up ones, from
  letters by writers the model never saw, it read 91% entirely right. But the P in them was drawn, so real sheets have to show how well
  that letter is read.
- **Rows taken out on purpose** (`measure/forgotten-*.measure.ts`): 9 of 32 were noticed near the right place. A row whose absence leaves all later
  moves legal cannot be noticed, and on difficult sheets misread cells hide it. On six of the seven whole sheets no row was made up; on sheet 2, one was.
  Corrections on the seven sheets: 23, from 21, which is within what the engine varies. For the nine pairs: 3, from 4.

### Afterwards: three clear steps
New users did not find their way from the photo to checking and sending. Checking is now on the board itself, with the handwriting in the
list of moves; the photo and its grid have a screen of their own; and a line with three steps, photo, check and send, shows where you
are and what comes next. Grid and handwriting can both be hidden.

### Afterwards: faster again, with the same answers
On two real sheets every move and probability stayed exactly the same, and on five every cell.

- **Spellings share their beginnings.** `Nf3` and `Nfd2` start with the same two letters, so the sum for those is worked out once
  (`spellingChances`). Trying other moves for one place became up to five times as fast.
- **The search leaves out what can no longer win**: ink only ever lowers a score, so a game that is too far behind is not continued.
- **The grid is lined up with plain loops** over the pixels: a fifth to a third less time for most photos.
- What remains is mostly OpenCV and the handwriting model, which are WebAssembly already, and the rules of chess.

### Afterwards: details of the game, and comments
People can fill in the competition, date and result when they send a sheet. These go in the PGN and the list of games, and are shared with
the sheet; permission is asked for exactly what is filled in. They can also say what went wrong. That is for improving the app only: it
stays private, and `update.py review` and `feedback` show it.

### Not built
- Marking blunders and critical moments across a whole game, and side variations. Stockfish analyses one
  position at a time.
- Copying games between devices, or backing them all up at once.

## After Stage 7

1. Try it on a real phone: camera, dragging corners, memory, speed.
2. Whole-game analysis.
3. Settle the licence of the model that reads names, or find another. Until then the published app is without it.
   (Permission for the training data was reported on 29 December 2026.)
4. More sheets, above all pairs of your own.

### Afterwards: the first shared sheets become test sheets
Sheets 11 and 12 came through the app. On sheet 11 a row was never written, and the app had hidden that by misreading an earlier, clear move.

- **It now believes such a clear cell for a trial**, and looks whether a forgotten row explains the rest ([architecture.md](architecture.md)).
- Corrections on the first seven sheets: 17, from 20. On sheets 11 and 12: 8, from 11. Sheet 11 was used to find the fault, so its own gain
  proves little.
- Rows taken out on purpose: 9 of 32 noticed, as before, but both moves right in 3 cases, from 1. Rows made up on whole sheets: on 2 of 7, from 1.
