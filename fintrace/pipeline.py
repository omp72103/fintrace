"""End-to-end build: data -> SQLite -> features -> models -> frozen thresholds -> alerts + reasons -> metrics.

Run:  python -m fintrace.pipeline            (rebuilds data/fintrace.db and reports/metrics.json)
Every number shown by the app comes from this run or from reviewer actions; nothing is hard-coded.
"""
from __future__ import annotations

import json
import time

import numpy as np
import pandas as pd

from . import config as C
from . import db, features, ingest, modeling as M


def run(verbose: bool = True) -> dict:
    t0 = time.time()
    log = (lambda *a: print(*a, flush=True)) if verbose else (lambda *a: None)
    C.REPORT_DIR.mkdir(parents=True, exist_ok=True)
    db.reset()
    con = db.connect()
    db.init(con)

    ent, source = ingest.load_source()
    tx = ent["txn"]
    log(f"[1/5] source={source} rows={len(tx):,} fraud={int(tx.isFraud.sum())} ({tx.isFraud.mean():.3%})")
    ingest.to_db(con, ent)

    X = features.build(tx)
    y = tx["isFraud"].to_numpy()
    split = M.split_of(tx["step"].to_numpy())
    tr, va, te = split == "train", split == "validation", split == "test"
    log(f"[2/5] features={X.shape[1]} train/val/test = {tr.sum():,}/{va.sum():,}/{te.sum():,}; fraud {y[tr].sum()}/{y[va].sum()}/{y[te].sum()}")

    lr = M.fit_baseline(X[tr], y[tr]); xgb = M.fit_challenger(X[tr], y[tr])
    s_lr, s_xgb = M.proba(lr, X), M.proba(xgb, X)
    models = {}
    for name, s, obj in (("logistic_regression", s_lr, lr), ("xgboost", s_xgb, xgb)):
        t_med, t_high = M.choose_thresholds(y[va], s[va])
        models[name] = dict(scores=s, model=obj, t_med=t_med, t_high=t_high,
                            validation=M.evaluate(y[va], s[va], t_med, t_high),
                            test=M.evaluate(y[te], s[te], t_med, t_high),
                            pr_test=M.pr_curve_points(y[te], s[te]), pr_val=M.pr_curve_points(y[va], s[va]))
        M.save(obj, name)
        log(f"[3/5] {name}: val PR-AUC={models[name]['validation'].get('pr_auc', float('nan')):.3f} "
            f"test PR-AUC={models[name]['test'].get('pr_auc', float('nan')):.3f} t_med={t_med:.4f} t_high={t_high:.4f}")

    champ = max(models, key=lambda k: models[k]["validation"].get("pr_auc", 0))   # chosen on VALIDATION only
    base_name = "logistic_regression"
    log(f"      champion (by validation PR-AUC) = {champ}")

    # model versions
    def insert_mv(name, status, rationale):
        m = models[name]
        cur = con.execute("INSERT INTO model_version (algorithm,t_med,t_high,status,rationale,limitations,metrics_json) VALUES (?,?,?,?,?,?,?)",
                          (name, m["t_med"], m["t_high"], status, rationale,
                           "Trained on simulated data; thresholds are frozen on validation and have not been tested on real transactions.",
                           M.dumps({"validation": m["validation"], "test": m["test"]})))
        return cur.lastrowid
    other = "xgboost" if champ == "logistic_regression" else "logistic_regression"
    insert_mv(other, "baseline" if other == "logistic_regression" else "challenger",
              "Kept for comparison; not scoring live traffic.")
    champ_id = insert_mv(champ, "champion", "Selected offline by validation PR-AUC. Thresholds frozen on the validation window.")
    cm = models[champ]
    s = cm["scores"]
    bands = M.band(s, cm["t_med"], cm["t_high"])
    con.executemany("UPDATE txn SET scored_model_version_id=?, risk_score=?, risk_band=? WHERE txn_id=?",
                    [(champ_id, float(a), str(b), int(i)) for a, b, i in zip(s, bands, tx["txn_id"])])

    # alert pool: validation + test rows scoring at or above half the medium threshold (so a lower proposed threshold still has alerts)
    pool = (~tr) & (s >= 0.5 * cm["t_med"])
    idx = np.where(pool)[0]
    contrib = M.contributions(cm["model"], champ, X.iloc[idx])
    reasons = M.top_reasons(contrib, X.iloc[idx])
    con.executemany("INSERT INTO alert (txn_id,model_version_id,risk_score,risk_band,top_reasons) VALUES (?,?,?,?,?)",
                    [(int(tx["txn_id"].iloc[i]), champ_id, float(s[i]), str(bands[i]), json.dumps(r)) for i, r in zip(idx, reasons)])
    log(f"[4/5] alerts in pool={len(idx):,}  (medium+ now: {int((bands[idx] != 'Low').sum()):,})")

    # global importance on the test window
    ti = np.where(te)[0]
    sample = ti if len(ti) <= 3000 else np.random.default_rng(C.SEED).choice(ti, 3000, replace=False)
    imp = np.abs(M.contributions(cm["model"], champ, X.iloc[sample])).mean(axis=0)
    importance = sorted([dict(feature=f, label=features.LABELS[f], value=float(v)) for f, v in zip(X.columns, imp)],
                        key=lambda d: -d["value"])[:12]

    import joblib
    joblib.dump(X.assign(txn_id=tx["txn_id"].to_numpy()), C.DATA_DIR / "features.joblib")

    metrics = dict(
        source=source, generated_rows=int(len(tx)), fraud_rows=int(y.sum()), fraud_rate=float(y.mean()),
        splits=dict(train=dict(steps=[1, C.TRAIN_END], n=int(tr.sum()), fraud=int(y[tr].sum())),
                    validation=dict(steps=[C.TRAIN_END + 1, C.VAL_END], n=int(va.sum()), fraud=int(y[va].sum())),
                    test=dict(steps=[C.VAL_END + 1, C.N_STEPS], n=int(te.sum()), fraud=int(y[te].sum()))),
        champion=champ, champion_model_version_id=champ_id,
        models={k: {kk: vv for kk, vv in v.items() if kk not in ("scores", "model")} for k, v in models.items()},
        importance=importance, features=list(X.columns), label_delay_steps=C.LABEL_DELAY,
        seconds=round(time.time() - t0, 1))
    (C.REPORT_DIR / "metrics.json").write_text(json.dumps(metrics, indent=2, default=float))
    con.commit(); con.close()
    log(f"[5/5] done in {metrics['seconds']}s -> {C.DB_PATH.name}, reports/metrics.json")
    return metrics


if __name__ == "__main__":
    run()
