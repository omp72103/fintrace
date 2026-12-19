"""Query + business logic shared by the API and the tests. All writes that matter go through here."""
from __future__ import annotations

import json
import random
from functools import lru_cache

import joblib
import numpy as np
import pandas as pd

from . import config as C
from . import drift as D
from . import linking
from .modeling import band as band_fn

OUTCOMES = {"suspicious": 1, "likely_legitimate": 1, "needs_further_review": 0}
WINDOWS = {
    "validation_vs_test": dict(label="Validation vs Test (both out-of-sample)", ref=(C.TRAIN_END + 1, C.VAL_END), cur=(C.VAL_END + 1, C.N_STEPS)),
    "train_vs_test": dict(label="Train vs Test", ref=(1, C.TRAIN_END), cur=(C.VAL_END + 1, C.N_STEPS)),
    "week1_vs_week4": dict(label="Week 1 vs Week 4", ref=(1, 168), cur=(505, 672)),
}


class ServiceError(Exception):
    def __init__(self, msg: str, status: int = 400):
        super().__init__(msg); self.status = status


# ---------------------------------------------------------------- data context (read-only frame)
@lru_cache(maxsize=1)
def frame_cached(mtime: float) -> pd.DataFrame:
    import sqlite3
    con = sqlite3.connect(C.DB_PATH)
    df = pd.read_sql_query("SELECT txn_id, step, txn_type AS type, amount, risk_score, is_fraud_label AS label, split FROM txn", con)
    con.close()
    feats = joblib.load(C.DATA_DIR / "features.joblib").set_index("txn_id")
    keep = ["amount_to_balance", "orig_txn_24h", "ben_age_log", "dev_distinct_accounts_72h"]
    return df.join(feats[keep], on="txn_id")


def frame() -> pd.DataFrame:
    return frame_cached(C.DB_PATH.stat().st_mtime)


def metrics_json() -> dict:
    return json.loads((C.REPORT_DIR / "metrics.json").read_text())


# ---------------------------------------------------------------- model versions
def active_model(con) -> dict:
    r = con.execute("SELECT * FROM model_version WHERE status IN ('champion','approved') ORDER BY model_version_id DESC LIMIT 1").fetchone()
    if not r:
        raise ServiceError("No active model. Run: python -m fintrace.pipeline", 503)
    return dict(r)


def model_versions(con) -> list[dict]:
    rows = [dict(r) for r in con.execute("SELECT * FROM model_version ORDER BY model_version_id DESC")]
    for r in rows:
        r["assessment"] = json.loads(r.pop("assessment_json")) if r.get("assessment_json") else None
        r["metrics"] = json.loads(r.pop("metrics_json")) if r.get("metrics_json") else None
    return rows


def _band_sql(tm: float, th: float, col: str = "a.risk_score") -> str:
    return f"CASE WHEN {col} >= {float(th)} THEN 'High' WHEN {col} >= {float(tm)} THEN 'Medium' ELSE 'Low' END"


# ---------------------------------------------------------------- alerts
def list_alerts(con, band: str | None, split: str | None, status: str | None, q: str | None, limit: int, offset: int) -> dict:
    m = active_model(con)
    b = _band_sql(m["t_med"], m["t_high"])
    where, args = [f"({b}) <> 'Low'"], []
    if band in ("High", "Medium"):
        where.append(f"({b}) = ?"); args.append(band)
    if split in ("validation", "test"):
        where.append("t.split = ?"); args.append(split)
    if status == "new":
        where.append("i.investigation_id IS NULL")
    elif status in ("open", "suspicious", "likely_legitimate", "needs_further_review"):
        where.append("i.status = ?"); args.append(status)
    if q:
        where.append("(t.src_account_id LIKE ? OR t.beneficiary_id LIKE ? OR t.device_id LIKE ? OR CAST(t.txn_id AS TEXT) = ?)")
        args += [f"%{q}%", f"%{q}%", f"%{q}%", q]
    sql_from = "FROM alert a JOIN txn t ON t.txn_id=a.txn_id LEFT JOIN investigation i ON i.alert_id=a.alert_id WHERE " + " AND ".join(where)
    total = con.execute("SELECT COUNT(*) c " + sql_from, args).fetchone()["c"]
    rows = con.execute(
        f"SELECT a.alert_id, a.txn_id, a.risk_score, ({b}) AS band, t.ts, t.step, t.txn_type, t.amount, t.src_account_id, "
        f"t.beneficiary_id, t.merchant_id, t.device_id, t.split, a.top_reasons, i.investigation_id, i.status AS inv_status "
        + sql_from + " ORDER BY a.risk_score DESC, a.alert_id LIMIT ? OFFSET ?", args + [limit, offset]).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["top_reasons"] = json.loads(d["top_reasons"])
        d["receiver"] = d.pop("beneficiary_id") or d.pop("merchant_id")
        d.pop("merchant_id", None)
        d["status"] = d.pop("inv_status") or "new"
        out.append(d)
    counts = {r["b"]: r["c"] for r in con.execute(
        f"SELECT ({b}) b, COUNT(*) c FROM alert a GROUP BY b")}
    return dict(total=total, items=out, band_counts=counts, thresholds=dict(t_med=m["t_med"], t_high=m["t_high"], model_version_id=m["model_version_id"], algorithm=m["algorithm"]))


