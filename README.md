# FinTrace

Adaptive financial-crime intelligence for the WCE Hackathon 2027 problem statement (PS1). One closed loop:

| Capability | What it does |
|---|---|
| **DETECT** | Time-aware logistic-regression baseline and XGBoost challenger score every transaction. Thresholds are frozen on validation. Each alert carries plain-language SHAP reasons. |
| **CONNECT** | Open an alert and see related senders, receivers, devices and merchants within 7 days, in time order, each link with its reason. A hub guard stops popular entities from flooding the view. 3D entity graph included. |
| **MONITOR** | Compare any two time windows: PSI and KS per feature, alert rate, and precision/recall on *matured* labels with 95% Wilson intervals. Reported as a reason to look, never a verdict. |
| **FEEDBACK** | Append-only reviewer verdicts, reviewed precision by risk band, a threshold lab, and human approval of any model change by a named risk lead. No automatic retraining. |

## Live demo (GitHub Pages)

https://omp72103.github.io/fintrace/ is a **read-only snapshot**: GitHub Pages serves only static files, so there is no API behind it.
`scripts/export_static.py` exports the API responses (alerts, cases, drift presets, threshold grid) as JSON and the frontend is built with `VITE_STATIC=1`.
Recording verdicts, proposing and approving thresholds, and custom drift windows need the real backend (see below). `.github/workflows/pages.yml` rebuilds and deploys it on every push.

## Run it

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python -m fintrace.pipeline            # ~10 s: data -> SQLite -> models -> metrics
cd frontend && npm install && npm run build && cd ..
uvicorn fintrace.api:app --port 8000   # app + API at http://localhost:8000
```

Frontend dev with hot reload: `uvicorn ... --port 8000` in one shell, `cd frontend && npm run dev` in another (Vite proxies `/api`).

Tests: `pytest -q`.

## Data, and what it is not

The public PaySim file could not be downloaded in the build environment, so `fintrace/generate.py` creates a **synthetic dataset in the PaySim schema** (743 hourly steps, ~140k transactions, 0.45% fraud, two fraud tactics, a seasonal surge). It is labelled synthetic everywhere in the app. **No figure here is a PaySim result.**
To use the real file, put it at `data/raw/paysim.csv` and run `python -m fintrace.pipeline`. Devices and merchants are then synthesised per account.

## Layout

```
fintrace/     config, generate, ingest, features, modeling, drift, linking, service, api, db
frontend/     React + Vite + three.js + Recharts (landing page with 3D scroll story, app, 3D graph)
tests/        append-only reviews, approval guard, leakage, PSI, hub guard, role gating
docs/TECHNICAL_NOTE.md
```

## Honest limits

- Demo identity (`X-User`, `X-Role` headers) shows human oversight. It is **not** authentication.
- One simulated month cannot show real seasonality; drift results are signals to check.
- Reviewed precision is biased toward the highest-scored alerts. The app says so.
- The original deck names Streamlit; this build keeps the deck's data, model and database design behind FastAPI with a React front end.
