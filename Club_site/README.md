# Club_site

The club's website in TypeScript, to replace the Django site and MkDocs. See `../CLUB_SITE_PLAN.md`.

- `src/core`: the club's rules (standings, pairing, ratings, reading ECF pages). Used by the website and the service.
- `src/app`: the frame, the menu, the connection to the service, and the styling.
- `src/club`, `src/league`, `src/news`, `src/polls`: the pages. The texts of the club pages are plain `.html` files in
  `src/club`, so changing them needs no React. Pictures and papers are in `public/content`.
- `src/manage`: the screens for people who signed in, at `/manage/`. Visitors do not download them.
- `server`: the service on Cloudflare. See `server/README.md`.
- `tests`: run on Node's own SQLite, with the same SQL as Cloudflare. `PCC=<Django folder> npm test` also compares with
  all pages saved there.

`npm install`, then `npm run typecheck`, `npm run lint` and `npm test`. `npm run dev` shows the website at
http://localhost:5173, with the service running as `server/README.md` says.

`npm run build` makes the whole website in `dist`, with the score sheet reader if that was built before.

## Decisions

- **Black and white with one amber accent**, large headings and space, for the club's pages and the score sheet reader
  alike. Colours, headings, the black bar and the menu are in the reader's `global.css`, `frame.css` and `club-menu.ts`,
  which both load, so they cannot drift apart. `src/app/site.css` has only what the club's pages need besides. The
  tables keep the result colours that members know.
- **The picture on the front page is drawn by a program**, `art/silver-queen.html`: a queen after the club's own Silver
  Queen trophy, in an old college library by candlelight. To draw it again, run `python art/serve.py`, open the address that the file
  names, and turn the result into `public/content/img/silver-queen-library.webp` with `art/finish.py`.
- **Important news is an ordinary news post with a last day** (`importantUntil`). Until then its title and summary stand
  out on the front page; after that it goes away by itself, because nobody remembers to remove a Christmas notice.
- **Fixtures are matches without a result** (`core/fixtures.ts`). Saving a paired round again replaces them. The ECF's
  result goes to the fixture with the same round and players. Each has a camera button that opens the reader with the names after
  the `#` of the address, so they are never sent to a server.
- **Team matches come from the ECF's API** (`core/team-matches.ts`), once a day. The pages of its league website ask
  visitors to prove that they are human, but the address made for programs does not and needs no key.
- **The reader stays an app of its own** at `/Chess_score_sheet_eater/`. It works offline and has large files that
  visitors of the league tables should not wait for.
- **Fixed pages are finished files**, made by `scripts/finish.ts`: they show their text at once, also to search engines.
  Addresses with a number, such as `/players/12/`, have no file. GitHub then sends `404.html`, and the app in it
  draws the page. Visitors see no difference, but search engines do not list those pages.
- **The browser works out the tables** from one answer with the whole league. So there is one set of rules, and a changed
  result shows at once.
- **The key of a poll comes after the `#`** of its link, `/vote/#…`. Browsers do not send that part to GitHub.
- **Who may do what is decided by the service.** The website only hides buttons. The sign-in is kept in the browser's
  storage and sent with each request, because the website and the service have different addresses, and browsers
  increasingly refuse cookies between those.
- **When a sign-in ends, the page stays as it is**, with a link to sign in again in another tab, so nothing typed is lost.
- **Results are filled in by round**, not in the big table as on the Django site: that does not fit on a phone. Only
  what changed is sent, so two people can work at the same time.
- **One form for everything** (`src/manage/RecordForm.tsx`): a screen lists its fields, and the service checks them.
- **News is cleaned before it is shown** (DOMPurify), because whoever signs in later keeps the key to the service in
  the same browser. Frames are shown only from the places listed in `src/news/markdown.ts`.
- **Addresses of the earlier website** are forwarded; the list is in `scripts/finish.ts`.
