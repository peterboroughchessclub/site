# Architecture

## The shape of it

```
 Main thread                                        Worker threads
 ┌────────────────────────────────────┐             ┌──────────────────────────┐
 │ React UI   src/app, src/features   │ postMessage │ Stockfish (WASM)  Stage 2 │
 │     │ calls            ▲ renders   │◄───────────►│ OpenCV (WASM)     Stage 3 │
 │     ▼                  │           │             │ Recogniser        Stage 4+│
 │ Core       src/core                │             └──────────────────────────┘
 │ rules, PGN, session, (Stage 5)     │
 │ reconstruction                     │             IndexedDB, Cache Storage
 └────────────────────────────────────┘             Stage 7
```

There is no backend. A static file host is enough.

**One rule holds this together: `src/core` never imports React or anything from the UI.**
ESLint enforces it (see `eslint.config.js`), and core tests run in Node with no DOM.
The reconstruction engine can therefore be tested on its own, run in a worker, or run
from a command-line script against a folder of real scoresheets.

## What exists now

| Folder | Responsibility |
| --- | --- |
| `src/core/chess` | Game model, legal moves, PGN, and the session reducer. Pure functions. |
| `src/core/engine` | Reads UCI text; formats scores and lines. Pure functions. |
| `src/core/recognition` | Ways to write each move, scoring text against them, and measuring accuracy. Pure functions. |
| `src/core/reconstruction` | The search for the most likely game. Pure functions. |
| `src/core/scoresheet` | The printed form, perspective maths, and fitting the grid. Pure functions. |
| `src/services` | `EngineClient` (the conversation with an engine) and `stockfish.ts` (how to start one) |
| `src/services/scoresheet` | `pipeline.ts` (photo to move cells, using OpenCV) and `sheet-reader.ts` (the page's side of its worker) |
| `src/services/storage.ts` | Saved games and the current scan, in IndexedDB |
| `src/workers` | One worker each for the photo, the handwriting and the search. Stockfish brings its own. |
| `offline` | The service worker, and the build step that gives it the list of files |
| `src/app` | Routes, page layout, and sharing the session and the saved games with components |
| `src/features/*` | One folder per area: `home`, `scan`, `chessboard`, `analysis`, `sharing`, `lab` |
| `public/engines` | Stockfish's own files, copied unmodified, with their licence |
| `src/components` | Small shared pieces: `Button`, `Icon`, `Notice`, `GrayCanvas` |
| `measure` | `npm run measure`: accuracy on real sheets. Development only. |
| `tests` | `core` (logic), `services` (real Stockfish and OpenCV, in Node) and `app` (the whole app through its visible labels) |

## The four kinds of code

| | What it is | Good at | Cannot do |
| --- | --- | --- | --- |
| **JavaScript / TypeScript** | The browser's language, compiled as it runs | Logic, UI, glue. Fast enough for most work | Sustained number-crunching at native speed |
| **WebAssembly** | A compact binary format compiled from C++, Rust and so on | Reusing existing native libraries; predictable numeric speed | Touch the DOM or call browser APIs directly. It goes through JavaScript |
| **Web Worker** | A second thread with its own memory | Keeping the page responsive during long work | Access the DOM, or see the page's variables |
| **Native browser API** | Features built into the browser, often GPU or OS backed | Canvas, camera, IndexedDB, WebGPU | Anything outside its fixed purpose |

Two points that are easy to miss:

- **WASM does not run in the background.** Called from the main thread, it freezes the page
  just as slow JavaScript does. The *worker* provides the responsiveness and WASM provides
  the speed. We want both, but they are separate choices.
- **WASM is not automatically faster.** Crossing between JavaScript and WASM has a cost, and
  JavaScript engines are very good. It wins on heavy inner loops and when a mature library
  already exists. Chess rules for one game do not qualify, so we use plain JavaScript.

### How they talk

`postMessage` copies data between threads (a "structured clone"). For a 12-megapixel photo,
that means copying about 48 MB of pixels. There are three ways to avoid it:

1. **Transfer** an `ArrayBuffer` or `ImageBitmap`. Ownership moves and nothing is copied,
   but the sender can no longer use it. The scoresheet worker returns its images this way.
2. **Share** memory with `SharedArrayBuffer`. This needs special HTTP headers
   (cross-origin isolation), which restricts where the app can be hosted.
3. **Send less.** The page passes the scoresheet worker the photo as a `Blob`, which is only a
   reference to the file. The worker decodes it, so the 48 MB never exists on the main thread.

## Decisions

### 1. The game is immutable data, not a chess.js object
chess.js is a class that changes in place. React decides whether to re-render by comparing
references, so changing an object in place is invisible to it. The beam search in Stage 5 also
needs thousands of candidate games sharing a common beginning, which suits immutable data.
chess.js is therefore used only inside functions in `core/chess`.

*Cost:* chess.js is rebuilt from a FEN for each question asked. That is unnoticeable for a UI,
but probably too slow for a beam search. Stage 5 will measure it.

*Known gap:* a FEN has no history, so draws by repetition are not detected.

### 2. `useReducer` and context, with no state library
There is one piece of shared state, and a handful of actions change it. Redux or Zustand would add a
dependency without removing any code. Reconsider when analysis results stream in from
Stockfish many times a second, because every context reader re-renders on every change.

### 3. The chessboard component sits behind our own
Only `ChessBoard.tsx` and the thumbnail in `GameCard.tsx` touch `react-chessboard`.
Everything else sees a position going in and a move coming out.

### 4. A new move replaces later moves, with undo
Full variation trees come with analysis. Until then, playing a different move mid-game
discards what followed, and the app offers to undo it.

### 5. One search at a time
UCI has no request ids, so nothing in the engine's output says which position it is about. This
engine build adds a trap: while searching, it queues `go` but acts on `position` immediately. So
`EngineClient` sends `stop`, waits for `bestmove`, and only then sends the next position. If the
user steps through ten moves meanwhile, only the last is analysed.

### 6. The engine client does not know what it is talking to
It is given a `connect` function that sends and receives lines of text. That one seam gives us four
engines: a worker (the app), the main thread (the Lab), a Node process running the real
WebAssembly (the integration test) and a scripted fake (the unit tests).

### 7. Loading has a time limit
If Stockfish's `.js` loads but its `.wasm` does not, the worker logs an error that never reaches the
page. The client gives up after 30 seconds, so the user gets a message and a "Try again" button.

*Known gap:* the engine is sent the position only, not the moves that led to it, so it cannot
foresee a draw by repetition of earlier positions.

### 8. Look for the grid, not the page
The usual advice is to find the sheet of paper first. In our photos its edges are cropped, curled or
covered by a hand. The three blocks of ruled lines are always clear, and nothing else in the picture
looks like them, so we find those directly. Each block then gets its own perspective correction.

### 9. Fit all the lines of a column together
Perspective correction assumes flat paper. On curled paper a row can drift by more than half its
height, and every row looks alike, so "take the nearest line" can slip by one row and misnumber every
move after it. `snap-grid.ts` instead picks the whole sequence of lines at once, charging a cost for
sudden jumps. This is dynamic programming, and Stage 5's search will use a similar idea.

**A photo taken at an angle** has much lower rows at the far end. One sheet had rows of 37 to 52 pixels. Two things went wrong, and later moves
then looked like forgotten rows:

- Where writing hid several rules, the number of rows between them was guessed from the average height. Now `find-form.ts` counts from the
  top and from the bottom, and keeps what fits best, so it knows the local height when it reaches the gap.
- Between corners placed by hand, the lines could not move far enough, and slipped. Now they may go further if that clearly finds more of them.

If the blocks do not all stand apart, because one runs off the photo or artwork joins two, the scanner starts
from one clear block and looks for its neighbours beside it. It keeps the start that leads to a complete set.

### 10. The scoresheet worker answers with Promises
UCI has no request ids, which is why `EngineClient` is complicated. The scoresheet messages are our own,
so each carries an id, and `SheetReader.open(photo)` can simply return a Promise.

### 11. Printed forms are data
`FORMS` in `layout.ts` describes each form: how many blocks and rows, where the columns are, and which
boundaries are really printed. The scanner fits every form that has the right number of blocks and
keeps the one whose lines are actually there. The user can also choose a form. 

Other forms are **worked out from the photo** (`find-form.ts`). All of them have a tall stack of evenly spaced rules, with
vertical ones between White and Black. The widest columns hold the moves. The printed numbers tell where the first move is. Where
writing hides the rules of a block, they are followed from the block beside it. A known form is preferred if it explains the lines
about as well.

**Blocks side by side are printed alike**, and that settles what one of them leaves open:

- Strokes of writing in many rows pass for a vertical rule. A block that differs from the others takes their columns.
- The rule between White and Black runs beside moves only, so it shows where the rows begin and end. At the bottom, printed words
  can pass for it, so all blocks that show it clearly must agree. Only the last block can have fewer rows.
- By hand there is one number of rows for all blocks. A block that is clearly shorter gets fewer.

Rules of fine dots are hardly darker than the paper. If the usual way finds little, the pipeline blurs along the rules, which brings
them out (`lookCloser`). On 211 photos of a form it was not made for, it found every block and row on 207.

*Tried without success:* accepting only rules at equal distances, to keep out print below the table. On curled paper real rows
differ by 20%, as much as that print does.

*Known gap:* every form must have a rule between White and Black, and moves numbered down each block. Rows that
are not marked at all have to be set by hand. The scanner looks where numbers are, but does not read them.

### 12. Save by itself, and only what cannot be worked out again
There is no Save button. `SessionProvider` stores the game whenever it changes. A famous game that you only
look at is not saved until you change it.

For a scan, the photos and your decisions are stored (confirmed moves, the grid, the notation, the end), but
not the cells or the scores. Opening the last scan again takes about five seconds, but what is stored stays
small and simple, and a better model in a later version improves old scans too. Phones often close a page
while the camera is open, so this is not a luxury.

*Known gaps:* a browser may clear the storage of a site it considers unused. The app asks it not to, but
Safari in particular deletes data after seven days without a visit, unless the app is on the home screen. Two
tabs open at once do not see each other's changes until they are reloaded.

### 13. A service worker of our own, without a library
Workbox and vite-plugin-pwa are the usual choice. Our needs fit in 80 lines: keep every file under a hash of its
contents, and answer from that store first. The first visit stores only the small files. The other 35 MB follow
when they are first used, or when the user presses "Download now".

**A new version appears only after every tab of the old one is closed**, not on a reload. That is the
browser's rule, and we keep it: an open page may still need files that the new version no longer has. It
surprises every developer once. While developing there is no service worker at all.

### Testing on real photos
`tests/services/scoresheet-photos.test.ts` checks real sheets, but only on a computer that has them.
They show people's names and handwriting, so the `scoresheets` folder is ignored by git. To add one,
save it upright and in greyscale as a binary PGM file, then add a line to the list in the test.

## Measured: worker or main thread

From the Lab screen, on the development PC in a development build on 28 December 2026. One run each,
so read these as rough sizes:

| Same WebAssembly, run in | Frames per second | Longest freeze |
| --- | --- | --- |
| Worker: search that pauses | 60 | 42 ms |
| Main thread: search that pauses | 49 | 91 ms |
| Worker: count that never pauses | 60 | 17 ms |
| **Main thread: count that never pauses** | **0** | **3,823 ms** |

The first pair surprised us. This build of Stockfish hands control back about 20 times a second, so
even on the main thread the page only stutters. That courtesy is unusual. Expect OpenCV and model
inference to behave like the last row, which is why they will get workers too.

## Recognition is scoring, not reading

The usual design is *image → text → check legality*. The brief rules that out, and there is a
stronger alternative. In any position there are only about 30 to 40 legal moves, so instead
of asking "what does this say?", ask **"how well does each legal move explain this ink?"**

```ts
interface CellReading {
  /** The log-likelihood of the ink if this had been written. */
  logLikelihood(spelling: string): number;
  /** The same if something else was written, about which nothing is known. */
  readonly unrelated: number;
}
```

A cell is read once. After that, a search can ask about any spelling without touching the picture again.
`unrelated` is what lets a cell be wrong: if every legal move fits worse than chance, the writer probably
made a mistake.

A `Candidate` is a legal move with all its spellings: `cxd5` might be written `cd`, `cd5` or `PxP`.
`notation.ts` lists them for algebraic and descriptive notation.

Some people write algebraic notation, but name the piece they take: `BxB`, `NxP`, `exP`. These are allowed on every algebraic
sheet as `unusual` spellings, at a small cost, so that they do not take cells from the usual ones. Which pawn or bishop was taken
follows from later moves, or else from the engine.

This is the P(Image | Game) term in the brief, supplied directly. It also means the search
never depends on the right answer having survived in a short list of OCR guesses. A model that
outputs per-character probabilities (a CTC model, for example) can score any candidate string from a
single pass over the image, so one inference per crop serves every branch of the search.

The app's model works exactly like that. `ink-reading.ts` adds up the probability of every way a spelling could
be spread over the picture (the CTC "forward" sum, about 40 lines) and is tested against PyTorch's own
answers. Networks are surer of themselves than they should be, so its scores are softened, and a small chance
that it is completely wrong is always kept.

OCR that returns only text fits behind the same interface: `text-score.ts` asks how many mistakes, and how likely
ones, would turn each spelling into that text. The app no longer uses it, but the comparison with Tesseract
and many tests do.

**Two languages prepare the picture.** Training does it in Python, the app in TypeScript. If they differ, nothing
fails, but reading gets worse. A change to `normalise` in `training/model.py` needs the same change in
`prepareInk`.

**The shape of a cell.** The reader learned from cells of one form, and most of the first sheets have cells 2.3 to 2.6 times as
wide as high. A cell of any shape was once made into a picture of the same size, which squeezed the writing on forms with wider cells,
of 3.3 to 4.4 times. The first sheets that people sent showed it: on those, `f3` or `Ng4` was a narrow scribble. Now such
cells get a wider picture, up to what the reader sees whole, and cells of the usual shape stay as they were. A whole column has one width.
On the two sheets that people had checked, 12 corrections became 5. On the seven test sheets, 22 became 20, and none got worse.
Stretching the usual cells as well read single cells better, but some whole games worse. Taking away the printed
numbers beside a cell did not help, when tried again with a third sheet.

**The first move.** No moves before it help to read it, and a wrong one spoils many after it. So usual first moves have a small
advantage (`FIRST_MOVES`), which a clear cell outweighs.

If two moves share a spelling, such as P-R3 for either rook's pawn, they get the same score. The
measurement counts a tie as a share of a correct answer, and never as a whole one.

### Adding a sheet to the measurement
The easiest way is a file from "Save as verified sheet": see `training/README.md`. By hand, put three files in
`scoresheets`: the photo as `sheet-11.pgm`, the moves as `sheet-11.pgn`, and `sheet-11.json` with the notation and any
unusual cells. `measure/sheets.ts` describes them. Then add the sheet to `measure/sheets.json`.

## Reconstruction is a search over whole games

`reconstruct.ts` goes through the cells in order and keeps the 120 most likely games so far (a beam
search). Each is extended with every legal move, scored by how well that move explains the cell. Games that
reach the same position are merged, since their futures are identical.

A cell may also hold the wrong move, a repeated move, a note such as "Resigns", or nothing, and a move may
be missing from the sheet. Each has a price, so it happens only when it explains the sheet better.

**The whole game settles a doubt.** At first a probability counts only the next six cells, because after a
long search all surviving games share the same early moves. A move that is still in doubt is then compared
with its rivals to the end of the sheet, each in a search of its own (`settle`). A rival drops out when
later moves are impossible after it. If one leads to a better game than the one found, the search goes back and
continues from there (`goBack`). These searches are narrow, so if one loses the best known game, it proves
nothing and the question stays.

**Castling says something about every earlier move.** A cell that reads clearly as castling means that the king and
that rook have not moved. So from the first move on, games in which it is still possible are preferred when
choosing which to keep (`castlingAfter` and `merge`). Their scores do not change, so an earlier king move can still win if
the castling cell was misread. If the app does not see the castling itself, "It says O-O" settles the cell, and also
takes back a confirmed move that would make it impossible.

**A second look at odd moves.** A beam search can drop the right game early, and then nothing in the result shows it. But a wrong
move often gives something away on the board. So `look-again.ts` goes through the game with Stockfish, and stops at moves that
are in doubt or lose much. There it compares what else the ink could say, by how well the next 16 cells fit, minus what the
blunders in them cost. A rival that does better must also do better over the whole sheet. **People blunder**, so this is one voice
among several: a clearly written blunder stays. A heavier weight for the engine made the results worse.

Stockfish looks at 5,000 positions at most, about 4 ms. That finds the same blunders as a look three times as long. The whole check
ends after 30 seconds, or 8 after a correction, and keeps what it has.

**A forgotten row** (`forgotten-row.ts`). The search can bridge one unwritten move, but not a row, because it would have to try a thousand
pairs of moves at every cell. So it is done only where a cell clearly says something that is illegal there (`clashes`). Then every
pair is tried at each place up to four rows before it, beginning with either side, and the cells after it decide. Often only one pair makes them
legal, but its place stays open: before or after a move that has nothing to do with it. Stockfish leaves out what loses at once.

- **One wrong move can hide a forgotten row.** On a sheet without 3...e6 4. Nf3, the search took a clear 1...f5 for e5, because that made
  Be7 legal. So the first cell that was not believed, although it says something legal, is believed for a trial. That game is only
  taken if a row then explains the rest clearly better.
- Many rows make the next cells legal, so up to six are tried on the whole game: often only a much later cell shows which knight had to move.
- Both moves are always marked for checking, because the sheet does not hold them.
- Up to three rows are found, one after another. Longer gaps cannot be tried out: four moves are a million combinations. The check
  then says what the cell seems to say, and the user can add missing moves on the board, one by one.

**The engine weighs what is left.** If a choice is still open, Stockfish looks briefly at the position after
each option (`weigh-moves.ts`). Throwing away a won game makes a move 20 times less likely, but never
impossible: people blunder. It has no say about moves that are clear, confirmed, or settled by the rest of the
game. Without the engine the result stands as it was.

**Corrections are a prefix.** Correcting move 9 confirms moves 1 to 8, and the search runs again with nine
known moves. This is simpler than fixing individual cells, and has two useful effects: every alternative
offered is legal at that point, and a probability has a clear meaning, "if everything before is right".

**One confidence figure, and a reason.** The percentage already combines the handwriting with the moves
before and after. A move is marked when it is below 90%, or when the handwriting looks like another move
even though the game makes this one nearly certain (`doubts.ts`). The check says which of the two it is.
The engine's opinion is part of the percentage only where the choice was open.

**Two sheets.** Each step of the search then has a cell from each, and a move must explain both. The chances are
multiplied, but each writer may have slipped, whatever the other did. The two may use different notations.
Players can be out of step, because one forgot a move. So each sheet is first read quickly by itself, and
`pair-cells.ts` lines the two results up like two versions of a text.

**Workers.** The model runs in `read.worker.ts` and the search in `reconstruct.worker.ts`. The first search
worker stays for all questions about one reading (`open-search.ts`), because the second look asks many. A busy worker cannot
hear "stop", but it can be ended from outside.

WebAssembly threads need headers that GitHub Pages cannot send, so ordinary workers share the work instead. Up to three read a part
of the cells each. Once a game is found, up to three helpers join the first search worker for the short questions: where a row may be
missing, and what else a doubtful move could be, which is asked a few moves ahead. `cores.ts` limits them to half of the
processor's cores, and to one worker on a device with little memory. The answers do not depend on how the work is shared. Two sheets of
one game have no helpers, because only the first worker knows which cells it paired.

**Where the time goes.** On a quiet desktop computer with 6 threads, a sheet of 97 moves takes about 8 seconds: 1.7 to find the grid, 1.3 to
read the handwriting, 1.6 to find the game and 3.7 for the second look. Before the changes below it took 11. When the computer is busy,
both take up to twice as long (14 and 21). The hardest test sheet went from 36 to 25.

- Positions are compared by one number instead of a text (`positionKey`), which is worked out from the one before.
- Whether a move is safe or gives check mostly follows from where the kings, pins and lines are, without trying it out.
- A move holds only numbers, and works out its names when asked (`FoundMove`).
- The second look does no search twice.
- Beginnings that differ only in their last move share the work before it (`sharedBeginning`).
- Stockfish loads during the search, and looks at the found game while the search looks for missing rows.
- Fewer positions are remembered: 12,000 instead of 60,000 is as fast, and takes some 100 MB instead of over 500.

Earlier changes: the notation is chosen by a quick score (`quickScore`), candidates are sorted only as far as needed
(`likeliestFirst`), and a board is made only when its move is followed (`FoundMove.next`).

*Tried and dropped:* ending a search early when its game falls far behind the best one. It saved next to nothing, and sometimes lost the
right game: one of the test sheets then needed another correction.

*Not done:* the search in WebAssembly. OpenCV, the model and Stockfish are WebAssembly already. The search is TypeScript, and
would have to move as a whole, with the chess rules and the notation: some 1,700 lines in a second language, with its own tools. Moving
only the rules gains little, because most of the time goes to comparing and sorting games.

## Two ways to use a camera

"Take photo" opens the phone's own camera app (`<input capture>`), which has focus, flash and full resolution.
On a computer that would only open a file chooser, so there `CameraDialog` shows the live picture with
`getUserMedia` and keeps one frame. The main pointer decides which: a finger or a mouse.

- **The camera must go off again.** It is on only while the dialog is on screen, and also stops if
  permission comes after the dialog was closed.
- **Laptop cameras are sharp enough in principle.** Sheets 1, 4, 5 and 6, shrunk to what a 1280 × 720 camera
  sees, needed 6 corrections in 244 moves, against 4 from the full photos. Real cameras also blur, and many cannot
  focus close up, which was not measured.
- **It needs https or localhost**, like offline use.

## Photo, board, send

A scan has three steps, each with an address of its own, and a line at the top shows how far you are:

1. **Photo** (`/scan`, `PhotoView.tsx`): the photo, with the grid over it if you ask for it, and where a grid is put right.
2. **Check moves** (`/board`, `ScanBoard.tsx`): the ordinary board, with the handwriting beside each move. A move in doubt is asked about
   beside that same board, and the answer can also be played on it.
3. **Send** (`/send`, `SendView.tsx`): the names, the competition, date and result (`GameFields.tsx`, also on the PGN page), a comment, and sharing the sheet. It is not in the main menu, because it means nothing without a photo.

**`ScanWorkspace.tsx` holds all three.** It stays when you go from one to another, so nothing is read twice, and reading goes on meanwhile.
A game without a photo has only `BoardPage`, to which `ScanBoard` adds its parts.

A new photo is read and searched by itself, and then the board comes with the first move in doubt. Six rules keep this from getting in the way:

- **Only a new photo takes you to the board.** While you adjust the grid the board is updated, but you stay where you are.
- **Nothing is delivered that is probably wrong as a whole**: no grid found, or two sheets of different games.
- **A reopened scan does not overwrite the board**, where you may have changed the game since
  (`Decisions.delivered`).
- **An outdated reading never counts.** While a photo or grid is changing, its search is stopped, and the board keeps the old moves until
  the new ones are there.
- **Another move on the board is a correction.** The later moves are read again from the photo, with that move
  and all before it taken as right (`useGameReading.ts`). It can be undone. Without a photo, a changed move
  simply replaces the rest.
- **Going back is immediate.** The game that was found is saved with the scan. Only the cells are cut out again after a reload.

## One game at a time, and its photos

The session holds the game that is open, and every screen shows that one. Scans are stored under the id of their game, so
the workspace asks for the photos of the open game and can never show another's. Results that arrive late (moves or
names) carry the id of their game, and the reducer ignores them if another is open by then.

