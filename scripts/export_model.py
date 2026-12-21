"""Export the champion XGBoost model to a compact JSON so the browser can score an uploaded CSV.

Writes:
  frontend/public/model/fintrace_model.json   trees (split feature, threshold, children, leaf value, cover), base score, frozen thresholds
  frontend/public/samples/*.csv               sample files taken from the unseen test window (steps 601-743)
  frontend/public/model/parity.json           Python scores and SHAP for a few rows, used to check the JS port

Run after `python -m fintrace.pipeline`:   python scripts/export_model.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import shap  # noqa: E402

from fintrace import config as C  # noqa: E402
from fintrace import db, features, modeling as M  # noqa: E402

OUT_MODEL = ROOT / "frontend" / "public" / "model"
OUT_SAMPLES = ROOT / "frontend" / "public" / "samples"


def export_trees(model) -> list[dict]:
    df = model.get_booster().trees_to_dataframe()
    fidx = {f: i for i, f in enumerate(features.FEATURES)}
    trees = []
    for _, t in df.groupby("Tree", sort=True):
        t = t.reset_index(drop=True)
        local = {nid: i for i, nid in enumerate(t["ID"])}
        n = len(t)
        feat = [-1] * n; thr = [0.0] * n; left = [-1] * n; right = [-1] * n; dflt = [0] * n; val = [0.0] * n; cov = [0.0] * n
        for i, r in t.iterrows():
            cov[i] = float(r["Cover"])
            if r["Feature"] == "Leaf":
                val[i] = float(r["Gain"])
            else:
                feat[i] = fidx[r["Feature"]]
                thr[i] = float(r["Split"])
                left[i] = local[r["Yes"]]; right[i] = local[r["No"]]
                dflt[i] = 0 if r["Missing"] == r["Yes"] else 1
        trees.append(dict(f=feat, t=thr, l=left, r=right, d=dflt, v=val, c=cov))
    return trees


def main() -> None:
    OUT_MODEL.mkdir(parents=True, exist_ok=True)
    OUT_SAMPLES.mkdir(parents=True, exist_ok=True)
    metrics = json.loads((C.REPORT_DIR / "metrics.json").read_text())
    champ = metrics["champion"]
    if champ != "xgboost":
        raise SystemExit(f"Champion is {champ}; the browser scorer only supports the XGBoost champion.")
    model = M.load("xgboost")
    cfg = json.loads(model.get_booster().save_config())
    base_score = float(str(cfg["learner"]["learner_model_param"]["base_score"]).strip("[]"))
    thr = metrics["models"]["xgboost"]
    payload = dict(
        version=1, algorithm="xgboost", base_score=base_score, features=features.FEATURES, labels=features.LABELS,
        thresholds=dict(t_med=thr["t_med"], t_high=thr["t_high"]),
        trained_on=dict(source=metrics["source"], steps=[1, C.TRAIN_END], rows=metrics["splits"]["train"]["n"]),
        test_metrics=dict(at_medium=thr["test"]["at_medium"], at_high=thr["test"]["at_high"], n=thr["test"]["n"], n_fraud=thr["test"]["n_fraud"]),
        trees=export_trees(model),
    )
    (OUT_MODEL / "fintrace_model.json").write_text(json.dumps(payload, separators=(",", ":")))

    # ---- sample files from the unseen test window (contiguous so history features work) ----
    con = db.connect()
    tx = pd.read_sql(
        "SELECT txn_id, step, txn_type AS type, amount, src_account_id AS nameOrig, "
        "COALESCE(beneficiary_id, merchant_id) AS nameDest, device_id, old_bal_orig AS oldbalanceOrg, "
        "old_bal_dest AS oldbalanceDest, is_fraud_label AS isFraud, split FROM txn ORDER BY txn_id", con)
    con.close()
    win = tx[(tx["step"] >= 672) & (tx["step"] <= 743)].copy()
    sample = win[["step", "type", "amount", "nameOrig", "oldbalanceOrg", "nameDest", "oldbalanceDest", "device_id", "isFraud"]]
    sample.to_csv(OUT_SAMPLES / "sample_with_labels.csv", index=False)
    sample.drop(columns=["isFraud"]).to_csv(OUT_SAMPLES / "sample_no_labels.csv", index=False)
    print(f"sample rows={len(sample):,} fraud={int(sample.isFraud.sum())}")

    # ---- parity reference: Python features/scores/SHAP for the sample file exactly as the browser sees it (history from the file only) ----
    Xs = features.build(win.sort_values("step", kind="stable").reset_index(drop=True))
    ss = M.proba(model, Xs)
    ps = np.concatenate([np.arange(6), np.argsort(-ss)[:6]])
    cs = np.asarray(shap.TreeExplainer(model).shap_values(Xs.iloc[ps]))
    parity = dict(rows=[int(i) for i in ps], score=[float(ss[i]) for i in ps], features=Xs.iloc[ps].to_numpy().tolist(),
                  shap=cs.tolist(), n_flagged_med=int((ss >= thr["t_med"]).sum()), n_flagged_high=int((ss >= thr["t_high"]).sum()),
                  n=int(len(ss)), all_scores=[float(x) for x in ss])
    (OUT_MODEL / "parity.json").write_text(json.dumps(parity))
    print("model json bytes:", (OUT_MODEL / "fintrace_model.json").stat().st_size, "trees:", len(payload["trees"]),
          "base_score:", base_score, "thr:", payload["thresholds"])
    print("sample flagged med/high:", parity["n_flagged_med"], parity["n_flagged_high"], "of", parity["n"])


if __name__ == "__main__":
    main()
