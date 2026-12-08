from __future__ import annotations

from typing import List, Literal, Optional
from pydantic import BaseModel, Field


ActionType = Literal["stay", "hold", "cut", "dribble", "screen", "pass", "shoot", "defend"]
CourtType = Literal["half", "full"]
CategoryType = Literal["进攻战术", "防守战术", "快攻转换", "发球/特殊战术"]


class PlayerState(BaseModel):
    id: str = Field(..., description="Player label such as 1..5 or X1..X5")
    team: Literal["offense", "defense"] = "offense"
    x: float = Field(..., ge=0.0, le=100.0)
    y: float = Field(..., ge=0.0, le=100.0)
    action: ActionType = "stay"
    target_x: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    target_y: Optional[float] = Field(default=None, ge=0.0, le=100.0)


class BallState(BaseModel):
    holder_id: Optional[str] = "1"
    x: float = Field(default=50.0, ge=0.0, le=100.0)
    y: float = Field(default=64.0, ge=0.0, le=100.0)
    action: Literal["hold", "dribble", "pass", "shoot"] = "hold"


class TacticStep(BaseModel):
    step_index: int
    title: str
    description: str = ""
    duration_ms: int = Field(default=1400, ge=400, le=6000)
    players: List[PlayerState]
    ball: BallState


class CVSignature(BaseModel):
    tempo: float = Field(default=0.5, ge=0.0, le=1.0)
    paint_density: float = Field(default=0.5, ge=0.0, le=1.0)
    perimeter_spread: float = Field(default=0.5, ge=0.0, le=1.0)
    screen_convergence: float = Field(default=0.5, ge=0.0, le=1.0)
    high_post_activity: float = Field(default=0.5, ge=0.0, le=1.0)
    weakside_action: float = Field(default=0.5, ge=0.0, le=1.0)


class TacticBase(BaseModel):
    code: str = Field(..., min_length=1, max_length=40)
    name_zh: str = Field(..., min_length=1, max_length=80)
    name_en: str = Field(..., min_length=1, max_length=80)
    category: CategoryType = "进攻战术"
    court_type: CourtType = "half"
    difficulty: Literal["基础", "中级", "高级"] = "中级"
    tags: List[str] = Field(default_factory=list)
    summary: str = ""
    coaching_points: List[str] = Field(default_factory=list)
    counters: List[str] = Field(default_factory=list)
    cv_signature: CVSignature = Field(default_factory=CVSignature)
    steps: List[TacticStep] = Field(..., min_length=1)


class TacticCreate(TacticBase):
    pass


class TacticUpdate(BaseModel):
    code: Optional[str] = Field(default=None, min_length=1, max_length=40)
    name_zh: Optional[str] = Field(default=None, min_length=1, max_length=80)
    name_en: Optional[str] = Field(default=None, min_length=1, max_length=80)
    category: Optional[CategoryType] = None
    court_type: Optional[CourtType] = None
    difficulty: Optional[Literal["基础", "中级", "高级"]] = None
    tags: Optional[List[str]] = None
    summary: Optional[str] = None
    coaching_points: Optional[List[str]] = None
    counters: Optional[List[str]] = None
    cv_signature: Optional[CVSignature] = None
    steps: Optional[List[TacticStep]] = None


class Tactic(TacticBase):
    id: str
    is_builtin: bool = False
    created_at: str
    updated_at: str


class DetectedSegment(BaseModel):
    segment_id: str
    start_sec: float
    end_sec: float
    duration_sec: float
    matched_tactic_id: str
    matched_tactic_code: str
    matched_tactic_name_zh: str
    matched_tactic_name_en: str
    category: str
    confidence: float
    runner_up_name: Optional[str] = None
    runner_up_confidence: Optional[float] = None
    features: CVSignature
    dominant_zone: str
    possession_pace: Literal["快攻转换", "早攻衔接", "阵地落位"]
    team_activity_balance: float = Field(..., description="0..1 foreground color split index")
    analyst_note: str = ""


class AnalysisSummary(BaseModel):
    analysis_id: str
    video_filename: str
    video_url: str
    video_size_mb: float
    duration_sec: float
    fps: float
    width: int
    height: int
    sampled_frames: int
    created_at: str
    team_name: str = "主队"
    opponent_name: str = "客队"
    court_view: str
    avg_tempo: float
    avg_perimeter_spread: float
    avg_paint_density: float
    heatmap_url: str
    zone_distribution: dict[str, float]
    tactic_breakdown: List[dict]
    segments: List[DetectedSegment]
    key_insights: List[str]
    keep_video_locally: bool = True


class SegmentNoteUpdate(BaseModel):
    analyst_note: Optional[str] = None
    matched_tactic_id: Optional[str] = None
