# Coach Sheet for Hevy

Your coach sends a spreadsheet. You train with Hevy. This puts one week of the sheet into Hevy as routines and, after you have trained, writes your real sets back into the same file, in the cells your coach left empty.

Independent personal project, not made, sponsored or endorsed by Hevy. Free to use.

## What happens to the file

1. **Read.** Weeks, days, exercises, sets, rep ranges, loads, percentages of a max, RPE, rest and notes, each with the cell it came from. Layouts differ from coach to coach, so the reader looks at the headings and at what is in the cells. Where that leaves two readings it asks: kg or lb, what a column means, which exercise is meant, whether "8/10/24" is a date. A damaged file is refused.
2. **Send.** One routine per training day. The next week is written over the same routines, because a free Hevy account holds four. Too little room, or a routine you edited yourself: you are told before anything is written.
3. **Fill.** Each result is written in the unit its column or row uses. Workouts started from those routines are matched by routine, not by name. Their sets go into empty cells only. Skipped, swapped, changed and extra work is listed beside the sheet.
   Optional, off unless `PICK_USERS` is set: a workout that was not started from the routine. The lifter opens a list of the latest ten, picks one and says which day of the plan it was. Nothing is suggested or guessed, exercises the coach did not plan are only listed, and it can be taken out again.
4. **Download.** The same workbook: formulas, styles, merged cells, widths and all other parts of the package stay as they were. The filled cells and Excel's "recalculate on opening" mark change. If a number goes into an empty cell made for dates or percentages, that cell gets a copy of its style with a plain number format, so 8 does not show as 8 January.

The spreadsheet is read and filled in the browser and is not uploaded.

## Try it

    npm ci
    npm run build
    npm test                    # reader, filler, server, all against a stand-in for Hevy
    node test/filters.mjs       # takes out each "only this user" filter in the database queries, one at a time; a test must notice
    npm run cpu                 # computing time per request in Cloudflare's runtime on your machine
    node test/walk.ts           # the built site in Chrome, from the first page to an empty database (CHROME=/path/to/chrome)
    node test/walk-free.ts      # the same for a workout that was not started from the routine

The demo on the front page needs no account.

A real connection needs a Hevy developer app (scopes `read-workout`, `modify-routine`, `read-exercise`; redirect `/oauth/callback`; webhook `/api/hevy-webhook`) and `dist/` on Cloudflare Pages with a D1 database bound as `DB`, plus `CLIENT_ID`, `CLIENT_SECRET` and `TOKEN_KEY` (32 random bytes, base64). `PICK_USERS` is optional: Hevy user IDs with commas between them, or `*` for everybody. The worker makes its own tables.

## How it is built

- `src/core`: the reader and the filler. No dependencies except a zip library. The .xlsx is edited in its XML, because spreadsheet libraries tend to drop what they don't know.
- `src/server`: one Cloudflare worker with a D1 database. Hevy's refresh tokens work once, so a lease in the database lets one request refresh while the others wait. Tokens and workouts are encrypted. Webhooks are checked over the raw body, noted, answered, and fetched afterwards; whatever got lost is picked up from Hevy's event list.
- `web`: React pages.
- `test/standin`: Hevy as its public API description has it, with the four-routine limit, rate limits, one-use tokens and signed webhooks. It is not Hevy. On 27 December 2026 connecting, creating and updating routines, noticing an outside edit and disconnecting were run against the real API; that showed three differences (an update refuses `rep_range: null`, some errors come in `message` instead of `error`, a missing workout is answered in plain text), which are now in the stand-in. Reading a finished workout back has not been run for real yet, so there the stand-in is still a guess.
- `test/sheets`, `test/attack`: files built to be misread, and lost answers, double presses and wrong keys on the server side. Each of these cases went wrong in an earlier version.

## Limits

English headings only. The first 5,000 rows of a sheet are read. One Hevy routine has no RPE or percentage field, so these go into the exercise note. Drop sets and warm-ups are listed, not written. Old .xls files, pictures and PDFs are not read. Hevy gives apps no way to delete a routine; you do that in Hevy.

Written with AI assistance (Claude) and tested as described above. MIT license.
