# Club_site

The club's website in TypeScript, to replace the Django site and MkDocs. See `../CLUB_SITE_PLAN.md`.

- `src/core`: the club's rules (standings, pairing, ratings, reading ECF pages). Used by the website and the service.
- `src/app`: the frame, the menu, the connection to the service, and the styling.
- `src/club`, `src/league`, `src/news`, `src/polls`: the pages. The texts of the club pages are plain `.html` files in
  `src/club`, so changing them needs no React. Pictures and papers are in `public/content`.
- `server`: the service on Cloudflare. See `server/README.md`.
- `tests`: run on Node's own SQLite, with the same SQL as Cloudflare. `PCC=<Django folder> npm test` also compares with
  all pages saved there.

`npm install`, then `npm run typecheck`, `npm run lint` and `npm test`. `npm run dev` shows the website at
http://localhost:5173, with the service running as `server/README.md` says.

`npm run build` makes the whole website in `dist`, with the score sheet reader if that was built before.

## Decisions

- **The look is that of the score sheet reader.** `main.tsx` loads the reader's own `global.css`, so a colour changed
  there changes in both. The tables keep the result colours that members know.
- **The reader stays an app of its own** at `/Chess_score_sheet_eater/`. It works offline and has large files that
  visitors of the league tables should not wait for.
- **Fixed pages are finished files**, made by `scripts/finish.ts`: they show their text at once, also to search engines.
  Addresses with a number, such as `/players/12/`, have no file. GitHub then sends `404.html`, and the app in it
  draws the page. Visitors see no difference, but search engines do not list those pages.
- **The browser works out the tables** from one answer with the whole league. So there is one set of rules, and a changed
  result shows at once.
- **The key of a poll comes after the `#`** of its link, `/vote/#…`. Browsers do not send that part to GitHub.
- **News is cleaned before it is shown** (DOMPurify), because whoever signs in later keeps the key to the service in
  the same browser. Frames are shown only from the places listed in `src/news/markdown.ts`.
- **Addresses of the earlier website** are forwarded; the list is in `scripts/finish.ts`.