def case(con, alert_id: int) -> dict:
    m = active_model(con)
    a = con.execute("SELECT * FROM alert WHERE alert_id=?", (alert_id,)).fetchone()
    if not a:
        raise ServiceError("Alert not found", 404)
    t = con.execute("SELECT * FROM txn WHERE txn_id=?", (a["txn_id"],)).fetchone()
    cust = con.execute("SELECT c.* FROM account ac JOIN customer c ON c.customer_id=ac.customer_id WHERE ac.account_id=?", (t["src_account_id"],)).fetchone()
    ben = con.execute("SELECT * FROM beneficiary WHERE beneficiary_id=?", (t["beneficiary_id"],)).fetchone() if t["beneficiary_id"] else None
    dev_accts = con.execute("SELECT COUNT(DISTINCT src_account_id) c FROM txn WHERE device_id=?", (t["device_id"],)).fetchone()["c"]
    ben_senders = con.execute("SELECT COUNT(DISTINCT src_account_id) c FROM txn WHERE beneficiary_id=?", (t["beneficiary_id"],)).fetchone()["c"] if t["beneficiary_id"] else 0
    inv = con.execute("SELECT * FROM investigation WHERE alert_id=?", (alert_id,)).fetchone()
    reviews = [dict(r) for r in con.execute(
        "SELECT r.* FROM review r JOIN investigation i ON i.investigation_id=r.investigation_id WHERE i.alert_id=? ORDER BY r.review_id DESC", (alert_id,))] if inv else []
    band = str(band_fn(a["risk_score"], m["t_med"], m["t_high"]))
    return dict(
        alert=dict(alert_id=alert_id, txn_id=a["txn_id"], risk_score=a["risk_score"], band=band,
                   reasons=json.loads(a["top_reasons"]), model_version_id=a["model_version_id"]),
        txn=dict(txn_id=t["txn_id"], ts=t["ts"], step=t["step"], type=t["txn_type"], amount=t["amount"],
                 sender=t["src_account_id"], receiver=t["beneficiary_id"] or t["merchant_id"], device=t["device_id"],
                 sender_balance_before=t["old_bal_orig"], receiver_balance_before=t["old_bal_dest"], split=t["split"]),
        facts=dict(customer=dict(cust) if cust else None,
                   beneficiary=dict(first_seen=ben["first_seen_ts"], type=ben["beneficiary_type"], distinct_senders_all_time=ben_senders) if ben else None,
                   device=dict(accounts_all_time=dev_accts)),
        investigation=dict(inv) if inv else None, reviews=reviews,
        links=linking.related(con, a["txn_id"]),
        notice="Links and scores are leads, not proof. A human decides.")


# ---------------------------------------------------------------- investigations and reviews
def open_investigation(con, alert_id: int, who: str) -> dict:
    if not con.execute("SELECT 1 FROM alert WHERE alert_id=?", (alert_id,)).fetchone():
        raise ServiceError("Alert not found", 404)
    r = con.execute("SELECT * FROM investigation WHERE alert_id=?", (alert_id,)).fetchone()
    if r:
        return dict(r)
    cur = con.execute("INSERT INTO investigation (alert_id, opened_by) VALUES (?,?)", (alert_id, who))
    con.commit()
    return dict(con.execute("SELECT * FROM investigation WHERE investigation_id=?", (cur.lastrowid,)).fetchone())