Photos of a deleted game are removed when the app next starts, because a deletion can be undone until then.

## Reading names

- `core/scoresheet/headers.ts` recognises a printed header by a small picture of its labels, and knows where the names are.
  To support another header, add one there.
- `core/recognition/name-reading.ts` cleans the picture and chooses a name. `services/names/name-model.ts` runs the model,
  in a worker of its own.
- The model is 64 MB, far larger than the rest of the app. It is fetched when a name is first read, and only after the
  moves, so that a phone does not hold two models in memory at once.
- The published app is built without that model, because its licence is unclear. `vite.config.ts` looks whether the files
  are there, and `canReadNames` tells the screens. Without them, people type the names beside the handwriting.

## What may leave the device

Nothing does, unless the user presses a button for it. There are two:

- **Check with my AI** (`second-opinion.ts`, `AiCheck.tsx`). The app cannot use someone's subscription: Sign in with Claude
  only says who they are, and OpenAI offers it to selected partners (December 2026). So the user carries the question
  there and the answer back. The answer is only text from outside: it becomes a suggestion if it names a legal move,
  and nothing changes until the user accepts it.
- **Send this sheet** (`shared-sheet.ts`, `VerifiedSheet.tsx`). The photo is drawn anew, with everything outside the grid
  painted over. That also drops the hidden data of a photo, such as where it was taken. The file also says where in
  the photo the grid was: the reader scales a photo by its height, so it reads a cropped one differently until that is
  put back in its place. A sheet that the app got wrong can be sent too: then the user draws the part to send, because
  the grid may be wrong as well, and the file says that its moves are not checked.

**The app and the service share one check.** `unpackSheet` is written once and used by the Worker in `server`, so the two
cannot disagree about what a sheet is. `server/service.ts` knows only a small interface of the storage, so its
tests need no Cloudflare.

**Writers, not sheets, are divided into training and testing.** A reader tested on a handwriting that it learned looks better than
it is. Each device therefore has a random writer code, which says nothing about the person.
