"""Central configuration. Every tunable lives here so results are reproducible."""
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
MODEL_DIR = DATA_DIR / "models"
REPORT_DIR = ROOT / "reports"
DB_PATH = DATA_DIR / "fintrace.db"

SEED = 7

# PaySim runs for 743 hourly steps (about 30 days). We keep that horizon.
N_STEPS = 743
TRAIN_END = 450      # train      : steps   1-450
VAL_END = 600        # validation : steps 451-600 ; test: steps 601-743
BASE_TS = datetime(2026, 10, 1)   # step 1 = BASE_TS + 1 hour (simulated clock, not a real calendar)

# Fraud labels arrive late. A label is "matured" only this many steps after the transaction.
LABEL_DELAY = 48

# Linking
LINK_WINDOW = 168    # 7 days in hourly steps
HUB_LIMIT = 40       # an entity touching more transactions than this in the window is a hub: not expanded

# Threshold policy (set on VALIDATION only, then frozen)
HIGH_PRECISION_TARGET = 0.80
MEDIUM_RECALL_TARGET = 0.90

DEMO_ROLES = {
    "investigator": "Opens alerts and traces links",
    "reviewer": "Records verdicts",
    "risk_lead": "Approves any model change",
}