def add_review(con, alert_id: int, outcome: str, reviewer: str, note: str | None, source: str = "human") -> dict:
    if outcome not in OUTCOMES:
        raise ServiceError("outcome must be suspicious, likely_legitimate or needs_further_review")
    inv = open_investigation(con, alert_id, reviewer)
    cur = con.execute("INSERT INTO review (investigation_id,outcome,reviewer,note,is_confirmed,source) VALUES (?,?,?,?,?,?)",
                      (inv["investigation_id"], outcome, reviewer, (note or "").strip()[:500] or None, OUTCOMES[outcome], source))
    con.execute("UPDATE investigation SET status=? WHERE investigation_id=?", (outcome, inv["investigation_id"]))
    con.commit()
    return dict(con.execute("SELECT * FROM review WHERE review_id=?", (cur.lastrowid,)).fetchone())


def _latest_decisive(con, source: str | None = None):
    m = active_model(con)
    b = _band_sql(m["t_med"], m["t_high"])
    q = f"""SELECT r.review_id, r.outcome, r.source, r.reviewer, r.created_at, r.note, a.alert_id, a.txn_id, a.risk_score, ({b}) AS band, t.is_fraud_label AS label, t.step
            FROM review r JOIN investigation i ON i.investigation_id=r.investigation_id JOIN alert a ON a.alert_id=i.alert_id JOIN txn t ON t.txn_id=a.txn_id
            WHERE r.review_id = (SELECT MAX(review_id) FROM review WHERE investigation_id=r.investigation_id)"""
    if source:
        q += f" AND r.source = '{source}'"
    return [dict(r) for r in con.execute(q)]


def feedback_summary(con) -> dict:
    rows = _latest_decisive(con)
    by_band = {}
    for bnd in ("High", "Medium", "Low"):
        g = [r for r in rows if r["band"] == bnd]
        s = sum(r["outcome"] == "suspicious" for r in g); l = sum(r["outcome"] == "likely_legitimate" for r in g)
        n = sum(r["outcome"] == "needs_further_review" for r in g)
        lo, hi = D.wilson(s, s + l)
        by_band[bnd] = dict(suspicious=s, likely_legitimate=l, needs_further_review=n, decisive=s + l,
                            precision=(s / (s + l)) if s + l else None, ci=[lo, hi])
    decisive = [r for r in rows if r["outcome"] != "needs_further_review"]
    # how well reviewer verdicts agree with the late label (only meaningful once labels have matured)
    matured = [r for r in decisive if r["step"] <= C.N_STEPS - C.LABEL_DELAY]
    agree = sum((r["outcome"] == "suspicious") == (r["label"] == 1) for r in matured)
    return dict(total_reviews=len(rows), by_source={s: sum(r["source"] == s for r in rows) for s in ("human", "simulated")},
                by_band=by_band, outcomes={o: sum(r["outcome"] == o for r in rows) for o in OUTCOMES},
                label_agreement=dict(n=len(matured), agree=agree, rate=(agree / len(matured)) if matured else None),
                caveat="Reviewed alerts are the highest-ranked ones, so this sample is biased toward easy-to-spot cases. Use it to prompt a check, not as a precision estimate for all alerts.")


def recent_reviews(con, limit: int = 30) -> list[dict]:
    rows = con.execute(
        "SELECT r.review_id, r.outcome, r.reviewer, r.note, r.source, r.created_at, a.alert_id, a.txn_id, t.src_account_id, t.amount "
        "FROM review r JOIN investigation i ON i.investigation_id=r.investigation_id JOIN alert a ON a.alert_id=i.alert_id "
        "JOIN txn t ON t.txn_id=a.txn_id ORDER BY r.review_id DESC LIMIT ?", (limit,)).fetchall()
    return [dict(r) for r in rows]


def simulate_feedback(con, n: int, seed: int | None = None) -> dict:
    """Demo of DELAYED feedback: reviews arrive for alerts whose labels have matured. Clearly tagged 'simulated'."""
    rnd = random.Random(seed if seed is not None else C.SEED + int(con.execute("SELECT COUNT(*) c FROM review").fetchone()["c"]))
    m = active_model(con)
    b = _band_sql(m["t_med"], m["t_high"])
    cand = con.execute(
        f"SELECT a.alert_id, t.is_fraud_label label FROM alert a JOIN txn t ON t.txn_id=a.txn_id LEFT JOIN investigation i ON i.alert_id=a.alert_id "
        f"WHERE i.investigation_id IS NULL AND ({b}) <> 'Low' AND t.step <= ? AND t.split IN ('validation','test')",
        (C.N_STEPS - C.LABEL_DELAY,)).fetchall()
    rnd.shuffle(cand)
    done = 0
    for r in cand[: max(0, min(n, 200))]:
        flip = rnd.random() < 0.08
        lab = (r["label"] == 1) != flip
        outcome = "suspicious" if lab else "likely_legitimate"
        if rnd.random() < 0.05:
            outcome = "needs_further_review"
        add_review(con, r["alert_id"], outcome, "simulated-reviewer", "Simulated late-confirmed outcome (demo only).", "simulated")
        done += 1
    return dict(added=done, available=len(cand), note="Simulated reviewers follow the late label with 8% noise. They are tagged 'simulated' everywhere.")


