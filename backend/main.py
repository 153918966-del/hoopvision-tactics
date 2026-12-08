from __future__ import annotations

import shutil
import uuid
from pathlib import Path
from typing import List, Optional

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from backend.analyzer import analyze_video_file
from backend.gif_exporter import render_tactic_gif
from backend.models import AnalysisSummary, SegmentNoteUpdate, Tactic, TacticCreate, TacticUpdate
from backend.storage import (
    BASE_DIR,
    LOCAL_DATA_DIR,
    VIDEOS_DIR,
    add_analysis,
    create_tactic,
    delete_analysis,
    delete_tactic,
    ensure_dirs,
    get_analysis,
    get_storage_stats,
    get_tactic,
    load_analyses,
    load_tactics,
    reset_default_tactics,
    update_segment_note,
    update_tactic,
)

FRONTEND_DIR = BASE_DIR / "frontend"

ensure_dirs()

app = FastAPI(
    title="HoopVision 篮球视频战术分析工作室 (Local)",
    description="本地运行的国际通用篮球技战术识别、动图演示与视频自动分析系统",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount local data (videos, heatmaps, gifs) and static frontend assets
app.mount("/local_data", StaticFiles(directory=str(LOCAL_DATA_DIR)), name="local_data")
app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/", response_class=HTMLResponse)
def serve_index() -> HTMLResponse:
    index_path = FRONTEND_DIR / "index.html"
    return HTMLResponse(index_path.read_text(encoding="utf-8"))


@app.get("/api/health")
def health_check() -> dict:
    return {"status": "ok", "mode": "local_only", "storage": get_storage_stats()}


@app.get("/api/storage")
def storage_stats() -> dict:
    return get_storage_stats()


# ------------------ Tactics CRUD & GIF Export ------------------ #

@app.get("/api/tactics", response_model=List[Tactic])
def api_list_tactics(category: Optional[str] = Query(default=None), q: Optional[str] = Query(default=None)) -> List[Tactic]:
    items = load_tactics()
    if category and category != "全部":
        items = [t for t in items if t.category == category]
    if q:
        ql = q.strip().lower()
        items = [
            t
            for t in items
            if ql in t.name_zh.lower()
            or ql in t.name_en.lower()
            or ql in t.code.lower()
            or any(ql in tag.lower() for tag in t.tags)
        ]
    return items


@app.get("/api/tactics/{tactic_id}", response_model=Tactic)
def api_get_tactic(tactic_id: str) -> Tactic:
    tactic = get_tactic(tactic_id)
    if not tactic:
        raise HTTPException(status_code=404, detail="战术不存在")
    return tactic


@app.post("/api/tactics", response_model=Tactic, status_code=201)
def api_create_tactic(payload: TacticCreate) -> Tactic:
    return create_tactic(payload)


@app.put("/api/tactics/{tactic_id}", response_model=Tactic)
def api_update_tactic(tactic_id: str, payload: TacticUpdate) -> Tactic:
    updated = update_tactic(tactic_id, payload)
    if not updated:
        raise HTTPException(status_code=404, detail="战术不存在")
    return updated


@app.delete("/api/tactics/{tactic_id}")
def api_delete_tactic(tactic_id: str) -> dict:
    ok = delete_tactic(tactic_id)
    if not ok:
        raise HTTPException(status_code=404, detail="战术不存在")
    return {"deleted": True, "tactic_id": tactic_id}


@app.post("/api/tactics/reset", response_model=List[Tactic])
def api_reset_tactics(keep_custom: bool = Query(default=True)) -> List[Tactic]:
    return reset_default_tactics(keep_custom=keep_custom)


@app.get("/api/tactics/{tactic_id}/gif")
def api_tactic_gif(tactic_id: str, refresh: bool = Query(default=False)) -> FileResponse:
    tactic = get_tactic(tactic_id)
    if not tactic:
        raise HTTPException(status_code=404, detail="战术不存在")
    gif_path = render_tactic_gif(tactic, force=refresh)
    return FileResponse(
        path=str(gif_path),
        media_type="image/gif",
        filename=f"{tactic.code}.gif",
    )


# ------------------ Local Video Analysis ------------------ #

@app.post("/api/analyze", response_model=AnalysisSummary)
async def api_analyze_video(
    file: UploadFile = File(...),
    team_name: str = Form(default="主队"),
    opponent_name: str = Form(default="客队"),
    keep_video_locally: bool = Form(default=True),
) -> AnalysisSummary:
    ensure_dirs()
    ext = Path(file.filename or "clip.mp4").suffix.lower()
    if ext not in {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"}:
        raise HTTPException(status_code=400, detail=f"不支持的视频格式: {ext}，请上传 MP4/MOV/WebM/MKV/AVI。")

    saved_name = f"{uuid.uuid4().hex[:10]}{ext}"
    saved_path = VIDEOS_DIR / saved_name
    with saved_path.open("wb") as out:
        shutil.copyfileobj(file.file, out)

    video_url = f"/local_data/videos/{saved_name}" if keep_video_locally else ""
    try:
        summary = analyze_video_file(
            video_path=saved_path,
            original_filename=file.filename or saved_name,
            video_url=video_url,
            team_name=team_name,
            opponent_name=opponent_name,
            keep_video_locally=keep_video_locally,
        )
    except Exception as exc:
        if saved_path.exists():
            saved_path.unlink()
        raise HTTPException(status_code=422, detail=f"视频解析失败: {exc}") from exc

    if not keep_video_locally and saved_path.exists():
        saved_path.unlink()

    add_analysis(summary)
    return summary


@app.get("/api/analyses", response_model=List[AnalysisSummary])
def api_list_analyses() -> List[AnalysisSummary]:
    return load_analyses()


@app.get("/api/analyses/{analysis_id}", response_model=AnalysisSummary)
def api_get_analysis(analysis_id: str) -> AnalysisSummary:
    item = get_analysis(analysis_id)
    if not item:
        raise HTTPException(status_code=404, detail="分析记录不存在")
    return item


@app.patch("/api/analyses/{analysis_id}/segments/{segment_id}", response_model=AnalysisSummary)
def api_update_segment(analysis_id: str, segment_id: str, payload: SegmentNoteUpdate) -> AnalysisSummary:
    updated = update_segment_note(analysis_id, segment_id, payload)
    if not updated:
        raise HTTPException(status_code=404, detail="分析记录或回合不存在")
    return updated


@app.delete("/api/analyses/{analysis_id}")
def api_delete_analysis(analysis_id: str) -> dict:
    ok = delete_analysis(analysis_id)
    if not ok:
        raise HTTPException(status_code=404, detail="分析记录不存在")
    return {"deleted": True, "analysis_id": analysis_id}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("backend.main:app", host="127.0.0.1", port=8765, reload=False)
