# One club website in TypeScript: evaluation

Evaluated 1 January 2027: can the Django site (`pcc-main`) and the score sheet reader become one
website in TypeScript, published by GitHub, with no Python?

**Yes, except that logins, polls and editing need a small service. GitHub Pages only serves files.**

## What the Django site has, and where each part can run

| Part | Where | Notes |
| --- | --- | --- |
| Home, history, trophies, tuition, gallery | GitHub Pages | Plain pages |
| Leagues, standings, players, ratings, matches | GitHub Pages | Built from saved data |
| Standings and rating pictures | Browser | Canvas with our own font file, in place of Pillow |
| Pairing tool | Browser | Exact search, 16 players |
| Score sheet reader | Browser | Unchanged; the only part that gains from WebAssembly |
| Results and ratings from the ECF | Service, on a timer | A browser may not read the ECF site (no CORS header) |
| News | Service, or files in the repository | |
| Logins, editing results, byes and dates | Service | |
| Polls | Service | Anyone with the link writes a vote |

The service would be a Cloudflare Worker in TypeScript with a D1 (SQLite) database, next to the
one that already receives score sheets.

## What was tested

- Page parsing ported to TypeScript: all 18 saved ECF pages gave the same 1,627 games as the
  fixture made by the Python.
- Pairing search ported: 90 of 90 random cases (4 to 16 players) gave the same pairs as the Python.
- The ECF page answers a plain script, and sends no CORS header.
- The ECF site answers the service on Cloudflare too. Reading real results there has not been tried yet.

## Risks

- The live Django site has newer data than the zip (the 26/27 leagues, and anything entered by hand).
  An export from its database is needed.
- `email`, `phone` and `notes` of players, poll tokens, votes and accounts must never enter this public
  repository.
- The Django project's notes say that it will take over peterboroughchessclub.org and that this
  repository is retired. Both plans cannot happen: agree this before switching.
- No licence or author is named in the zip. Its author's permission is needed to publish it here.
- Pages in the Django site dropped from this one: Game of the week, submit a PGN, the event write-ups.
  Old addresses must keep working. `/competitions/` means trophies here and leagues there.

## Order of work

1. **Done:** the service and the club's rules, in `Club_site`. Runs on this computer only. Standings of every finished
   league agree with the live Django site.
2. **Done:** the website, in the look of the reader, with the reader at its present address: the public pages, and
   signing in to edit players, competitions, results and news, make polls and pair a round.
3. **Done:** the service is online, empty, and the ECF answers it.
4. Import the live data, compare every table with the Django site, then switch. The import is written and was tested
   with the league data of the zip; the live data needs an export from the Django site. See `Club_site/server/README.md`.

`main` and the live website stay as they are until step 4.
