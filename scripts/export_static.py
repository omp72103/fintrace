"""Export a read-only snapshot of the API as static JSON for the GitHub Pages demo.
Run after `python -m fintrace.pipeline`:  python scripts/export_static.py
Output: frontend/public/demo/*.json  (gitignored; rebuilt by the Pages workflow)."""
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fintrace import config as C, db, service as S  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "frontend" / "public" / "demo"
toT = lambda s: round(10 ** (-4 + (s / 1000) * 3.995), 5)   # same slider mapping as Feedback.jsx


def dump(name, obj):
    p = OUT / name
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, default=float, separators=(",", ":")))


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    con = db.connect()
    mj = S.metrics_json()
    m = S.active_model(con)
    dump("meta.json", dict(roles=C.DEMO_ROLES, label_delay=C.LABEL_DELAY, source=mj["source"], splits=mj["splits"],
                           windows={k: dict(label=v["label"], ref=v["ref"], cur=v["cur"]) for k, v in S.WINDOWS.items()},
                           n_steps=C.N_STEPS, base_ts=C.BASE_TS.isoformat(), link_window=C.LINK_WINDOW, hub_limit=C.HUB_LIMIT))
    dump("overview.json", S.overview(con))
    dump("model.json", dict(metrics=mj, versions=S.model_versions(con), active=S.active_model(con)))
    dump("feedback_summary.json", S.feedback_summary(con))
    dump("feedback_reviews.json", S.recent_reviews(con))
    dump("audit.json", S.audit(con))
    al = S.list_alerts(con, None, None, None, None, 100000, 0)
    dump("alerts.json", al)
    for a in al["items"]:
        dump(f"cases/{a['alert_id']}.json", S.case(con, a["alert_id"]))
    for k in S.WINDOWS:
        dump(f"drift_{k}.json", S.drift(con, k, None, None))
    # threshold assessment: one entry per slider position (candidate confusion matrices), shared base for the rest
    base = S.assess(con, m["t_med"], m["t_high"])
    grid = []
    for s in range(0, 1001):
        t = toT(s)
        a = S.assess(con, t, max(t, m["t_high"]))
        grid.append(dict(t=t, windows={k: a["windows"][k]["candidate"] for k in a["windows"]}))
    dump("assess.json", dict(base=base, grid=grid))
    print("exported", len(al["items"]), "cases,", len(grid), "threshold points ->", OUT)


if __name__ == "__main__":
    main()
