"""Investigation linking: given a transaction, find related records within +/-7 days and say WHY each is related.

A link is a lead, not proof. Shared devices and merchants are often innocent (households, popular shops),
so entities that touch more than HUB_LIMIT transactions in the window are marked as hubs and NOT expanded.
"""
from __future__ import annotations

from . import config as C

COLS = ("txn_id, step, ts, txn_type, amount, src_account_id, beneficiary_id, merchant_id, device_id, "
        "old_bal_orig, risk_score, risk_band")


def _rows(con, where: str, args: tuple):
    return con.execute(f"SELECT {COLS} FROM txn WHERE {where}", args).fetchall()


def related(con, txn_id: int, window: int = C.LINK_WINDOW, hub_limit: int = C.HUB_LIMIT) -> dict | None:
    t = con.execute(f"SELECT {COLS} FROM txn WHERE txn_id=?", (txn_id,)).fetchone()
    if not t:
        return None
    lo, hi = t["step"] - window, t["step"] + window
    ben_acct = None
    if t["beneficiary_id"]:
        r = con.execute("SELECT account_id FROM beneficiary WHERE beneficiary_id=?", (t["beneficiary_id"],)).fetchone()
        ben_acct = r["account_id"] if r else None

    # (entity kind, entity id, SQL predicate, args, reason text)
    probes = [
        ("account", t["src_account_id"], "src_account_id=?", (t["src_account_id"],), "Same sending account"),
        ("device", t["device_id"], "device_id=?", (t["device_id"],), "Same device"),
    ]
    if t["beneficiary_id"]:
        probes.append(("beneficiary", t["beneficiary_id"], "beneficiary_id=?", (t["beneficiary_id"],), "Same receiver"))
        if ben_acct:   # money sent to this receiver, then moved on by that same account
            probes.append(("account", ben_acct, "src_account_id=?", (ben_acct,), "Sent by the account that received this money"))
    if t["merchant_id"]:
        probes.append(("merchant", t["merchant_id"], "merchant_id=?", (t["merchant_id"],), "Same merchant"))
    # money the sender recently received
    probes.append(("account", t["src_account_id"], "beneficiary_id=?", (t["src_account_id"],), "Paid into the sending account"))

    links: dict[int, dict] = {}
    hubs: list[dict] = []
    seen_probe: set = set()
    for kind, ent, pred, args, reason in probes:
        key = (pred, args)
        if key in seen_probe or ent is None:
            continue
        seen_probe.add(key)
        n = con.execute(f"SELECT COUNT(*) c FROM txn WHERE {pred} AND step BETWEEN ? AND ?", args + (lo, hi)).fetchone()["c"]
        if n > hub_limit:
            hubs.append(dict(kind=kind, id=ent, count=int(n), reason=reason,
                             note=f"Touches {n} transactions in 14 days. Treated as a hub and not expanded."))
            continue
        for r in _rows(con, f"{pred} AND step BETWEEN ? AND ?", args + (lo, hi)):
            d = links.setdefault(r["txn_id"], dict(r))
            d.setdefault("reasons", [])
            if reason not in d["reasons"]:
                d["reasons"].append(reason)

    links.setdefault(t["txn_id"], dict(t)).setdefault("reasons", ["Selected transaction"])
    timeline = []
    alert_ids = {r["txn_id"]: r["alert_id"] for r in con.execute(
        f"SELECT txn_id, alert_id FROM alert WHERE txn_id IN ({','.join('?' * len(links))})", tuple(links))}
    for tid, d in sorted(links.items(), key=lambda kv: (kv[1]["step"], kv[0])):
        timeline.append(dict(
            txn_id=tid, ts=d["ts"], step=d["step"], type=d["txn_type"], amount=d["amount"],
            sender=d["src_account_id"], receiver=d["beneficiary_id"] or d["merchant_id"], device=d["device_id"],
            risk_score=d["risk_score"], reasons=d["reasons"], selected=(tid == txn_id), alert_id=alert_ids.get(tid)))
    if len(timeline) > 80:     # keep the view readable: nearest 80 by time distance
        timeline = sorted(sorted(timeline, key=lambda r: abs(r["step"] - t["step"]))[:80], key=lambda r: (r["step"], r["txn_id"]))
    return dict(txn_id=txn_id, window_hours=window, hub_limit=hub_limit, timeline=timeline, hubs=hubs,
                graph=_graph(timeline, t, hubs, ben_acct))


def _graph(timeline: list[dict], sel, hubs: list[dict], ben_acct: str | None) -> dict:
    hub_ids = {h["id"] for h in hubs}
    nodes: dict[str, dict] = {}
    edges: dict[tuple, dict] = {}

    def node(i, kind):
        if not i:
            return None
        n = nodes.setdefault(i, dict(id=i, kind=kind, label=i, count=0, hub=i in hub_ids, selected=False))
        n["count"] += 1
        if kind == "account" and n["kind"] != "account":
            n["kind"] = "account"      # a beneficiary that is also an account is shown once, as an account
        return n

    def edge(a, b, kind, amount, selected):
        e = edges.setdefault((a, b, kind), dict(source=a, target=b, kind=kind, count=0, amount=0.0, selected=False))
        e["count"] += 1; e["amount"] += amount
        e["selected"] = e["selected"] or selected

    for r in timeline:
        s, rc, dv = r["sender"], r["receiver"], r["device"]
        node(s, "account")
        recv_kind = "merchant" if (rc or "").startswith("M") else "account" if (rc or "").startswith("A") else "agent"
        node(rc, recv_kind); node(dv, "device")
        if rc:
            edge(s, rc, "pays", r["amount"], r["selected"])
        if dv:
            edge(s, dv, "uses", 0.0, r["selected"])
        if r["selected"]:
            for i in (s, rc, dv):
                if i in nodes:
                    nodes[i]["selected"] = True
    return dict(nodes=list(nodes.values()), edges=list(edges.values()))
