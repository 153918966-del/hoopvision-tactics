from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Optional

from backend.default_tactics import DEFAULT_TACTICS
from backend.models import AnalysisSummary, SegmentNoteUpdate, Tactic, TacticCreate, TacticUpdate

BASE_DIR = Path(__file__).resolve().parent.parent
LOCAL_DATA_DIR = BASE_DIR / "local_data"
VIDEOS_DIR = LOCAL_DATA_DIR / "videos"
HEATMAPS_DIR = LOCAL_DATA_DIR / "heatmaps"
GIFS_DIR = LOCAL_DATA_DIR / "gifs"
TACTICS_FILE = LOCAL_DATA_DIR / "tactics.json"
ANALYSES_FILE = LOCAL_DATA_DIR / "analyses.json"


def _now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def ensure_dirs() -> None:
    for d in (LOCAL_DATA_DIR, VIDEOS_DIR, HEATMAPS_DIR, GIFS_DIR):
        d.mkdir(parents=True, exist_ok=True)


def _seed_default_tactics() -> List[Tactic]:
    now = _now_iso()
    seeded: List[Tactic] = []
    for raw in DEFAULT_TACTICS:
        item = dict(raw)
        item["is_builtin"] = True
        item["created_at"] = now
        item["updated_at"] = now
        seeded.append(Tactic(**item))
    return seeded


def load_tactics() -> List[Tactic]:
    ensure_dirs()
    if not TACTICS_FILE.exists():
        tactics = _seed_default_tactics()
        save_tactics(tactics)
        return tactics
    with TACTICS_FILE.open("r", encoding="utf-8") as f:
        data = json.load(f)
    return [Tactic(**item) for item in data]


def save_tactics(tactics: List[Tactic]) -> None:
    ensure_dirs()
    with TACTICS_FILE.open("w", encoding="utf-8") as f:
        json.dump([t.model_dump() for t in tactics], f, ensure_ascii=False, indent=2)


def get_tactic(tactic_id: str) -> Optional[Tactic]:
    for t in load_tactics():
        if t.id == tactic_id:
            return t
    return None


def create_tactic(payload: TacticCreate) -> Tactic:
    tactics = load_tactics()
    now = _now_iso()
    new_id = f"custom-{uuid.uuid4().hex[:8]}"
    tactic = Tactic(
        id=new_id,
        is_builtin=False,
        created_at=now,
        updated_at=now,
        **payload.model_dump(),
    )
    tactics.insert(0, tactic)
    save_tactics(tactics)
    return tactic


def update_tactic(tactic_id: str, payload: TacticUpdate) -> Optional[Tactic]:
    tactics = load_tactics()
    for idx, existing in enumerate(tactics):
        if existing.id == tactic_id:
            merged = existing.model_dump()
            updates = payload.model_dump(exclude_unset=True)
            merged.update(updates)
            merged["updated_at"] = _now_iso()
            updated = Tactic(**merged)
            tactics[idx] = updated
            save_tactics(tactics)
            # Invalidate cached GIF if exists
            gif_path = GIFS_DIR / f"{tactic_id}.gif"
            if gif_path.exists():
                gif_path.unlink()
            return updated
    return None


def delete_tactic(tactic_id: str) -> bool:
    tactics = load_tactics()
    new_list = [t for t in tactics if t.id != tactic_id]
    if len(new_list) == len(tactics):
        return False
    save_tactics(new_list)
    gif_path = GIFS_DIR / f"{tactic_id}.gif"
    if gif_path.exists():
        gif_path.unlink()
    return True


def reset_default_tactics(keep_custom: bool = True) -> List[Tactic]:
    current = load_tactics()
    custom_only = [t for t in current if not t.is_builtin] if keep_custom else []
    defaults = _seed_default_tactics()
    merged = custom_only + defaults
    save_tactics(merged)
    return merged


def load_analyses() -> List[AnalysisSummary]:
    ensure_dirs()
    if not ANALYSES_FILE.exists():
        return []
    with ANALYSES_FILE.open("r", encoding="utf-8") as f:
        data = json.load(f)
    return [AnalysisSummary(**item) for item in data]


def save_analyses(analyses: List[AnalysisSummary]) -> None:
    ensure_dirs()
    with ANALYSES_FILE.open("w", encoding="utf-8") as f:
        json.dump([a.model_dump() for a in analyses], f, ensure_ascii=False, indent=2)


