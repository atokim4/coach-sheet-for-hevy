# Coach Sheet for Hevy

Your coach sends a spreadsheet. You train with Hevy. This puts one week of the sheet into Hevy as routines and, after you have trained, writes your real sets back into the same file, in the cells your coach left empty.

Independent personal project, not made, sponsored or endorsed by Hevy. Free to use.

## What happens to the file

1. **Read.** Weeks, days, exercises, sets, rep ranges, loads, percentages of a max, RPE, rest and notes, each with the cell it came from. Layouts differ from coach to coach, so the reader looks at the headings and at what is in the cells. Where that leaves two readings it asks: kg or lb, what a column means, which exercise is meant.
2. **Send.** One routine per training day. The next week is written over the same routines, because a free Hevy account holds four. Too little room, or a routine you edited yourself: you are told before anything is written.
3. **Fill.** Workouts started from those routines are matched by routine, not by name. Their sets go into empty cells only. Skipped, swapped, changed and extra work is listed beside the sheet.
4. **Download.** The same workbook: formulas, styles, merged cells, widths and all other parts of the package stay as they were. Only the filled cells and Excel's "recalculate on opening" mark change.

The spreadsheet is read and filled in the browser and is not uploaded.

## Try it

    npm ci
    npm run build
    npm test                    # reader, filler, server, all against a stand-in for Hevy
    node test/walk.ts           # the built site in Chrome, from the first page to an empty database (CHROME=/path/to/chrome)

The demo on the front page needs no account.

A real connection needs a Hevy developer app (scopes `read-workout`, `modify-routine`, `read-exercise`; redirect `/oauth/callback`; webhook `/api/hevy-webhook`) and `dist/` on Cloudflare Pages with a D1 database bound as `DB`, plus `CLIENT_ID`, `CLIENT_SECRET` and `TOKEN_KEY` (32 random bytes, base64). The worker makes its own tables.

## How it is built

- `src/core`: the reader and the filler. No dependencies except a zip library. The .xlsx is edited in its XML, because spreadsheet libraries tend to drop what they don't know.
- `src/server`: one Cloudflare worker with a D1 database. Hevy's refresh tokens work once, so a lease in the database lets one request refresh while the others wait. Tokens and workouts are encrypted. Webhooks are checked over the raw body, noted, answered, and fetched afterwards; whatever got lost is picked up from Hevy's event list.
- `web`: React pages.
- `test/standin`: Hevy as its public API description has it, with the four-routine limit, rate limits, one-use tokens and signed webhooks. It is not Hevy: nothing here has been run against the real API yet.

## Limits

English headings only. One Hevy routine has no RPE or percentage field, so these go into the exercise note. Drop sets and warm-ups are listed, not written. Old .xls files, pictures and PDFs are not read. Hevy gives apps no way to delete a routine; you do that in Hevy.

Written with AI assistance (Claude) and tested as described above. MIT license.
