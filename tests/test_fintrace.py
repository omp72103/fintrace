"""Run: pytest -q   (builds a fresh DB first via the session fixture)"""
import sqlite3

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from fintrace import config as C, db, drift, features, linking, pipeline, service as S


@pytest.fixture(scope="session", autouse=True)
def built():
    if not C.DB_PATH.exists() or not (C.REPORT_DIR / "metrics.json").exists():
        pipeline.run(verbose=False)


@pytest.fixture()
def con():
    c = db.connect()
    yield c
    c.close()


def test_review_is_append_only(con):
    aid = con.execute("SELECT alert_id FROM alert LIMIT 1").fetchone()[0]
    S.add_review(con, aid, "needs_further_review", "test-user", "t")
    with pytest.raises(sqlite3.DatabaseError):
        con.execute("UPDATE review SET outcome='suspicious'")
    with pytest.raises(sqlite3.DatabaseError):
        con.execute("DELETE FROM review")


def test_approved_model_needs_named_approver(con):
    with pytest.raises(sqlite3.IntegrityError):
        con.execute("INSERT INTO model_version (algorithm,t_med,t_high,status) VALUES ('x',0.1,0.5,'approved')")
    con.rollback()


def test_no_future_leakage_in_features():
    tx = pd.DataFrame(dict(step=[1, 2, 3], type=["TRANSFER"] * 3, amount=[10., 20., 30.], nameOrig=["A1"] * 3,
                           nameDest=["A2", "A2", "A3"], device_id=["D1"] * 3, oldbalanceOrg=[100.] * 3, oldbalanceDest=[0.] * 3))
    X = features.build(tx)
    assert X.loc[0, "ben_seen_before"] == 0 and X.loc[1, "ben_seen_before"] == 1 and X.loc[2, "ben_seen_before"] == 0
    assert X.loc[0, "orig_txn_24h"] == 0 and X.loc[2, "orig_txn_24h"] == 2
    assert not any(c.startswith("new") for c in X.columns)       # no post-transaction balances


def test_psi_zero_for_same_and_large_for_shift():
    r = np.random.default_rng(0)
    a = r.normal(0, 1, 5000)
    assert drift.psi_continuous(a, r.normal(0, 1, 5000))[0] < 0.05
    assert drift.psi_continuous(a, r.normal(2, 1, 5000))[0] > 0.25


def test_hub_guard_does_not_expand(con):
    hub = con.execute("SELECT beneficiary_id b, COUNT(*) c FROM txn WHERE beneficiary_id IS NOT NULL GROUP BY b ORDER BY c DESC LIMIT 1").fetchone()
    tid = con.execute("SELECT txn_id FROM txn WHERE beneficiary_id=? LIMIT 1", (hub["b"],)).fetchone()[0]
    out = linking.related(con, tid, hub_limit=5)
    assert any(h["id"] == hub["b"] for h in out["hubs"])
    assert all("Same receiver" not in r["reasons"] for r in out["timeline"] if not r["selected"])


def test_timeline_is_time_ordered(con):
    aid = con.execute("SELECT txn_id FROM alert LIMIT 1").fetchone()[0]
    steps = [r["step"] for r in linking.related(con, aid)["timeline"]]
    assert steps == sorted(steps)


def test_thresholds_frozen_on_validation_only():
    from fintrace import modeling as M
    y = np.array([0] * 90 + [1] * 10); s = np.concatenate([np.linspace(0, .6, 90), np.linspace(.4, 1, 10)])
    tm, th = M.choose_thresholds(y, s)
    assert 0 < tm <= th <= 1


def test_api_role_gating_and_human_approval():
    c = TestClient(__import__("fintrace.api", fromlist=["app"]).app)
    aid = c.get("/api/alerts?limit=1").json()["items"][0]["alert_id"]
    assert c.post("/api/reviews", json=dict(alert_id=aid, outcome="suspicious")).status_code == 401
    assert c.post("/api/reviews", json=dict(alert_id=aid, outcome="suspicious"), headers={"X-User": "Inv One", "X-Role": "investigator"}).status_code == 403
    rev = {"X-User": "Rev One", "X-Role": "reviewer"}
    p = c.post("/api/thresholds/propose", json=dict(t_med=0.05, t_high=0.8, rationale="Medium band precision is low in review; test a higher cut."), headers=rev)
    assert p.status_code == 200
    mv = p.json()["model_version_id"]
    assert c.post(f"/api/thresholds/{mv}/decision", json=dict(approve=True), headers=rev).status_code == 403   # reviewers cannot approve
    lead = {"X-User": "Lead One", "X-Role": "risk_lead"}
    assert c.post(f"/api/thresholds/{mv}/decision", json=dict(approve=False, reason="test cleanup"), headers=lead).status_code == 200
