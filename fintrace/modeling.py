"""Baseline (Logistic Regression) and challenger (XGBoost), time-aware split, frozen thresholds, reasons."""
from __future__ import annotations

import json

import joblib
import numpy as np
import pandas as pd
import shap
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, precision_recall_curve, roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

from . import config as C
from .features import FEATURES, LABELS, reason_text


def split_of(step: np.ndarray) -> np.ndarray:
    return np.where(step <= C.TRAIN_END, "train", np.where(step <= C.VAL_END, "validation", "test"))


def fit_baseline(X: pd.DataFrame, y: np.ndarray):
    m = make_pipeline(StandardScaler(), LogisticRegression(class_weight="balanced", C=0.5, max_iter=2000))
    m.fit(X, y)
    return m


def fit_challenger(X: pd.DataFrame, y: np.ndarray):
    pos = max(int(y.sum()), 1)
    spw = min((len(y) - pos) / pos, 40.0)
    m = XGBClassifier(n_estimators=250, max_depth=4, learning_rate=0.08, subsample=0.9, colsample_bytree=0.9,
                      min_child_weight=2, reg_lambda=2.0, scale_pos_weight=spw, tree_method="hist",
                      eval_metric="aucpr", n_jobs=2, random_state=C.SEED)
    m.fit(X, y)
    return m


def proba(model, X: pd.DataFrame) -> np.ndarray:
    return model.predict_proba(X)[:, 1]


def choose_thresholds(y_val: np.ndarray, s_val: np.ndarray) -> tuple[float, float]:
    """Frozen on VALIDATION only.
    t_high: lowest score whose validation precision is >= HIGH_PRECISION_TARGET.
    t_med : highest score whose validation recall is >= MEDIUM_RECALL_TARGET.
    Falls back to quantiles when a target cannot be met, and keeps t_med <= t_high."""
    p, r, t = precision_recall_curve(y_val, s_val)
    p, r = p[:-1], r[:-1]
    ok_h = np.where(p >= C.HIGH_PRECISION_TARGET)[0]
    t_high = float(t[ok_h[0]]) if len(ok_h) else float(np.quantile(s_val, 0.995))
    ok_m = np.where(r >= C.MEDIUM_RECALL_TARGET)[0]
    t_med = float(t[ok_m[-1]]) if len(ok_m) else float(np.quantile(s_val, 0.98))
    if t_med > t_high:
        t_med = t_high * 0.5
    return round(t_med, 6), round(t_high, 6)


def band(score: np.ndarray | float, t_med: float, t_high: float):
    s = np.asarray(score)
    return np.where(s >= t_high, "High", np.where(s >= t_med, "Medium", "Low"))


def confusion(y: np.ndarray, s: np.ndarray, t: float) -> dict:
    pred = s >= t
    tp = int(((pred) & (y == 1)).sum()); fp = int(((pred) & (y == 0)).sum())
    fn = int(((~pred) & (y == 1)).sum()); tn = int(((~pred) & (y == 0)).sum())
    prec = tp / (tp + fp) if tp + fp else None
    rec = tp / (tp + fn) if tp + fn else None
    f1 = (2 * prec * rec / (prec + rec)) if prec and rec else None
    return dict(threshold=t, tp=tp, fp=fp, fn=fn, tn=tn, precision=prec, recall=rec, f1=f1, alerts=tp + fp)


def evaluate(y: np.ndarray, s: np.ndarray, t_med: float, t_high: float) -> dict:
    out = dict(n=int(len(y)), n_fraud=int(y.sum()), base_rate=float(y.mean()))
    if y.sum() > 0 and y.sum() < len(y):
        out["pr_auc"] = float(average_precision_score(y, s))
        out["roc_auc"] = float(roc_auc_score(y, s))
    out["at_medium"] = confusion(y, s, t_med)
    out["at_high"] = confusion(y, s, t_high)
    return out


def pr_curve_points(y: np.ndarray, s: np.ndarray, k: int = 60) -> list[dict]:
    p, r, _ = precision_recall_curve(y, s)
    idx = np.unique(np.linspace(0, len(p) - 1, k).astype(int))
    return [dict(recall=float(r[i]), precision=float(p[i])) for i in idx]


def contributions(model, kind: str, X: pd.DataFrame) -> np.ndarray:
    """Per-row, per-feature contribution to the risk score (positive = pushes risk up)."""
    if kind == "xgboost":
        return np.asarray(shap.TreeExplainer(model).shap_values(X))
    scaler, lr = model.steps[0][1], model.steps[1][1]
    Z = scaler.transform(X)
    return Z * lr.coef_[0]


def top_reasons(contrib: np.ndarray, X: pd.DataFrame, k: int = 3) -> list[list[dict]]:
    out = []
    cols = list(X.columns)
    vals = X.to_numpy()
    for i in range(len(X)):
        order = np.argsort(-contrib[i])[:k]
        out.append([dict(feature=cols[j], label=LABELS.get(cols[j], cols[j]),
                         text=reason_text(cols[j], float(vals[i, j])), contribution=round(float(contrib[i, j]), 4))
                    for j in order if contrib[i, j] > 0])
    return out


def save(model, name: str):
    C.MODEL_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump(model, C.MODEL_DIR / f"{name}.joblib")


def load(name: str):
    return joblib.load(C.MODEL_DIR / f"{name}.joblib")


def dumps(o) -> str:
    return json.dumps(o, default=lambda x: None if (isinstance(x, float) and np.isnan(x)) else float(x))
