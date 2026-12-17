# Pitch — football match desk

Pitch is a bilingual, responsive, static football fixture dashboard intended for GitHub Pages. It uses ESPN's public scoreboard JSON endpoints for the competitions listed in `index.html`; it needs no private API key, server, account, or build step.

## What it does

- Loads actual fixtures for a selected date across 12 tracked competitions.
- Refreshes when opened, when the date changes, and every five minutes while the page remains visible.
- Shows 1X2 probabilities only when the feed supplies a complete set of American odds. The app converts those odds to implied probabilities and normalizes them to remove the bookmaker margin.
- Provides a local accumulator probability calculator and stores the first available market estimate per fixture in browser local storage for later result comparison.
- Supports English and French, desktop and mobile layouts.

## Important limits

- This is not a complete global fixtures database. Coverage is limited to the listed ESPN scoreboard competitions, and ESPN can change or restrict its undocumented public endpoint.
- ESPN odds are market data, not an independent prediction. They are not a guarantee, value/EV analysis, or betting recommendation.
- The accumulator is a probability multiplication tool, not a “safe” bet detector. Its independence assumption is often imperfect.
- No AI model ensemble, xG model, accuracy claim, or deep-web analysis is represented.
- Audit estimates are stored only in the current browser and are not uploaded to a server. Results are marked when the corresponding fixture is loaded again after completion. Clearing browser storage removes the history.
- A static page refreshes while open; it cannot run scheduled jobs after all visitors close the page.

## Deploy

The repository includes a GitHub Actions workflow at `.github/workflows/pages.yml`. After GitHub Pages is enabled with **GitHub Actions** as its source, pushes to `main` publish the static site at:

`https://abdouroblehdirir-cpu.github.io/pitch/`

## Data source

- ESPN Soccer scoreboard JSON endpoints: `https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/scoreboard`
- Public-facing source information: <https://www.espn.com/soccer/>
