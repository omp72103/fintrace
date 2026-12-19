"""Synthetic data in the PaySim schema, plus a labelled synthetic entity supplement.

WHY THIS EXISTS
    The real PaySim file (Kaggle, ~6.36M rows) could not be downloaded in the build environment.
    The problem statement allows "responsibly generated synthetic data", so this module produces a
    smaller dataset with PaySim's column names and PaySim's fraud signature (an account is drained by a
    TRANSFER to a mule, and the mule then CASHES OUT). The output is NOT PaySim and no metric from it
    should be quoted as a PaySim result. If a real PaySim CSV is placed in data/raw/, ingest.py uses it.

WHAT IS SIMULATED (all of it synthetic)
    * ~6,000 customers with one account each, household-shared devices, favourite beneficiaries/merchants.
    * Pattern A "drain": an attacker on a shared ring device empties an account into a mule; the mule
      cashes out a few hours later. Present for the whole month.
    * Pattern B "low-and-slow": from step 585 attackers use fresh one-time devices and several smaller
      transfers to a different mule pool. This is a deliberate SUDDEN change in tactic, so the monitoring
      page has something real to find.
    * Seasonal surge from step 600: legitimate volume and amounts rise. This is deliberately NOT fraud:
      it creates data drift and extra false alerts, so the app has to show "change is not proof of fraud".
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import config as C

TYPES = ["PAYMENT", "CASH_IN", "CASH_OUT", "TRANSFER", "DEBIT"]
OUTFLOW = {"PAYMENT", "CASH_OUT", "TRANSFER", "DEBIT"}

N_CUST = 6000
N_MULES_A = 60
N_MULES_B = 90
N_AGENTS = 300
N_MERCHANTS = 400
N_RING_DEVICES = 14
N_LEGIT = 140_000
N_A_EVENTS = 260
N_B_EVENTS = 30
B_START = 585
SURGE_START = 600


def _hour_weights(n_steps: int) -> np.ndarray:
    steps = np.arange(1, n_steps + 1)
    hour = steps % 24
    base = 0.35 + 0.65 * np.exp(-((hour - 14) ** 2) / 40.0)       # daytime peak, quiet nights
    surge = np.where(steps >= SURGE_START, 1.30, 1.0)             # legitimate seasonal surge
    w = base * surge
    return w / w.sum()


def generate(seed: int = C.SEED) -> dict[str, pd.DataFrame]:
    rng = np.random.default_rng(seed)

    # ---------- entities ----------
    cust_ids = np.array([f"C{i:05d}" for i in range(1, N_CUST + 1)])
    acct_ids = np.array([f"A{i:05d}" for i in range(1, N_CUST + 1)])
    mule_a = np.array([f"A9{i:04d}" for i in range(N_MULES_A)])
    mule_b = np.array([f"A8{i:04d}" for i in range(N_MULES_B)])
    agents = np.array([f"G{i:04d}" for i in range(N_AGENTS)])
    merchants = np.array([f"M{i:04d}" for i in range(N_MERCHANTS)])

    # devices: personal, household-shared (legitimate sharing), ring (fraud), one-time (fraud B / rare legit)
    dev_scenario: dict[str, str] = {}
    main_dev = np.empty(N_CUST, dtype=object)
    second_dev = np.full(N_CUST, None, dtype=object)
    dcount = 0
    order = rng.permutation(N_CUST)
    shared_pairs = order[: int(N_CUST * 0.06)]
    for k in range(0, len(shared_pairs) - 1, 2):
        dcount += 1
        d = f"D{dcount:05d}"
        dev_scenario[d] = "household_shared"
        main_dev[shared_pairs[k]] = d
        main_dev[shared_pairs[k + 1]] = d
    for i in range(N_CUST):
        if main_dev[i] is None:
            dcount += 1
            d = f"D{dcount:05d}"
            dev_scenario[d] = "personal"
            main_dev[i] = d
        if rng.random() < 0.08:
            dcount += 1
            d = f"D{dcount:05d}"
            dev_scenario[d] = "personal"
            second_dev[i] = d
    ring_devs = np.array([f"D9{i:04d}" for i in range(N_RING_DEVICES)])
    for d in ring_devs:
        dev_scenario[str(d)] = "ring_shared"
    onetime_n = [0]

    def new_onetime() -> str:
        onetime_n[0] += 1
        d = f"D7{onetime_n[0]:05d}"
        dev_scenario[d] = "one_time"
        return d

    # favourites
    fav_ben = rng.integers(0, N_CUST, size=(N_CUST, 3))
    fav_agent = rng.integers(0, N_AGENTS, size=(N_CUST, 3))
    fav_merch = rng.integers(0, N_MERCHANTS, size=(N_CUST, 5))

    # ---------- legitimate event templates ----------
    w_cust = rng.pareto(2.2, N_CUST) + 0.4
    w_cust /= w_cust.sum()
    steps = rng.choice(np.arange(1, C.N_STEPS + 1), size=N_LEGIT, p=_hour_weights(C.N_STEPS))
    custs = rng.choice(N_CUST, size=N_LEGIT, p=w_cust)
    p_norm = np.array([0.42, 0.20, 0.24, 0.11, 0.03])
    p_surge = np.array([0.39, 0.19, 0.25, 0.14, 0.03])
    u = rng.random(N_LEGIT)
    types = np.where(
        steps >= SURGE_START,
        np.searchsorted(np.cumsum(p_surge), u),
        np.searchsorted(np.cumsum(p_norm), u),
    ).clip(0, 4)
    med = np.array([900, 8000, 5000, 9000, 3000], dtype=float)
    sig = np.array([1.0, 0.9, 1.0, 1.1, 0.8])
    amt = np.exp(np.log(med[types]) + sig[types] * rng.standard_normal(N_LEGIT))
    surge_mult = np.where((steps >= SURGE_START) & np.isin(types, [2, 3]), 1.35, 1.0)
    big_legit = (rng.random(N_LEGIT) < 0.04) & np.isin(types, [2, 3])      # rent, tuition, deposits: large but legitimate
    amt = amt * surge_mult * np.where(big_legit, 4.0, 1.0)
    drain_flag = (rng.random(N_LEGIT) < 0.05) & np.isin(types, [2, 3])   # legit "close/empty the account"
    new_ben_flag = rng.random(N_LEGIT) < 0.15                              # legit transfer to a new person
    new_dev_flag = rng.random(N_LEGIT) < 0.04                              # legit new device
    u_fav = rng.random(N_LEGIT)

    events: list[tuple] = []   # (step, seq, kind, payload)
    seq = 0
    for k in range(N_LEGIT):
        events.append((int(steps[k]), seq, "L", (int(custs[k]), int(types[k]), float(amt[k]),
                                                bool(drain_flag[k]), bool(new_ben_flag[k]),
                                                bool(new_dev_flag[k]), float(u_fav[k]))))
        seq += 1
    for _ in range(N_A_EVENTS):
        events.append((int(rng.integers(5, C.N_STEPS - 6)), seq, "A", (int(rng.integers(0, N_CUST)),)))
        seq += 1
    for _ in range(N_B_EVENTS):
        events.append((int(rng.integers(B_START, C.N_STEPS - 25)), seq, "B", (int(rng.integers(0, N_CUST)),)))
        seq += 1
    events.sort(key=lambda e: (e[0], e[1]))

    # ---------- simulate ----------
    bal: dict[str, float] = {a: float(np.exp(np.log(60000) + 1.0 * rng.standard_normal())) + 2000.0 for a in acct_ids}
    for m in list(mule_a) + list(mule_b):
        bal[str(m)] = 200.0
    dest_known_accounts = set(acct_ids) | set(mule_a) | set(mule_b)
    rows: list[dict] = []

    def pick_agent(ci: int | None = None) -> str:
        if ci is not None and rng.random() < 0.8:
            return str(agents[fav_agent[ci, rng.integers(0, 3)]])
        return str(agents[rng.integers(0, N_AGENTS)])

    def emit(step, typ, amount, orig, dest, device, fraud):
        ob = bal[orig]
        nb = ob - amount if typ in OUTFLOW else ob + amount
        bal[orig] = nb
        if dest in dest_known_accounts and typ == "TRANSFER":
            od = bal[dest]
            bal[dest] = od + amount
            nd = bal[dest]
        else:
            od = nd = 0.0
        rows.append(dict(step=step, type=typ, amount=round(float(amount), 2), nameOrig=orig,
                         oldbalanceOrg=round(ob, 2), newbalanceOrig=round(nb, 2), nameDest=dest,
                         oldbalanceDest=round(od, 2), newbalanceDest=round(nd, 2),
                         isFraud=int(fraud), isFlaggedFraud=int(typ == "TRANSFER" and amount > 200000),
                         device_id=device))

    ei = 0
    all_events = events
    n_ev = len(all_events)
    # Merge static events and dynamically scheduled ones in time order.
    import heapq
    heap: list[tuple] = []
    hseq = [0]

    def push(step, kind, payload):
        hseq[0] += 1
        heapq.heappush(heap, (step, 10_000_000 + hseq[0], kind, payload))

    while ei < n_ev or heap:
        if heap and (ei >= n_ev or (heap[0][0], heap[0][1]) < (all_events[ei][0], all_events[ei][1])):
            step, _, kind, payload = heapq.heappop(heap)
        else:
            step, _, kind, payload = all_events[ei]
            ei += 1
        if step > C.N_STEPS:
            continue

        if kind == "L":
            ci, ti, a, drain, newben, newdev, uf = payload
            orig = str(acct_ids[ci])
            typ = TYPES[ti]
            dev = str(main_dev[ci])
            if second_dev[ci] is not None and uf > 0.93:
                dev = str(second_dev[ci])
            if newdev:
                dev = new_onetime()
            b = bal[orig]
            if typ in OUTFLOW and b < 80:
                typ = "CASH_IN"
                a = float(np.exp(np.log(8000) + 0.9 * rng.standard_normal()))
            if typ in OUTFLOW:
                a = b if drain else min(a, b * 0.92)
                if a < 1:
                    continue
            if typ == "PAYMENT":
                dest = str(merchants[fav_merch[ci, rng.integers(0, 5)]]) if uf < 0.7 else str(merchants[rng.integers(0, N_MERCHANTS)])
            elif typ == "TRANSFER":
                if newben:
                    dest = str(acct_ids[rng.integers(0, N_CUST)])
                else:
                    dest = str(acct_ids[fav_ben[ci, rng.integers(0, 3)]])
                if dest == orig:
                    dest = str(acct_ids[(ci + 1) % N_CUST])
            else:
                dest = pick_agent(ci)
            emit(step, typ, a, orig, dest, dev, 0)

        elif kind == "A":
            (ci,) = payload
            orig = str(acct_ids[ci])
            for _ in range(10):
                if bal[orig] >= 15000:
                    break
                ci = int(rng.integers(0, N_CUST))
                orig = str(acct_ids[ci])
            if bal[orig] < 15000:
                continue
            # 60% use a shared ring device; 40% act from the victim's own device (scam / remote-access cases)
            dev = str(ring_devs[rng.integers(0, N_RING_DEVICES)]) if rng.random() < 0.6 else str(main_dev[ci])
            a = bal[orig] if rng.random() < 0.55 else bal[orig] * float(rng.uniform(0.4, 0.95))
            if rng.random() < 0.7:
                mule = str(mule_a[rng.integers(0, N_MULES_A)])
                emit(step, "TRANSFER", a, orig, mule, dev, 1)
                push(step + int(rng.integers(1, 5)), "MC", (mule, str(ring_devs[rng.integers(0, N_RING_DEVICES)])))
            else:
                emit(step, "CASH_OUT", a, orig, pick_agent(), dev, 1)

        elif kind == "MC":      # mule cashes out whatever it holds
            mule, dev = payload
            a = bal[mule] * (1.0 if rng.random() < 0.6 else float(rng.uniform(0.7, 0.98)))
            if a >= 500:
                emit(step, "CASH_OUT", a, mule, pick_agent(), dev, 1)

        elif kind == "B":
            (ci,) = payload
            orig = str(acct_ids[ci])
            for _ in range(10):
                if bal[orig] >= 20000:
                    break
                ci = int(rng.integers(0, N_CUST))
                orig = str(acct_ids[ci])
            if bal[orig] < 20000:
                continue
            base_bal = bal[orig]
            n_tr = int(rng.integers(2, 5))
            t = step
            for _ in range(n_tr):
                push(t, "BT", (orig, base_bal * float(rng.uniform(0.12, 0.35))))
                t += int(rng.integers(2, 10))

        elif kind == "BT":
            orig, a = payload
            a = min(a, bal[orig] * 0.9)
            if a < 500:
                continue
            mule = str(mule_b[rng.integers(0, N_MULES_B)])
            emit(step, "TRANSFER", a, orig, mule, new_onetime(), 1)
            push(step + int(rng.integers(1, 4)), "MC", (mule, new_onetime()))

    tx = pd.DataFrame(rows)
    tx = tx.sort_values(["step"], kind="stable").reset_index(drop=True)
    tx.insert(0, "txn_id", np.arange(1, len(tx) + 1))

    # ---------- supplement tables ----------
    seg = rng.choice(["retail", "premium", "small_business"], size=N_CUST, p=[0.78, 0.07, 0.15])
    kyc = rng.choice(["basic", "full"], size=N_CUST, p=[0.55, 0.45])
    age = rng.choice(["18-25", "26-35", "36-50", "51+"], size=N_CUST, p=[0.2, 0.36, 0.3, 0.14])
    customers = pd.DataFrame({"customer_id": cust_ids, "age_band": age, "segment": seg, "kyc_level": kyc})
    mule_cust = pd.DataFrame({
        "customer_id": [f"C9{i:04d}" for i in range(N_MULES_A + N_MULES_B)],
        "age_band": rng.choice(["18-25", "26-35"], size=N_MULES_A + N_MULES_B),
        "segment": "retail", "kyc_level": "basic"})
    customers = pd.concat([customers, mule_cust], ignore_index=True)
    accounts = pd.DataFrame({
        "account_id": list(acct_ids) + list(mule_a) + list(mule_b),
        "customer_id": list(cust_ids) + list(mule_cust["customer_id"]),
        "source_ref": "synthetic"})
    devices = pd.DataFrame({"device_id": list(dev_scenario.keys()), "device_scenario": list(dev_scenario.values())})
    devices["is_synthetic"] = 1
    merch = pd.DataFrame({"merchant_id": merchants, "source_ref": "synthetic"})
    return dict(txn=tx, customer=customers, account=accounts, device=devices, merchant=merch)


if __name__ == "__main__":
    d = generate()
    t = d["txn"]
    print(len(t), "rows;", int(t.isFraud.sum()), "fraud rows;", f"{t.isFraud.mean():.3%}")
    print(t.groupby(pd.cut(t.step, [0, C.TRAIN_END, C.VAL_END, C.N_STEPS]), observed=True).isFraud.agg(["size", "sum"]))
    print(t.type.value_counts())
