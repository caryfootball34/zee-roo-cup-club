# Zee Roo Cup Club

League hub for the Zee Roo Cup Club ESPN fantasy football league. It's a plain static site: the page reads ESPN's public league data straight from the browser, so there's no server, no build step, and nothing to pay for.

## Files

| File | What it's for |
|---|---|
| `config.js` | **The one to edit.** Manager nicknames and bios, payouts, punishment, league rules, older seasons' champions, and all the themed wording. |
| `theme.css` | Colors, fonts and decorations. Swap this file to re-theme the site. |
| `app.css` | Layout. Usually leave alone. |
| `app.js` | Pulls the ESPN data and builds every tab. |
| `index.html` | The page shell and the mascot. |

## Tabs

- **Live**: one-line headlines made from the stats, plus which NFL games still have league starters in them.
- **Donut Watch**: starters at 0 or below this week (🍩 final, 👀 still playing), plus the season Donut Hall of Shame.
- **Parlay**: who places the weekly parlay, legs, odds, spending, leg records and near misses. Saved in a Google Sheet; see `parlay-sheet/SETUP.md`.
- **Clerk's Pick**: a featured prediction and a pick for every matchup.
- **This week** (named for the week): every matchup with tap-to-open lineups, and any past week.
- **Bracket**: the playoff bracket, placement games and the losers bracket.
- **Winnings**, **Managers**, **History**, **Rules**.

## Notes

- The ESPN league must stay **public** (League Settings → "Make league viewable to public"), or the site can't read it.
- ESPN only returns seasons that were public, so stats start in 2024. Older champions go in `manualHistory` in `config.js`.
- After editing a file, bump the `?v=` numbers in `index.html` so browsers fetch the new copy.
- To preview locally: `py -m http.server 8765`, then open http://localhost:8765.
