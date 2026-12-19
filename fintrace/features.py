"""Past-only feature engineering.

LEAKAGE CONTROL
  * Every feature for transaction t uses only transactions that appear BEFORE t in the ordered log.
  * Post-transaction balances (newbalanceOrig/newbalanceDest) are never used; they leak the label in PaySim.
  * isFlaggedFraud (PaySim's own rule) is not used either.
"""
from __future__ import annotations

from collections import Counter, defaultdict, deque

import numpy as np
import pandas as pd

TYPES = ["PAYMENT", "CASH_IN", "CASH_OUT", "TRANSFER", "DEBIT"]

FEATURES = [
    "amount_log", "hour_of_day", "t_PAYMENT", "t_CASH_IN", "t_CASH_OUT", "t_TRANSFER", "t_DEBIT",
    "old_bal_orig_log", "amount_to_balance", "drains_account",
    "old_bal_dest_log", "dest_zero_balance",
    "orig_txn_24h", "amount_vs_history", "ben_seen_before", "ben_age_log", "ben_distinct_senders_72h",
    "dev_seen_before", "dev_age_log", "dev_distinct_accounts_72h", "inflow_24h_log", "amount_vs_inflow",
]

LABELS = {
    "amount_log": "Transaction amount", "hour_of_day": "Hour of day",
    "t_PAYMENT": "Type: payment", "t_CASH_IN": "Type: cash-in", "t_CASH_OUT": "Type: cash-out",
    "t_TRANSFER": "Type: transfer", "t_DEBIT": "Type: debit",
    "old_bal_orig_log": "Sender balance before", "amount_to_balance": "Amount vs sender balance",
    "drains_account": "Empties the account", "old_bal_dest_log": "Receiver balance before",
    "dest_zero_balance": "Receiver had zero balance", "orig_txn_24h": "Sender activity, last 24h",
    "amount_vs_history": "Amount vs sender's usual", "ben_seen_before": "Sender paid this receiver before",
    "ben_age_log": "How long receiver has been seen", "ben_distinct_senders_72h": "Different senders paying receiver, 72h",
    "dev_seen_before": "Device used by this account before", "dev_age_log": "How long device has been seen",
    "dev_distinct_accounts_72h": "Different accounts on this device, 72h",
    "inflow_24h_log": "Money received by sender, last 24h", "amount_vs_inflow": "Amount vs money just received",
}


def build(tx: pd.DataFrame) -> pd.DataFrame:
    """tx needs: step, type, amount, nameOrig, nameDest, device_id, oldbalanceOrg, oldbalanceDest (ordered by txn_id)."""
    n = len(tx)
    step = tx["step"].to_numpy()
    typ = tx["type"].to_numpy()
    amt = tx["amount"].to_numpy(dtype=float)
    orig = tx["nameOrig"].to_numpy()
    dest = tx["nameDest"].to_numpy()
    dev = tx["device_id"].to_numpy()
    obo = tx["oldbalanceOrg"].to_numpy(dtype=float)
    obd = tx["oldbalanceDest"].to_numpy(dtype=float)

    orig_txn_24h = np.zeros(n)
    amount_vs_history = np.ones(n)
    ben_seen = np.zeros(n)
    ben_age = np.zeros(n)
    ben_senders = np.zeros(n)
    dev_seen = np.zeros(n)
    dev_age = np.zeros(n)
    dev_accts = np.zeros(n)
    inflow24 = np.zeros(n)

    orig_hist: dict = defaultdict(deque)      # (step, amount) within 168h
    orig_sum: dict = defaultdict(float)
    paid: dict = defaultdict(set)             # orig -> dests already paid
    dest_first: dict = {}
    dest_recent: dict = defaultdict(deque)    # (step, orig) within 72h
    dest_cnt: dict = defaultdict(Counter)
    dev_first: dict = {}
    acct_devs: dict = defaultdict(set)
    dev_recent: dict = defaultdict(deque)
    dev_cnt: dict = defaultdict(Counter)
    inflow: dict = defaultdict(deque)         # dest account -> (step, amount) within 24h
    inflow_sum: dict = defaultdict(float)

    for i in range(n):
        s, o, d, v, a = step[i], orig[i], dest[i], dev[i], amt[i]

        h = orig_hist[o]
        while h and h[0][0] < s - 168:
            orig_sum[o] -= h[0][1]
            h.popleft()
        c24 = sum(1 for (hs, _) in h if hs >= s - 24)
        orig_txn_24h[i] = c24
        amount_vs_history[i] = a / (orig_sum[o] / len(h) + 1.0) if h else 1.0

        ben_seen[i] = 1.0 if d in paid[o] else 0.0
        ben_age[i] = min(s - dest_first[d], 168) if d in dest_first else 0.0   # capped at 7 days: otherwise age grows with the log's own length and looks like drift
        q = dest_recent[d]
        while q and q[0][0] < s - 72:
            _, oo = q.popleft()
            dest_cnt[d][oo] -= 1
            if dest_cnt[d][oo] <= 0:
                del dest_cnt[d][oo]
        ben_senders[i] = len(dest_cnt[d])

        dev_seen[i] = 1.0 if v in acct_devs[o] else 0.0
        dev_age[i] = min(s - dev_first[v], 168) if v in dev_first else 0.0
        q = dev_recent[v]
        while q and q[0][0] < s - 72:
            _, oo = q.popleft()
            dev_cnt[v][oo] -= 1
            if dev_cnt[v][oo] <= 0:
                del dev_cnt[v][oo]
        dev_accts[i] = len(dev_cnt[v])

        iq = inflow[o]
        while iq and iq[0][0] < s - 24:
            inflow_sum[o] -= iq[0][1]
            iq.popleft()
        inflow24[i] = max(inflow_sum[o], 0.0)

        # ---- update state AFTER computing features for this row ----
        h.append((s, a)); orig_sum[o] += a
        paid[o].add(d)
        dest_first.setdefault(d, s)
        dest_recent[d].append((s, o)); dest_cnt[d][o] += 1
        dev_first.setdefault(v, s)
        acct_devs[o].add(v)
        dev_recent[v].append((s, o)); dev_cnt[v][o] += 1
        if typ[i] == "TRANSFER":
            inflow[d].append((s, a)); inflow_sum[d] += a

    X = pd.DataFrame(index=tx.index)
    X["amount_log"] = np.log1p(amt)
    X["hour_of_day"] = step % 24
    for t in TYPES:
        X[f"t_{t}"] = (typ == t).astype(float)
    X["old_bal_orig_log"] = np.log1p(np.maximum(obo, 0))
    X["amount_to_balance"] = np.clip(amt / (obo + 1.0), 0, 5)
    X["drains_account"] = ((amt >= 0.98 * obo) & (obo > 0)).astype(float)
    X["old_bal_dest_log"] = np.log1p(np.maximum(obd, 0))
    X["dest_zero_balance"] = (obd == 0).astype(float)
    X["orig_txn_24h"] = orig_txn_24h
    X["amount_vs_history"] = np.clip(amount_vs_history, 0, 50)
    X["ben_seen_before"] = ben_seen
    X["ben_age_log"] = np.log1p(ben_age)
    X["ben_distinct_senders_72h"] = ben_senders
    X["dev_seen_before"] = dev_seen
    X["dev_age_log"] = np.log1p(dev_age)
    X["dev_distinct_accounts_72h"] = dev_accts
    X["inflow_24h_log"] = np.log1p(inflow24)
    X["amount_vs_inflow"] = np.clip(amt / (inflow24 + 1.0), 0, 20)
    return X[FEATURES]


