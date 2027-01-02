# The club's data service

A Cloudflare Worker with a D1 (SQLite) database. The website is only files on GitHub Pages; everything that has to
be remembered or kept private is here. It is separate from the service for score sheets in `Chess_score_sheet_eater/server`.

| Address | Who | What |
| --- | --- | --- |
| `GET /league`, `/ratings`, `/news`, `/news/<slug>` | anyone | What the public pages show |
| `GET`, `PUT /vote/<token>` | whoever has the link | A poll |
| `POST /sign-in` | anyone | `{name, key}` gives a token, sent from then on as `Authorization: Bearer <token>` |
| `/me`, `/me/password`, `/me/session` | signed in | Who am I, change the password, sign out |
| `/edit/<table>`, `/edit/<table>/<id>` | signed in | Add (POST), change (PUT), delete (DELETE) |
| `/edit/competitions/<id>/grid`, `dates`, `entrants` | signed in | Results and byes, dates, who takes part |
| `/edit/competitions/<id>/update`, `/edit/players/<id>/update` | signed in | Fetch from the ECF now |
| `GET`, `PUT /edit/teamMatches` | signed in | When team matches were last fetched from the ECF, and fetch them now |
| `/users`, `/users/<id>` | administrators | Accounts |

## Decisions

- **Standings and pairings are not worked out here** but in the browser, from `GET /league`, by `src/core`.
- **The password never leaves the browser.** It is turned into a key there (600,000 rounds, see `src/core/password.ts`),
  because Cloudflare's free plan gives a request too little time for that. Only a salted hash of the key is stored.
  So the service cannot check how long a password is; the website does.
- **A token, not a cookie.** The website and the service have different addresses, and browsers block such cookies.
- **Answers are kept ready.** Writes to the league go through `change` in `tables.ts`, which makes old answers invalid.
- **A little from the ECF every quarter of an hour** instead of everything at once (`ecf-update.ts`).
- **A poll with a day fills in fixtures.** `/league` then says who answered yes, and the browsers work out the same games
  from that (`src/core/club-night.ts`), until someone saves the round. All other answers stay with the poll's link.
- **Email, phone and notes of players** are only in the answers to people who signed in. `tests/access.test.ts` checks it.
- Two differences from the Django site, both corrections: two games between the same players on one evening are both
  kept when updating, and newcomers without a game rank directly below the table when pairing.

## On this computer

In this folder. Wrangler is Cloudflare's own tool.

    npx wrangler@4 d1 migrations apply club --local
    npx wrangler@4 dev --local --var SITE_ORIGIN:http://localhost:5173
    node ../scripts/add-admin.ts --local

## Putting it online

Online since 1 January 2027 at https://club.peterboroughchess.workers.dev. The id of
the database is in `wrangler.jsonc`.

- After a change: `npx wrangler@4 deploy`. After a new file in `migrations`, first
  `npx wrangler@4 d1 migrations apply club --remote`.
- Answers are kept ready in the database. If the change affects what an answer contains, empty them after deploying:
  `npx wrangler@4 d1 execute club --remote --command "DELETE FROM answers"`.
- The first administrator: the owner runs `node scripts/add-admin.ts --remote` in `Club_site` and types a password.

## The data of the Django site

On that site: `python manage.py dumpdata club --indent 1 -o club-export.json`. The file has emails and phone numbers in
it, so it never goes into this repository. Then, in `Club_site`:

    node scripts/import-django.ts <file>             # only says what is in it, and what is wrong
    node scripts/import-django.ts <file> --local     # into the database on this computer
    node scripts/import-django.ts <file> --remote    # into the real one

- **It loads everything or nothing.** Each row must pass the rules for what people type, so all can be edited later.
- **It replaces, it does not merge.** So it can be run again with a newer file until the switch. With data there
  already it asks for `--replace`, and first saves a copy in `Club_site/local`, which Git ignores. Accounts stay.
  After the switch it would undo everything entered on the new site.
- Anything that it does not know, such as a field added to the Django site later, is named and not silently lost.
- Not taken over: accounts of the Django site, and which phone sent which vote.
- To undo it: `npx wrangler@4 d1 execute club --remote --file <that copy>` in this folder (or `--local`). Without a copy,
  Cloudflare can go back by itself: `npx wrangler@4 d1 time-travel restore club --timestamp=<time before it>`.

The ECF website answers Cloudflare's computers: a timed run asked for an event that does not exist, and got a normal
answer instead of a refusal. Reading real results online has not been tried yet.
