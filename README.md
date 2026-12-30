# PITCH — 3D ASCII Match Prediction Engine

Free, automated, bilingual (EN / FR) football match prediction and analytics website.
Live at **https://abdouroblehdirir-cpu.github.io/pitch**

## What it is

- **Static site** (HTML + CSS + JS, no build step) hosted on GitHub Pages.
- **Automated engine** (`engine/run.py`, Python standard library only) run by GitHub Actions every 30 minutes.
- **Three pages**: Home, Prediction Center, Performance & Methodology.
- **Bilingual** English / French, **East Africa Time (UTC+3)** clock and scheduling.
- **Free data only**: public Livescore API (fixtures, results, competitions) and football-data.co.uk (real bookmaker odds). No paid feeds, no API keys.

## What the engine does

1. Fetches fixtures and results across every competition in the public feed (history window: 180 days, 700+ competitions).
2. Fits six independent model families from real results: Poisson attack–defence (time decay + shrinkage), Dixon–Coles low-score correction, Bivariate Poisson, form (last 8, venue adjusted), Elo with a fitted goals-per-Elo slope, and TrueSkill-style Gaussian ratings.
3. Blends their score matrices with log-loss-tuned weights, applies temperature + class-bias calibration, and derives 45+ markets per match.
4. Stores every pre-match forecast in a live ledger under `data/days/YYYY-MM-DD.json` before kick-off, settles it with real results, and re-fits calibration and weights from its own misses. The update log is published on the Performance page.
5. Runs a **walk-forward replay** (each replay day uses ratings trained only on earlier results) to audit the method from day one.
6. Compares model probabilities with real bookmaker odds (margins, implied probabilities, value bets at edge >= 5%) where the odds source covers the match.

## Honest limits

- Forecasts are probabilities, not betting advice. A 100% hit rate cannot be promised or achieved.
- No lineups, injuries, referee data or shot-level xG are invented. Corners and cards are not modelled.
- Half-time markets use a 44% goal-share assumption.
- The walk-forward replay is a historical audit; it is labelled as such. The live ledger only contains forecasts stored before kick-off.
- "Best price" value results take the highest odds across the bookmakers in the public file — an optimistic upper bound, not guaranteed profit.

## Automation

`.github/workflows/update.yml` runs `engine/run.py` every 30 minutes and on every push to `main`, then commits the refreshed `data/` files. It has a `workflow_dispatch` input `backfill` to rebuild history and the replay from scratch (used once at launch: `backfill=130`, `replay_days=10`).

## Local run

```bash
python3 engine/run.py --backfill 130 --replay-days 10   # first run: history + replay
python3 engine/run.py                                   # normal update
python3 -m http.server 8080                             # open http://localhost:8080
```

## Repository layout

```
index.html, prediction-center.html, performance.html   static pages
assets/css/pitch.css                                  pixel / ASCII / 3D theme
assets/js/i18n.js, core.js, home.js, predictions.js, performance.js
engine/run.py                                         prediction + calibration engine
data/index.json, performance.json, calibration.json, status.json
data/days/YYYY-MM-DD.json                             day forecasts + live ledger
data/history/YYYY-MM.json                             results store
data/odds_history.json                                verified historical odds
.github/workflows/update.yml                          automated refresh
```
