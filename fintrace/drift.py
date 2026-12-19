"""Two-window comparison: data change, alert-rate change and (matured-label) performance change.

IMPORTANT FRAMING (also shown in the UI)
  * PSI / KS describe a change in INPUT DATA ("data drift"). They are not proof the model got worse.
  * "Concept drift" would mean the link between inputs and fraud changed. It can only be suspected when
    matured labels show worse precision/recall. Label delay means recent windows have fewer known labels.
  * Seasonality, new products, sampling and small counts can all produce the same signals.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd
from scipy import stats

from . import config as C

PSI_MODERATE, PSI_SIGNIFICANT = 0.10, 0.25

HISTORY_FEATURES = {"ben_age_log", "dev_distinct_accounts_72h", "orig_txn_24h"}   # need up to 7 days of history to be meaningful

MONITORED = [
    ("amount", "Transaction amount", "continuous"),
    ("amount_to_balance", "Amount vs sender balance", "continuous"),
    ("orig_txn_24h", "Sender activity, last 24h", "continuous"),
    ("ben_age_log", "How long receiver has been seen", "continuous"),
    ("dev_distinct_accounts_72h", "Accounts per device, 72h", "continuous"),
    ("type", "Transaction type mix", "categorical"),
    ("risk_score", "Model risk score", "continuous"),
]


def psi_continuous(ref: np.ndarray, cur: np.ndarray, bins: int = 10) -> tuple[float, list, list, list]:
    edges = np.unique(np.quantile(ref, np.linspace(0, 1, bins + 1)))
    if len(edges) < 3:      # near-constant feature
        edges = np.array([ref.min() - 1e-9, np.median(ref), ref.max() + 1e-9, ref.max() + 1.0])
        edges = np.unique(edges)
    edges[0], edges[-1] = -np.inf, np.inf
    r = np.histogram(ref, edges)[0] / max(len(ref), 1)
    c = np.histogram(cur, edges)[0] / max(len(cur), 1)
    eps = 1e-4
    r, c = np.clip(r, eps, None), np.clip(c, eps, None)
    psi = float(np.sum((c - r) * np.log(c / r)))
    labels = [f"b{i+1}" for i in range(len(r))]
    return psi, labels, r.tolist(), c.tolist()


def psi_categorical(ref: pd.Series, cur: pd.Series) -> tuple[float, list, list, list]:
    cats = sorted(set(ref) | set(cur))
    r = np.array([(ref == k).mean() for k in cats]); c = np.array([(cur == k).mean() for k in cats])
    eps = 1e-4
    r, c = np.clip(r, eps, None), np.clip(c, eps, None)
    return float(np.sum((c - r) * np.log(c / r))), cats, r.tolist(), c.tolist()


def status_of(psi: float) -> str:
    return "significant" if psi >= PSI_SIGNIFICANT else "moderate" if psi >= PSI_MODERATE else "stable"


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float] | tuple[None, None]:
    if n == 0:
        return None, None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, c - h), min(1.0, c + h)


def window_stats(df: pd.DataFrame, a: int, b: int, t_med: float, delay: int) -> dict:
    w = df[(df.step >= a) & (df.step <= b)]
    matured = w[w.step <= b - delay]
    pred = matured.risk_score >= t_med
    y = matured.label == 1
    tp, fp, fn = int((pred & y).sum()), int((pred & ~y).sum()), int((~pred & y).sum())
    n_fraud = tp + fn
    plo, phi = wilson(tp, tp + fp)
    rlo, rhi = wilson(tp, n_fraud)
    return dict(
        start=a, end=b, n=int(len(w)), alerts=int((w.risk_score >= t_med).sum()),
        alert_rate=float((w.risk_score >= t_med).mean()) if len(w) else None,
        mean_amount=float(w.amount.mean()) if len(w) else None,
        matured_n=int(len(matured)), immature_n=int(len(w) - len(matured)),
        matured_fraud=n_fraud, tp=tp, fp=fp, fn=fn,
        precision=(tp / (tp + fp)) if tp + fp else None, precision_ci=[plo, phi],
        recall=(tp / n_fraud) if n_fraud else None, recall_ci=[rlo, rhi],
    )


def compare(df: pd.DataFrame, ref: tuple[int, int], cur: tuple[int, int], t_med: float, delay: int = C.LABEL_DELAY) -> dict:
    R = df[(df.step >= ref[0]) & (df.step <= ref[1])]
    U = df[(df.step >= cur[0]) & (df.step <= cur[1])]
    feats = []
    for col, label, kind in MONITORED:
        if len(R) < 30 or len(U) < 30:
            break
        if kind == "categorical":
            psi, bl, rh, ch = psi_categorical(R[col], U[col])
            ks, kp = None, None
            rm = cm = None
        else:
            rv, uv = R[col].to_numpy(float), U[col].to_numpy(float)
            psi, bl, rh, ch = psi_continuous(rv, uv)
            res = stats.ks_2samp(rv, uv)
            ks, kp = float(res.statistic), float(res.pvalue)
            rm, cm = float(np.mean(rv)), float(np.mean(uv))
        startup = col in HISTORY_FEATURES and min(ref[0], cur[0]) <= 168
        feats.append(dict(feature=col, label=label, kind=kind, psi=psi, ks=ks, ks_p=kp, status="startup-effect" if startup else status_of(psi), startup_effect=startup,
                          ref_mean=rm, cur_mean=cm, bins=bl, ref_hist=rh, cur_hist=ch))

    rs, cs = window_stats(df, ref[0], ref[1], t_med, delay), window_stats(df, cur[0], cur[1], t_med, delay)

    # ---- verdicts (always phrased as "reason to review", never as a conclusion) ----
    worst = max((f["psi"] for f in feats if f["feature"] != "risk_score" and not f["startup_effect"]), default=0.0)
    data_status = status_of(worst)
    ar_ratio = (cs["alert_rate"] / rs["alert_rate"]) if rs["alert_rate"] and cs["alert_rate"] is not None else None
    alert_changed = ar_ratio is not None and (ar_ratio >= 1.5 or ar_ratio <= 0.67)

    perf = dict(status="insufficient", detail="")
    if rs["matured_fraud"] >= 20 and cs["matured_fraud"] >= 20 and rs["recall_ci"][0] is not None:
        drop = rs["recall"] - cs["recall"]
        non_overlap = cs["recall_ci"][1] < rs["recall_ci"][0]
        pdrop = (rs["precision"] or 0) - (cs["precision"] or 0)
        p_non = cs["precision_ci"][1] is not None and rs["precision_ci"][0] is not None and cs["precision_ci"][1] < rs["precision_ci"][0]
        if non_overlap or p_non:
            perf = dict(status="changed", detail=f"Recall moved {rs['recall']:.0%} to {cs['recall']:.0%} and precision {rs['precision'] or 0:.0%} to {cs['precision'] or 0:.0%} on matured labels; at least one 95% interval no longer overlaps.")
        elif abs(drop) >= 0.10 or abs(pdrop) >= 0.10:
            perf = dict(status="possible", detail=f"Recall {rs['recall']:.0%} to {cs['recall']:.0%}, precision {rs['precision'] or 0:.0%} to {cs['precision'] or 0:.0%}. The intervals still overlap, so this may be noise.")
        else:
            perf = dict(status="stable", detail="Matured-label precision and recall are similar across the two windows.")
    else:
        perf["detail"] = (f"Only {rs['matured_fraud']} and {cs['matured_fraud']} confirmed frauds in the windows "
                          f"(need at least 20 each). Performance cannot be judged yet; the most recent {delay}h of labels have not matured.")

    needs_review = data_status != "stable" or alert_changed or perf["status"] in ("changed", "possible")
    kind = "performance" if perf["status"] == "changed" else "data" if data_status != "stable" else "alert-rate" if alert_changed else "none"
    if not needs_review:
        headline = "No material change found between these windows."
    elif perf["status"] == "changed" and data_status != "stable":
        headline = "Input data and matured-label performance both changed. Review is recommended, and the cause is still undetermined."
    elif perf["status"] == "changed":
        headline = "Matured-label performance changed with little input shift. This is consistent with concept drift but does not prove it."
    elif data_status != "stable":
        headline = "Input data shifted. Matured labels do not yet show a clear performance change. This is a reason to look, not a verdict."
    else:
        headline = "Alert rate moved noticeably. Check whether volume or behaviour changed legitimately."

    notes = [
        "A data shift can be legitimate: seasonality, a new product, a marketing campaign or a change in who is transacting.",
        f"Labels arrive late. Windows are scored only on transactions at least {delay}h old; newer fraud is not yet visible.",
        "Counts of confirmed fraud are small, so precision and recall carry wide intervals (shown as 95% Wilson intervals).",
        "A shift in the model's own score distribution can come from input change alone, even if the model is still accurate.",
    ]
    if any(f["startup_effect"] for f in feats):
        notes.insert(0, "One window includes the first 7 days of the log, which has no earlier history. History-based features (receiver age, accounts per device, sender activity) look different for that reason alone and are excluded from the verdict.")
    if rs["alert_rate"] and cs["alert_rate"] is not None and ar_ratio and ar_ratio > 1.2:
        notes.append("More alerts can mean more fraud, but also more legitimate activity crossing the same threshold.")

    series = daily_series(df, t_med, delay)
    return dict(ref=rs, cur=cs, features=feats, alert_rate_ratio=ar_ratio,
                verdict=dict(needs_review=needs_review, kind=kind, headline=headline, data_status=data_status,
                             alert_rate_changed=alert_changed, performance=perf, label_kind="matured labels"),
                notes=notes, series=series, t_med=t_med, delay=delay)


def daily_series(df: pd.DataFrame, t_med: float, delay: int) -> list[dict]:
    d = df.assign(day=(df.step - 1) // 24 + 1)
    out = []
    last = int(df.step.max())
    for day, g in d.groupby("day"):
        known = g[g.step <= last - delay]
        out.append(dict(day=int(day), volume=int(len(g)), alert_rate=float((g.risk_score >= t_med).mean()),
                        mean_amount=float(g.amount.mean()),
                        known_fraud_rate=float(known.label.mean()) if len(known) else None))
    return out
