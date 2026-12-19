"""FastAPI app. Identity is a DEMO header (X-User / X-Role), not authentication: it shows the human-in-command
workflow (who may review, who may approve) without pretending to be a security layer."""
from __future__ import annotations

from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import config as C
from . import db, service as S

app = FastAPI(title="FinTrace API", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(S.ServiceError)
async def _svc_err(_, e: S.ServiceError):
    return JSONResponse(status_code=e.status, content=dict(detail=str(e)))


def get_con():
    con = db.connect()
    try:
        yield con
    finally:
        con.close()


class User(BaseModel):
    name: str
    role: str


def user(x_user: str = Header(default=""), x_role: str = Header(default="")) -> User:
    if x_role not in C.DEMO_ROLES or len(x_user.strip()) < 2:
        raise HTTPException(401, "Choose a role and enter your name (demo identity) before taking this action.")
    return User(name=x_user.strip()[:60], role=x_role)


def need(u: User, *roles: str):
    if u.role not in roles:
        raise HTTPException(403, f"Role '{u.role}' cannot do this. Allowed: {', '.join(roles)}.")


# ----------------------------------------------------------------------------- read
@app.get("/api/health")
def health():
    return dict(ok=C.DB_PATH.exists(), db=C.DB_PATH.name)


@app.get("/api/meta")
def meta(con=Depends(get_con)):
    mj = S.metrics_json()
    return dict(roles=C.DEMO_ROLES, label_delay=C.LABEL_DELAY, source=mj["source"], splits=mj["splits"],
                windows={k: dict(label=v["label"], ref=v["ref"], cur=v["cur"]) for k, v in S.WINDOWS.items()},
                n_steps=C.N_STEPS, base_ts=C.BASE_TS.isoformat(), link_window=C.LINK_WINDOW, hub_limit=C.HUB_LIMIT)


@app.get("/api/overview")
def overview(con=Depends(get_con)):
    return S.overview(con)


@app.get("/api/model")
def model(con=Depends(get_con)):
    mj = S.metrics_json()
    return dict(metrics=mj, versions=S.model_versions(con), active=S.active_model(con))


@app.get("/api/alerts")
def alerts(band: str | None = None, split: str | None = None, status: str | None = None, q: str | None = None,
           limit: int = Query(50, le=200), offset: int = 0, con=Depends(get_con)):
    return S.list_alerts(con, band, split, status, q, limit, offset)


@app.get("/api/alerts/{alert_id}/case")
def case(alert_id: int, con=Depends(get_con)):
    return S.case(con, alert_id)


@app.get("/api/drift")
def drift(preset: str | None = None, ref_start: int | None = None, ref_end: int | None = None,
          cur_start: int | None = None, cur_end: int | None = None, con=Depends(get_con)):
    ref = (ref_start, ref_end) if ref_start and ref_end else None
    cur = (cur_start, cur_end) if cur_start and cur_end else None
    return S.drift(con, None if (ref and cur) else (preset or "validation_vs_test"), ref, cur)


@app.get("/api/feedback/summary")
def fb_summary(con=Depends(get_con)):
    return S.feedback_summary(con)


@app.get("/api/feedback/reviews")
def fb_reviews(con=Depends(get_con)):
    return S.recent_reviews(con)


@app.get("/api/thresholds/assess")
def th_assess(t_med: float, t_high: float, con=Depends(get_con)):
    return S.assess(con, t_med, t_high)


@app.get("/api/audit")
def audit(con=Depends(get_con)):
    return S.audit(con)


# ----------------------------------------------------------------------------- write (role-gated)
class OpenBody(BaseModel):
    alert_id: int


class ReviewBody(BaseModel):
    alert_id: int
    outcome: str
    note: str | None = Field(default=None, max_length=500)


class SimBody(BaseModel):
    n: int = Field(default=40, ge=1, le=200)


class ProposeBody(BaseModel):
    t_med: float
    t_high: float
    rationale: str


class DecideBody(BaseModel):
    approve: bool
    reason: str | None = None


class DriftSave(BaseModel):
    ref_start: int
    ref_end: int
    cur_start: int
    cur_end: int


@app.post("/api/investigations")
def open_inv(b: OpenBody, u: User = Depends(user), con=Depends(get_con)):
    need(u, "investigator", "reviewer", "risk_lead")
    return S.open_investigation(con, b.alert_id, u.name)


@app.post("/api/reviews")
def review(b: ReviewBody, u: User = Depends(user), con=Depends(get_con)):
    need(u, "reviewer", "risk_lead")
    return S.add_review(con, b.alert_id, b.outcome, u.name, b.note)


@app.post("/api/feedback/simulate")
def simulate(b: SimBody, u: User = Depends(user), con=Depends(get_con)):
    need(u, "reviewer", "risk_lead")
    return S.simulate_feedback(con, b.n)


@app.post("/api/drift/save")
def drift_save(b: DriftSave, u: User = Depends(user), con=Depends(get_con)):
    need(u, "investigator", "reviewer", "risk_lead")
    return S.save_drift_report(con, (b.ref_start, b.ref_end), (b.cur_start, b.cur_end))


@app.post("/api/thresholds/propose")
def propose(b: ProposeBody, u: User = Depends(user), con=Depends(get_con)):
    need(u, "reviewer", "risk_lead")
    return S.propose(con, b.t_med, b.t_high, b.rationale, u.name)


@app.post("/api/thresholds/{mv_id}/decision")
def decide(mv_id: int, b: DecideBody, u: User = Depends(user), con=Depends(get_con)):
    need(u, "risk_lead")
    return S.decide(con, mv_id, b.approve, u.name, b.reason)


# ----------------------------------------------------------------------------- static frontend (production)
DIST = Path(__file__).resolve().parents[1] / "frontend" / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = DIST / path
        if path and f.is_file():
            return FileResponse(f)
        return FileResponse(DIST / "index.html")
