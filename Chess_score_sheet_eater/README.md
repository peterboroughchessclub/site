# Chess Score Sheet Reader

Its folder and address still have its first name, `Chess_score_sheet_eater`, so that links, installed copies and saved
games keep working.

A separate project that lives in the repository of the Peterborough Chess Club website. Everything of the app is in
this folder, and nothing of the website is. They meet in three places only:

| Where | What |
| --- | --- |
| `.github/workflows/ci.yml` | Builds the app into the website, at `/Chess_score_sheet_eater/`, each time the website is published |
| `.github/workflows/chess_score_sheet_eater.yml` | Runs the app's tests when something in this folder changes |
| `Club_site` | Uses `global.css`, `frame.css` and `club-menu.ts` of this app, and puts the finished app into the website |

**Every push to `main` publishes the website and the app.** Work on a branch until you want that.

**No photos belong here, except those in `shared-sheets`: this repository is public.** Those were sent through the app by
people who agreed to publish them, and `training/update.py` puts them there. On the development PC, `scoresheets`, `training/data`,
`training/runs` and `training/.venv` are links to private folders outside it, and git ignores them. Uploading files on
github.com does **not** look at `.gitignore`, so never upload this folder there. Use git.

An experiment in how much can run in the browser, using React, TypeScript, WebAssembly and Web
Workers. The practical goal is to turn photos of handwritten chess scoresheets into analysed
games, with no backend. (A small optional service, in `server`, can receive sheets that people choose to share.)

**All seven planned stages are complete:** a playable board, PGN import and export, live Stockfish analysis, and
a scanner that turns a photo of a scoresheet into a game. A small handwriting model, trained for this project,
scores every legal move against the ink, and a search finds the game that fits best. On seven real sheets it
needs 24 corrections in 528 moves (`measure/results.json` has the latest figures). Add the other player's sheet, and the two settle each other's doubts. Games are
saved on the device, and the finished build works without a connection. The Lab screen shows why the heavy work runs in Web Workers.

## Run it

You need Node.js 26 LTS.

```powershell
npm install
npm run dev
```

Then open http://localhost:5173/Chess_score_sheet_eater/.

| Command | Does |
| --- | --- |
| `npm test` | Runs the tests once (`npm run test:watch` re-runs them as you edit) |
| `npm run lint` | Checks code style and the rule that `src/core` stays free of React |
| `npm run build` | Type-checks, then builds static files into `dist` |
| `npm run measure` | Measures recognition accuracy on the real sheets in `scoresheets`, if there are any |
| `npm run preview` | Serves the production build at http://localhost:4173/Chess_score_sheet_eater/. Offline use works only there |

## Read more

- [Architecture](docs/architecture.md): structure, key decisions, and how JavaScript, WASM and workers fit together
- [Technology choices](docs/technology.md): what each library does, the alternatives, and the limitations
- [Staged plan](docs/plan.md): all seven stages, with the first WebAssembly experiment in detail
- [React for Vue developers](docs/react-for-vue-developers.md): a guide using this codebase
- [Training](training/README.md): how the handwriting model was made, and how to make it again
- [Updating the reader](docs/updating-the-reader.md): what to do now and then with the sheets that people sent
- [Upload service](server/README.md): how to receive verified sheets from others, and what to settle first

## Licence

Copyright (C) 2026 the authors of Chess_score_sheet_eater. This program is free software: you can redistribute it and
change it under the terms of version 3 of the GNU General Public License. It comes without any warranty. See
[LICENSE](LICENSE). This covers this folder, not the rest of the club's website.

- **Why this one:** the app contains Stockfish.js (`public/engines`), which is GPL-3.0. Its source is at
  https://github.com/nmrugg/stockfish.js.
- **Other packages** keep their own licences, all compatible with it. The build lists them in `licences.txt`.
- **The handwriting model** (`public/reader`) was trained on other people's data, used with permission.
- **The model that reads names is not here**, because its licence is unclear. Without it, people type the names. See
  [training/README.md](training/README.md).

## Current limits

- Games are saved in this browser only. Export the ones you could not bear to lose.
- It has not been tried on a real phone yet.
- Analysis is one position at a time: blunders are not marked across a whole game.
- The scanner works out the blocks, rows and columns of any form with ruled lines. Two forms are measured exactly, see `FORMS` in
  `src/core/scoresheet/layout.ts` to add another.
- Empty cells after the last move are sometimes taken for written ones. Select the first extra move and choose
  "The game ended before this".
- PGN import reads the first game in a file and skips side variations. It tells you when it does either.
