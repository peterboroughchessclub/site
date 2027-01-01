# Chess Score Sheet Reader (folder `Chess_score_sheet_eater`)

Read [README.md](README.md) first. What matters most:

- **This repository is public, and every push to `main` publishes the club's website and this app.** Ask before pushing to `main`.
- `scoresheets` and `training/data` are links to private folders, with names and handwriting. Never commit anything from them.
  Only `training/update.py add` copies a sheet to the public `shared-sheets`, and only after someone looked at the picture.
- Never ask for `OWNER_KEY`, and never read or print it. The owner types it once into `training/update.py remember`, which keeps it in
  the computer's password store. After that you may run `training/update.py collect`, which uses it without showing it.
- **"Update the reader with the new sheets"** means: follow [docs/updating-the-reader.md](docs/updating-the-reader.md).
- After a change to `src/core/scoresheet/shared-sheet.ts` or to what people agree to, publish the upload service before the app,
  and change `docs/score-sheet-privacy.md` of the website as well.
- Checks: `npm run typecheck`, `npm run lint`, `npm test`.