def reason_text(feature: str, value: float, raw: dict | None = None) -> str:
    """Plain-language reason for a feature value. Wording is conditional ("looks like"), never accusatory."""
    v = value
    if feature == "amount_to_balance":
        return f"Amount is {v:.0%} of the sender's balance before the payment"
    if feature == "drains_account":
        return "Payment empties (or nearly empties) the sender's account" if v >= 1 else "Does not empty the account"
    if feature == "dev_seen_before":
        return "Device has not been used by this account before" if v < 1 else "Device is one this account has used before"
    if feature == "dev_distinct_accounts_72h":
        return f"{int(v)} different account(s) used this device in the last 72h"
    if feature == "dev_age_log":
        return "Device was first seen only now" if v < 0.1 else f"Device first seen {np.expm1(v):.0f}h ago"
    if feature == "ben_seen_before":
        return "Sender has not paid this receiver before" if v < 1 else "Sender has paid this receiver before"
    if feature == "ben_age_log":
        return "Receiver appears for the first time" if v < 0.1 else f"Receiver first seen {np.expm1(v):.0f}h ago"
    if feature == "ben_distinct_senders_72h":
        return f"{int(v)} different sender(s) paid this receiver in the last 72h"
    if feature == "inflow_24h_log":
        return f"Sender received about {np.expm1(v):,.0f} in the last 24h"
    if feature == "amount_vs_inflow":
        return f"Amount is {v:.1f}x the money the sender just received"
    if feature == "amount_vs_history":
        return f"Amount is {v:.1f}x the sender's usual amount"
    if feature == "amount_log":
        return f"Transaction amount is about {np.expm1(v):,.0f}"
    if feature == "old_bal_orig_log":
        return f"Sender balance before was about {np.expm1(v):,.0f}"
    if feature == "old_bal_dest_log":
        return f"Receiver balance before was about {np.expm1(v):,.0f}"
    if feature == "dest_zero_balance":
        return "Receiver account had a zero balance" if v >= 1 else "Receiver account already held money"
    if feature == "orig_txn_24h":
        return f"Sender made {int(v)} earlier transaction(s) in the last 24h"
    if feature == "hour_of_day":
        return f"Occurred around {int(v):02d}:00 (simulated clock)"
    if feature.startswith("t_"):
        return f"Transaction type is {feature[2:].replace('_', ' ').lower()}" if v >= 1 else f"Not a {feature[2:].replace('_',' ').lower()}"
    return LABELS.get(feature, feature)
