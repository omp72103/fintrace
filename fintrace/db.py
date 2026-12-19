"""SQLite schema: the 11 tables from the FinTrace design.

Guard rails enforced by the database itself (not only by the app):
  * review is APPEND-ONLY: UPDATE and DELETE are aborted by triggers.
  * a model_version cannot be 'approved' without a named approver.
  * outcomes and statuses are restricted to known values.
"""
from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path

from . import config as C

SCHEMA = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS customer (
  customer_id TEXT PRIMARY KEY, age_band TEXT, segment TEXT, kyc_level TEXT,
  is_synthetic INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS account (
  account_id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customer(customer_id), source_ref TEXT
);
CREATE TABLE IF NOT EXISTS device (
  device_id TEXT PRIMARY KEY, device_scenario TEXT, is_synthetic INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS merchant (
  merchant_id TEXT PRIMARY KEY, source_ref TEXT
);
CREATE TABLE IF NOT EXISTS beneficiary (
  beneficiary_id TEXT PRIMARY KEY, account_id TEXT REFERENCES account(account_id),
  beneficiary_type TEXT NOT NULL CHECK (beneficiary_type IN ('account','agent')), first_seen_ts TEXT
);
CREATE TABLE IF NOT EXISTS model_version (
  model_version_id INTEGER PRIMARY KEY AUTOINCREMENT,
  algorithm TEXT NOT NULL, t_med REAL NOT NULL, t_high REAL NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('baseline','challenger','champion','proposed','approved','rejected','superseded')),
  approved_by TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  parent_model_version_id INTEGER REFERENCES model_version(model_version_id),
  rationale TEXT, limitations TEXT, assessment_json TEXT, metrics_json TEXT,
  CHECK (status <> 'approved' OR (approved_by IS NOT NULL AND length(trim(approved_by)) > 1))
);
CREATE TABLE IF NOT EXISTS txn (
  txn_id INTEGER PRIMARY KEY, step INTEGER NOT NULL, ts TEXT NOT NULL,
  txn_type TEXT NOT NULL, amount REAL NOT NULL,
  src_account_id TEXT NOT NULL REFERENCES account(account_id),
  beneficiary_id TEXT REFERENCES beneficiary(beneficiary_id),
  merchant_id TEXT REFERENCES merchant(merchant_id),
  device_id TEXT REFERENCES device(device_id),
  old_bal_orig REAL, old_bal_dest REAL,
  is_fraud_label INTEGER NOT NULL, split TEXT NOT NULL,
  scored_model_version_id INTEGER REFERENCES model_version(model_version_id),
  risk_score REAL, risk_band TEXT
);
CREATE INDEX IF NOT EXISTS ix_txn_step ON txn(step);
CREATE INDEX IF NOT EXISTS ix_txn_src ON txn(src_account_id, step);
CREATE INDEX IF NOT EXISTS ix_txn_ben ON txn(beneficiary_id, step);
CREATE INDEX IF NOT EXISTS ix_txn_dev ON txn(device_id, step);
CREATE INDEX IF NOT EXISTS ix_txn_mer ON txn(merchant_id, step);
CREATE INDEX IF NOT EXISTS ix_txn_score ON txn(risk_score);

CREATE TABLE IF NOT EXISTS alert (
  alert_id INTEGER PRIMARY KEY AUTOINCREMENT, txn_id INTEGER NOT NULL UNIQUE REFERENCES txn(txn_id),
  model_version_id INTEGER NOT NULL REFERENCES model_version(model_version_id),
  risk_score REAL NOT NULL, risk_band TEXT NOT NULL, top_reasons TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS investigation (
  investigation_id INTEGER PRIMARY KEY AUTOINCREMENT, alert_id INTEGER NOT NULL UNIQUE REFERENCES alert(alert_id),
  opened_by TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','suspicious','likely_legitimate','needs_further_review')),
  opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS review (
  review_id INTEGER PRIMARY KEY AUTOINCREMENT,
  investigation_id INTEGER NOT NULL REFERENCES investigation(investigation_id),
  outcome TEXT NOT NULL CHECK (outcome IN ('suspicious','likely_legitimate','needs_further_review')),
  reviewer TEXT NOT NULL CHECK (length(trim(reviewer)) > 1), note TEXT,
  is_confirmed INTEGER NOT NULL, source TEXT NOT NULL DEFAULT 'human' CHECK (source IN ('human','simulated')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER IF NOT EXISTS review_no_update BEFORE UPDATE ON review
BEGIN SELECT RAISE(ABORT, 'review is append-only: UPDATE is not allowed'); END;
CREATE TRIGGER IF NOT EXISTS review_no_delete BEFORE DELETE ON review
BEGIN SELECT RAISE(ABORT, 'review is append-only: DELETE is not allowed'); END;

CREATE TABLE IF NOT EXISTS drift_report (
  drift_report_id INTEGER PRIMARY KEY AUTOINCREMENT, model_version_id INTEGER NOT NULL REFERENCES model_version(model_version_id),
  metric_name TEXT NOT NULL, psi REAL, ks_stat REAL, status TEXT NOT NULL,
  ref_window TEXT NOT NULL, cur_window TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
"""

TABLES = ["customer", "account", "device", "merchant", "beneficiary", "model_version", "txn",
          "alert", "investigation", "review", "drift_report"]


def connect(path: Path | str | None = None) -> sqlite3.Connection:
    p = Path(path or C.DB_PATH)
    p.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(p, check_same_thread=False)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    con.execute("PRAGMA journal_mode = WAL")
    return con


def init(con: sqlite3.Connection) -> None:
    con.executescript(SCHEMA)
    con.commit()


@contextmanager
def session(path: Path | str | None = None):
    con = connect(path)
    try:
        yield con
        con.commit()
    finally:
        con.close()


def reset(path: Path | str | None = None) -> None:
    p = Path(path or C.DB_PATH)
    for suffix in ("", "-wal", "-shm"):
        q = Path(str(p) + suffix)
        if q.exists():
            q.unlink()
