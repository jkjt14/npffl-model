# npffl-model

The NPFFL lineup model and its phone app. Everything runs in one Cloudflare Worker; no spreadsheet, no uploads.

- `app/web` – the app, plus `engine.js` (projections, lineup solver, pool odds), shared by the phone and the server
- `app/web/playoffs.js`, `app/worker/challenge.js` – the Playoff Challenge: bracket odds, one-and-done plan, saved lineups (used players)
- `app/worker` – sign-in, feeds, schedule, storage, MFL submit, alerts, weekly grading
- `engine`, `tools/train.py`, `data` – Python training and backtest; writes the weights both sides use
- `engine/planner.py` – Playoff Challenge one-and-done planner

## How a projection is made
Player prop lines + expert ranking + Vegas team total, weighted per position. Defenses use the opponent's expected score.
Before rankings are out, MFL's projections stand in. A player ranked for 8+ points with no line of any kind near kickoff counts for a fifth (21 such players in 2023-26 scored 20% of their projection); one with a single line is halved.

## Schedule
Checks every 5 minutes. Feeds refresh every 3 hours, every 10 minutes within 2.5 hours of a kickoff.
Prop lines are bought once per game (6 credits), about an hour before each game day's first kickoff; it keeps 30 credits in reserve and, when short, buys the highest-scoring games first. MFL's kickoff times decide locks.

## Playoff weeks (16-18)
`app/web/h2h.js` rates near-equal lineups by the chance of outscoring this week's opponent: measured links between players' scores, how often owners start each player, and the opponent's season scores. The opponent comes from the league's seeding rule, because MFL can list a leftover matchup. Only opponent players who have kicked off are used. A switch is suggested only when it adds half a point of win chance, which is rare.

## Data checks and records
`app/worker/checks.js` tests every feed. A failed check keeps the last good data and turns the feed red, with the reason.
Tables: `proj` (last projection before kickoff), `hist` (every projection that changed), `run` (when each input was checked and last changed), `frozen` (the whole pool before the main kickoff, and whenever a lineup or picks are sent). Grading's lineup scores use the frozen pool. All of it is in the backup file.

## Playoff Challenge
Opens when the Wild Card games are posted. Return touchdowns count for the defense, not the player, as the contest rules say. Projections blend player lines, the last eight games and team totals in the contest's scoring. Every spot locks at a round's first kickoff, so the whole round's lines are bought about an hour before it. Lineups are saved here only to track used players; the entry itself goes in on the contest site.

## Secrets (Cloudflare > npffl-model > Settings > Variables and Secrets)
`APP_PASSCODE`, `MFL_APIKEY`, `ODDS_KEY`. Never in this repo.

## Fair play
Other teams' players and picks are discarded on the server until their game kicks off. They are never stored or shown before that.

## New season
In `wrangler.jsonc` set `MFL_YEAR`, `MFL_LEAGUE`, `MFL_BASE` and `SEASON_START` (the Tuesday before week 1).

## Before the lines are in
Until a game's player lines are bought, its players use a blend of Sleeper's projected stats, expert rank and Vegas (`app/web/early.js`). If Sleeper is down they fall back to rank and Vegas. Lines replace all of it.

## What is saved
Salaries, player lines, rankings, projected stats, injuries and game lines behind every projection, each with its time; every lineup and pick sent; and, once a week is over, every team's lineup and every player's real score back to week 1. All of it is in the backup download under Report. It lives in Cloudflare, and the phone keeps a copy that updates about once a day when the app is opened.

## Alerts
`app/worker/nudge.js` takes one look per game day: about 55 minutes before Thursday and Saturday games (only players who lock that day count) and at 12:35 pm on Sunday. It speaks up only when the best lineup beats the one on MFL by half a point, and reminds once if picks aren't in before the week's first game. It never sends a lineup.

## When something breaks
- Red box in the app: a feed failed or looked wrong. The last good data stays in use. Report names the feed and the reason.
- `/health` (no sign-in, no private data) answers 200 when the app is running on schedule, 503 when it isn't. `.github/workflows/watch.yml` asks it before kickoffs.
- Bad release: Cloudflare > Workers & Pages > npffl-model > Deployments > the three dots beside the last good version > Rollback. That restores the code, not the saved data. Then revert the commit on `main`, or the next push brings it back.
- App down: set the lineup on MFL's own page.

## Releases and backup
Every push to `main` runs the app tests, then deploys. A failed test stops the release and the current version keeps running. In season, no releases from Friday to Monday night unless something is broken. Each release commit starts with its version (`v1.10: ...`). Raise `VERSION` in `app/web/engine.js` so phones reload. Report > Download a backup saves the season's projections, lines and grades for the next refit.

## Tests
`python -m pytest -q` and `cd app && npm test`
