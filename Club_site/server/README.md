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
| `/users`, `/users/<id>` | administrators | Accounts |

## Decisions

- **Standings and pairings are not worked out here** but in the browser, from `GET /league`, by `src/core`.
- **The password never leaves the browser.** It is turned into a key there (600,000 rounds, see `src/core/password.ts`),
  because Cloudflare's free plan gives a request too little time for that. Only a salted hash of the key is stored.
  So the service cannot check how long a password is; the website does.
- **A token, not a cookie.** The website and the service have different addresses, and browsers block such cookies.
- **Answers are kept ready.** Writes to the league go through `change` in `tables.ts`, which makes old answers invalid.
- **A little from the ECF every quarter of an hour** instead of everything at once (`ecf-update.ts`).
- **Email, phone and notes of players** are only in the answers to people who signed in. `tests/access.test.ts` checks it.
- Two differences from the Django site, both corrections: two games between the same players on one evening are both
  kept when updating, and newcomers without a game rank directly below the table when pairing.

## On this computer

In this folder. Wrangler is Cloudflare's own tool.

    npx wrangler@4 d1 migrations apply club --local
    npx wrangler@4 dev --local --var SITE_ORIGIN:http://localhost:5173
    node ../scripts/add-admin.ts --local

## Putting it online

Not done yet. It needs the club's Cloudflare account, and the owner's yes.

1. `npx wrangler@4 d1 create club`, and put the id it prints in `wrangler.jsonc`.
2. `npx wrangler@4 d1 migrations apply club --remote`
3. `npx wrangler@4 deploy`
4. The owner runs `node scripts/add-admin.ts --remote` and types a password.
5. Import the data of the Django site. Still to be written; it needs an export from there.

Still unknown until then: whether the ECF website answers Cloudflare's computers as it answers this one.
