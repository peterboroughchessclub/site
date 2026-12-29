# The upload service

Receives verified sheets from the app and keeps them in private storage until you collect them. It is a small
Cloudflare Worker with an R2 bucket. The app works without it: people can then only save a sheet as a file and send
it to you themselves.

**Online since 29 December 2026** at `https://scoresheets.peterboroughchess.workers.dev`. Sending and withdrawing a made-up
sheet of 2.5 MB worked there, and nobody could list or open sheets without the password. The app uses it: its address is
in `.env.production`.

## Before you open it to the public

- **Handwriting can be personal data.** The privacy notice is `docs/score-sheet-privacy.md` of the website. Sheets by people
  under 18 are not accepted for now. The app asks, but cannot check it. Get advice before changing that.
- Try it first with a few people you know.

## Put it online

You need a Cloudflare account. R2 has a free allowance (10 GB in December 2026). Look at the current prices, and at whether it
asks for a payment card.

1. `APP_ORIGIN` in `wrangler.jsonc` is the address of the club's website. Uploads from any other site are refused,
   also from `localhost`. Change it only if the app moves, without a slash at the end.
2. In this folder, run these one after another. The bucket has to exist before `deploy`, and the Worker before
   `secret put`. The first `deploy` of an account also asks for a `workers.dev` name, which becomes part of the address.

   ```powershell
   npx wrangler login
   npx wrangler r2 bucket create scoresheets
   npx wrangler deploy
   npx wrangler secret put OWNER_KEY
   ```

   `OWNER_KEY` is a password that only you know: make a long random one. It is for collecting sheets. The app never uses
   it, so never put it in the app.
3. Publish the privacy notice first, because the form links to it. Then put the address that `deploy` printed in a file
   `.env.production` in the folder of the app, without a slash at the end, and commit that file. The address is no secret. GitHub builds the published app, so a file that is only on your computer,
   such as `.env.production.local`, would have no effect there.

   ```
   VITE_SHEETS_URL=https://scoresheets.peterboroughchess.workers.dev
   ```

The "Send it" button appears only in an app built with that address. After a change to `src/core/scoresheet/shared-sheet.ts`,
deploy the service again before the app: an older service drops fields that it does not know.

## Collect sheets

See [docs/updating-the-reader.md](../docs/updating-the-reader.md). Collecting moves every waiting sheet to
`scoresheets/incoming` and removes it online. Do it at least once a month, because that is also when withdrawn sheets are
deleted, as the privacy notice promises.

## How it protects people

- Nobody can list or open sheets without `OWNER_KEY`. The bucket has no public address.
- The app makes a random key for each sheet and keeps it on the device. Only that key can delete the sheet, also after you have
  collected it. Clearing the browser's data loses it.
- Only files that this app makes are kept, rebuilt from the fields that were checked. A photo itself is not checked for names, so look
  at each one before you use it.
- At most 10 requests a minute from one address, 6 MB a sheet and 1,000 waiting sheets, so nobody can fill the storage beyond the
  free allowance. Someone who pretends to be the app can still send nonsense. That is another reason to look.
