# Club_site

The club's website in TypeScript, to replace the Django site and MkDocs. See `../CLUB_SITE_PLAN.md`.

- `src/core`: the club's rules (standings, pairing, ratings, reading ECF pages). Used by the website and the service.
- `server`: the service on Cloudflare. See `server/README.md`.
- `tests`: run on Node's own SQLite, with the same SQL as Cloudflare. `PCC=<Django folder> npm test` also compares with
  all pages saved there.

`npm install`, then `npm run typecheck`, `npm run lint` and `npm test`.