def add_analysis(summary: AnalysisSummary) -> AnalysisSummary:
    analyses = load_analyses()
    analyses.insert(0, summary)
    save_analyses(analyses)
    return summary


def get_analysis(analysis_id: str) -> Optional[AnalysisSummary]:
    for a in load_analyses():
        if a.analysis_id == analysis_id:
            return a
    return None


def update_segment_note(analysis_id: str, segment_id: str, update: SegmentNoteUpdate) -> Optional[AnalysisSummary]:
    analyses = load_analyses()
    tactics_by_id = {t.id: t for t in load_tactics()}
    for a_idx, analysis in enumerate(analyses):
        if analysis.analysis_id != analysis_id:
            continue
        changed = False
        for seg in analysis.segments:
            if seg.segment_id == segment_id:
                if update.analyst_note is not None:
                    seg.analyst_note = update.analyst_note
                if update.matched_tactic_id and update.matched_tactic_id in tactics_by_id:
                    t = tactics_by_id[update.matched_tactic_id]
                    seg.matched_tactic_id = t.id
                    seg.matched_tactic_code = t.code
                    seg.matched_tactic_name_zh = t.name_zh
                    seg.matched_tactic_name_en = t.name_en
                    seg.category = t.category
                changed = True
                break
        if changed:
            # Recompute tactic breakdown
            counts: dict[str, dict] = {}
            total = max(len(analysis.segments), 1)
            for s in analysis.segments:
                entry = counts.setdefault(
                    s.matched_tactic_id,
                    {
                        "tactic_id": s.matched_tactic_id,
                        "code": s.matched_tactic_code,
                        "name_zh": s.matched_tactic_name_zh,
                        "name_en": s.matched_tactic_name_en,
                        "category": s.category,
                        "count": 0,
                        "avg_confidence": 0.0,
                    },
                )
                entry["count"] += 1
                entry["avg_confidence"] += s.confidence
            breakdown = []
            for v in counts.values():
                v["avg_confidence"] = round(v["avg_confidence"] / v["count"], 3)
                v["share"] = round(v["count"] / total, 3)
                breakdown.append(v)
            breakdown.sort(key=lambda x: x["count"], reverse=True)
            analysis.tactic_breakdown = breakdown
            analyses[a_idx] = analysis
            save_analyses(analyses)
            return analysis
    return None


def delete_analysis(analysis_id: str) -> bool:
    analyses = load_analyses()
    target = next((a for a in analyses if a.analysis_id == analysis_id), None)
    if target is None:
        return False
    remaining = [a for a in analyses if a.analysis_id != analysis_id]
    save_analyses(remaining)
    # Remove local video & heatmap files to save local disk space
    if target.video_url.startswith("/local_data/videos/"):
        vpath = VIDEOS_DIR / Path(target.video_url).name
        if vpath.exists():
            vpath.unlink()
    if target.heatmap_url.startswith("/local_data/heatmaps/"):
        hpath = HEATMAPS_DIR / Path(target.heatmap_url).name
        if hpath.exists():
            hpath.unlink()
    return True


def get_storage_stats() -> dict:
    ensure_dirs()
    def _dir_size(p: Path) -> int:
        return sum(f.stat().st_size for f in p.glob("*") if f.is_file())
    videos_bytes = _dir_size(VIDEOS_DIR)
    gifs_bytes = _dir_size(GIFS_DIR)
    heatmaps_bytes = _dir_size(HEATMAPS_DIR)
    total_bytes = videos_bytes + gifs_bytes + heatmaps_bytes
    for jf in (TACTICS_FILE, ANALYSES_FILE):
        if jf.exists():
            total_bytes += jf.stat().st_size
    return {
        "storage_mode": "100% 本地磁盘 (零云端占用)",
        "data_dir": str(LOCAL_DATA_DIR),
        "videos_mb": round(videos_bytes / (1024 * 1024), 2),
        "gifs_mb": round(gifs_bytes / (1024 * 1024), 2),
        "heatmaps_mb": round(heatmaps_bytes / (1024 * 1024), 2),
        "total_mb": round(total_bytes / (1024 * 1024), 2),
    }