# ---------------------------------------------------------------- drift
def drift(con, preset: str | None, ref: tuple[int, int] | None, cur: tuple[int, int] | None) -> dict:
    m = active_model(con)
    if preset and preset in WINDOWS:
        w = WINDOWS[preset]; ref, cur = w["ref"], w["cur"]
    if not ref or not cur:
        w = WINDOWS["validation_vs_test"]; ref, cur = w["ref"], w["cur"]
    for a, b in (ref, cur):
        if not (1 <= a < b <= C.N_STEPS):
            raise ServiceError("Window must satisfy 1 <= start < end <= %d" % C.N_STEPS)
    res = D.compare(frame(), ref, cur, m["t_med"])
    res["presets"] = {k: dict(label=v["label"], ref=v["ref"], cur=v["cur"]) for k, v in WINDOWS.items()}
    res["model_version_id"] = m["model_version_id"]
    return res


def save_drift_report(con, ref, cur) -> dict:
    res = drift(con, None, ref, cur)
    rw, cw = f"{ref[0]}-{ref[1]}", f"{cur[0]}-{cur[1]}"
    rows = [(res["model_version_id"], f["label"], f["psi"], f["ks"], f["status"], rw, cw) for f in res["features"]]
    rows.append((res["model_version_id"], "Alert rate (ratio)", None, None, "changed" if res["verdict"]["alert_rate_changed"] else "stable", rw, cw))
    con.executemany("INSERT INTO drift_report (model_version_id,metric_name,psi,ks_stat,status,ref_window,cur_window) VALUES (?,?,?,?,?,?,?)", rows)
    con.commit()
    return dict(saved=len(rows), ref_window=rw, cur_window=cw)


# ---------------------------------------------------------------- thresholds (human-approved changes only)
def assess(con, t_med: float, t_high: float) -> dict:
    m = active_model(con)
    df = frame()
    out = {}
    for name, (a, b) in dict(validation=(C.TRAIN_END + 1, C.VAL_END), test=(C.VAL_END + 1, C.N_STEPS - C.LABEL_DELAY)).items():
        w = df[(df.step >= a) & (df.step <= b)]
        y = (w.label == 1).to_numpy(); s = w.risk_score.to_numpy()
        def cm(t):
            p = s >= t; tp = int((p & y).sum()); fp = int((p & ~y).sum()); fn = int((~p & y).sum())
            return dict(alerts=int(p.sum()), tp=tp, fp=fp, fn=fn, precision=(tp / (tp + fp)) if tp + fp else None, recall=(tp / (tp + fn)) if tp + fn else None,
                        alerts_per_1000=float(p.mean() * 1000))
        out[name] = dict(window=[a, b], current=cm(m["t_med"]), candidate=cm(t_med), n=int(len(w)), n_fraud=int(y.sum()))
    rev = feedback_summary(con)
    med = rev["by_band"]["Medium"]
    return dict(windows=out, reviewed_medium=med,
                limitations=[
                    "Evaluated on simulated data. A threshold that looks good here has not been tested on real transactions.",
                    "The test window is where the fraud tactic changed, so recall there is partly a measure of the new pattern, not just of the threshold.",
                    "Labels in the last %dh have not matured and are excluded." % C.LABEL_DELAY,
                    "Reviewer verdicts cover only alerts someone opened, which skews toward high scores.",
                    "Lowering a threshold raises investigator workload; raising it can hide fraud that is not yet labelled.",
                ])


