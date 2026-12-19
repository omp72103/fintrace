"""Load the transaction log into SQLite.

Source order: data/raw/paysim.csv (real PaySim, if you place it there) else the synthetic generator.
A real PaySim file has no devices; a labelled synthetic personal device is attached per account so linking can run.
"""
from __future__ import annotations

from datetime import timedelta

import numpy as np
import pandas as pd

from . import config as C
from .generate import generate


def load_source(max_rows: int | None = None) -> tuple[dict[str, pd.DataFrame], str]:
    raw = C.RAW_DIR / "paysim.csv"
    if raw.exists():
        tx = pd.read_csv(raw)
        need = {"step", "type", "amount", "nameOrig", "oldbalanceOrg", "newbalanceOrig", "nameDest",
                "oldbalanceDest", "newbalanceDest", "isFraud"}
        missing = need - set(tx.columns)
        if missing:
            raise ValueError(f"data/raw/paysim.csv is missing PaySim columns: {sorted(missing)}")
        if max_rows:
            tx = tx.head(max_rows)
        tx = tx.sort_values("step", kind="stable").reset_index(drop=True)
        if "isFlaggedFraud" not in tx:
            tx["isFlaggedFraud"] = 0
        if "device_id" not in tx:
            codes = {a: f"D{i:07d}" for i, a in enumerate(tx["nameOrig"].unique(), 1)}
            tx["device_id"] = tx["nameOrig"].map(codes)
        tx.insert(0, "txn_id", np.arange(1, len(tx) + 1))
        accts = pd.unique(pd.concat([tx["nameOrig"], tx.loc[tx["type"] == "TRANSFER", "nameDest"]]))
        dev = pd.DataFrame({"device_id": tx["device_id"].unique()})
        dev["device_scenario"] = "personal"; dev["is_synthetic"] = 1
        ent = dict(txn=tx,
                   customer=pd.DataFrame({"customer_id": [f"C-{a}" for a in accts], "age_band": None, "segment": None, "kyc_level": None}),
                   account=pd.DataFrame({"account_id": accts, "customer_id": [f"C-{a}" for a in accts], "source_ref": "paysim"}),
                   device=dev,
                   merchant=pd.DataFrame({"merchant_id": tx.loc[tx["nameDest"].str.startswith("M"), "nameDest"].unique(), "source_ref": "paysim"}))
        return ent, "paysim"
    return generate(), "synthetic-paysim-schema"


def to_db(con, ent: dict[str, pd.DataFrame]) -> None:
    tx = ent["txn"].copy()
    ts = [(C.BASE_TS + timedelta(hours=int(s))).strftime("%Y-%m-%d %H:%M") for s in tx["step"]]
    tx["ts"] = ts
    is_m = tx["nameDest"].str.startswith("M")
    tx["merchant_id"] = np.where(is_m, tx["nameDest"], None)
    tx["beneficiary_id"] = np.where(~is_m, tx["nameDest"], None)

    # accounts must exist for every sender and every account-type receiver
    acct = ent["account"]
    known = set(acct["account_id"])
    extra = sorted((set(tx["nameOrig"]) | set(tx.loc[~is_m & tx["nameDest"].str.startswith("A"), "nameDest"])) - known)
    if extra:
        cust_extra = pd.DataFrame({"customer_id": [f"C-{a}" for a in extra], "age_band": None, "segment": None, "kyc_level": None})
        ent["customer"] = pd.concat([ent["customer"], cust_extra], ignore_index=True)
        acct = pd.concat([acct, pd.DataFrame({"account_id": extra, "customer_id": [f"C-{a}" for a in extra], "source_ref": "derived"})], ignore_index=True)

    first = tx.loc[~is_m].groupby("nameDest")["ts"].min()
    ben = pd.DataFrame({"beneficiary_id": first.index, "first_seen_ts": first.values})
    ben["beneficiary_type"] = np.where(ben["beneficiary_id"].str.startswith("A"), "account", "agent")
    ben["account_id"] = np.where(ben["beneficiary_type"] == "account", ben["beneficiary_id"], None)

    cust = ent["customer"].copy(); cust["is_synthetic"] = 1
    con.executemany("INSERT OR IGNORE INTO customer VALUES (?,?,?,?,?)", cust[["customer_id", "age_band", "segment", "kyc_level", "is_synthetic"]].values.tolist())
    con.executemany("INSERT OR IGNORE INTO account VALUES (?,?,?)", acct[["account_id", "customer_id", "source_ref"]].values.tolist())
    con.executemany("INSERT OR IGNORE INTO device VALUES (?,?,?)", ent["device"][["device_id", "device_scenario", "is_synthetic"]].values.tolist())
    con.executemany("INSERT OR IGNORE INTO merchant VALUES (?,?)", ent["merchant"][["merchant_id", "source_ref"]].values.tolist())
    con.executemany("INSERT OR IGNORE INTO beneficiary VALUES (?,?,?,?)", ben[["beneficiary_id", "account_id", "beneficiary_type", "first_seen_ts"]].values.tolist())

    from .modeling import split_of
    tx["split"] = split_of(tx["step"].to_numpy())
    cols = ["txn_id", "step", "ts", "type", "amount", "nameOrig", "beneficiary_id", "merchant_id", "device_id",
            "oldbalanceOrg", "oldbalanceDest", "isFraud", "split"]
    con.executemany(
        "INSERT INTO txn (txn_id,step,ts,txn_type,amount,src_account_id,beneficiary_id,merchant_id,device_id,old_bal_orig,old_bal_dest,is_fraud_label,split) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        tx[cols].astype(object).where(tx[cols].notna(), None).values.tolist())
    con.commit()