def propose(con, t_med: float, t_high: float, rationale: str, who: str) -> dict:
    m = active_model(con)
    if not (0 < t_med <= t_high < 1):
        raise ServiceError("Thresholds must satisfy 0 < medium <= high < 1")
    if len((rationale or "").strip()) < 15:
        raise ServiceError("Give a rationale of at least 15 characters; it is shown to the approver")
    a = assess(con, t_med, t_high)
    cur = con.execute(
        "INSERT INTO model_version (algorithm,t_med,t_high,status,parent_model_version_id,rationale,limitations,assessment_json,metrics_json) VALUES (?,?,?,?,?,?,?,?,?)",
        (m["algorithm"], t_med, t_high, "proposed", m["model_version_id"], f"{rationale.strip()} (proposed by {who})",
         " | ".join(a["limitations"]), json.dumps(a, default=float), m["metrics_json"]))
    con.commit()
    return dict(model_version_id=cur.lastrowid, assessment=a)


def decide(con, mv_id: int, approve: bool, who: str, reason: str | None = None) -> dict:
    r = con.execute("SELECT * FROM model_version WHERE model_version_id=?", (mv_id,)).fetchone()
    if not r or r["status"] != "proposed":
        raise ServiceError("Only a 'proposed' version can be decided", 409)
    if approve:
        cur = active_model(con)
        con.execute("UPDATE model_version SET status='superseded' WHERE model_version_id=?", (cur["model_version_id"],))
        con.execute("UPDATE model_version SET status='approved', approved_by=? WHERE model_version_id=?", (who, mv_id))
    else:
        con.execute("UPDATE model_version SET status='rejected', rationale=rationale || ? WHERE model_version_id=?",
                    (f" | Rejected by {who}: {(reason or 'no reason given').strip()[:200]}", mv_id))
    con.commit()
    return dict(model_version_id=mv_id, status="approved" if approve else "rejected", decided_by=who)


# ---------------------------------------------------------------- overview + audit
def overview(con) -> dict:
    m = active_model(con)
    mj = metrics_json()
    b = _band_sql(m["t_med"], m["t_high"])
    bands = {r["b"]: r["c"] for r in con.execute(f"SELECT ({b}) b, COUNT(*) c FROM alert a GROUP BY b")}
    reviewed = con.execute("SELECT COUNT(DISTINCT investigation_id) c FROM review").fetchone()["c"]
    d = drift(con, "validation_vs_test", None, None)
    champ = mj["models"][mj["champion"]]
    series = D.daily_series(frame(), m["t_med"], C.LABEL_DELAY)
    return dict(
        source=mj["source"], rows=mj["generated_rows"], fraud_rows=mj["fraud_rows"], fraud_rate=mj["fraud_rate"],
        splits=mj["splits"], champion=mj["champion"], active=dict(model_version_id=m["model_version_id"], algorithm=m["algorithm"], t_med=m["t_med"], t_high=m["t_high"], status=m["status"], approved_by=m["approved_by"]),
        alerts=dict(high=bands.get("High", 0), medium=bands.get("Medium", 0)), reviewed=reviewed,
        test=champ["test"], validation=champ["validation"], baseline=mj["models"]["logistic_regression"]["test"] if mj["champion"] != "logistic_regression" else None,
        drift=dict(headline=d["verdict"]["headline"], needs_review=d["verdict"]["needs_review"], alert_rate_ratio=d["alert_rate_ratio"]),
        series=series)


def audit(con, limit: int = 40) -> list[dict]:
    ev = []
    for r in con.execute("SELECT r.review_id, r.outcome, r.reviewer, r.source, r.created_at, a.alert_id FROM review r JOIN investigation i ON i.investigation_id=r.investigation_id JOIN alert a ON a.alert_id=i.alert_id ORDER BY r.review_id DESC LIMIT ?", (limit,)):
        ev.append(dict(at=r["created_at"], who=r["reviewer"], kind="review" + (" (simulated)" if r["source"] == "simulated" else ""),
                       text=f"Recorded '{r['outcome'].replace('_', ' ')}' on alert #{r['alert_id']}"))
    for r in con.execute("SELECT * FROM model_version WHERE status IN ('proposed','approved','rejected','superseded') AND parent_model_version_id IS NOT NULL ORDER BY model_version_id DESC LIMIT ?", (limit,)):
        ev.append(dict(at=r["created_at"], who=r["approved_by"] or "system", kind="threshold " + r["status"],
                       text=f"Version {r['model_version_id']}: medium {r['t_med']:.4f}, high {r['t_high']:.4f}"))
    ev.sort(key=lambda e: e["at"], reverse=True)
    return ev[:limit]
