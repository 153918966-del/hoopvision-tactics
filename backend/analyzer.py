from __future__ import annotations

import math
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Tuple

import av
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from backend.models import AnalysisSummary, CVSignature, DetectedSegment, Tactic
from backend.storage import HEATMAPS_DIR, ensure_dirs, load_tactics


def _clamp01(v: float) -> float:
    return float(max(0.0, min(1.0, v)))


def _sig_to_vec(sig: CVSignature) -> np.ndarray:
    return np.array(
        [
            sig.tempo,
            sig.paint_density,
            sig.perimeter_spread,
            sig.screen_convergence,
            sig.high_post_activity,
            sig.weakside_action,
        ],
        dtype=np.float32,
    )


def _match_tactic(features: CVSignature, tactics: List[Tactic]) -> Tuple[Tactic, float, Tactic | None, float]:
    f_vec = _sig_to_vec(features)
    f_norm = float(np.linalg.norm(f_vec)) + 1e-6

    scored: List[Tuple[float, Tactic]] = []
    for tactic in tactics:
        t_vec = _sig_to_vec(tactic.cv_signature)
        t_norm = float(np.linalg.norm(t_vec)) + 1e-6
        cosine = float(np.dot(f_vec, t_vec) / (f_norm * t_norm))
        dist = float(np.linalg.norm(f_vec - t_vec)) / math.sqrt(6.0)
        sim = 0.55 * (1.0 - dist) + 0.45 * cosine
        scored.append((sim, tactic))

    scored.sort(key=lambda x: x[0], reverse=True)
    best_sim, best_tactic = scored[0]
    runner_sim, runner_tactic = scored[1] if len(scored) > 1 else (0.0, None)

    # Calibrate confidence to realistic analyst display range
    confidence = round(_clamp01(0.42 + best_sim * 0.54), 3)
    runner_conf = round(_clamp01(0.42 + runner_sim * 0.54), 3) if runner_tactic else 0.0
    return best_tactic, confidence, runner_tactic, runner_conf


def _estimate_pan_shift(prev_gray: np.ndarray, curr_gray: np.ndarray, max_shift: int = 12) -> float:
    p_prof = prev_gray.mean(axis=0)
    c_prof = curr_gray.mean(axis=0)
    p_prof = p_prof - p_prof.mean()
    c_prof = c_prof - c_prof.mean()
    best_shift = 0
    best_score = -1e18
    for shift in range(-max_shift, max_shift + 1):
        if shift == 0:
            score = float(np.dot(p_prof, c_prof))
        elif shift > 0:
            score = float(np.dot(p_prof[:-shift], c_prof[shift:]))
        else:
            score = float(np.dot(p_prof[-shift:], c_prof[:shift]))
        if score > best_score:
            best_score = score
            best_shift = shift
    return abs(best_shift) / float(max_shift)


def _render_heatmap_png(accum_energy: np.ndarray, out_path: Path) -> None:
    """Render a 2D court motion heatmap PNG from accumulated video motion energy."""
    w, h = 560, 360
    base = Image.new("RGBA", (w, h), (15, 23, 42, 255))
    draw = ImageDraw.Draw(base)

    # Draw simplified horizontal broadcast court outline
    pad = 22
    cx0, cy0, cx1, cy1 = pad, pad, w - pad, h - pad
    cw, ch = cx1 - cx0, cy1 - cy0
    draw.rectangle([cx0, cy0, cx1, cy1], fill=(28, 39, 58, 255), outline=(148, 163, 184, 220), width=2)
    # Center line & circle
    mid_x = cx0 + cw // 2
    mid_y = cy0 + ch // 2
    draw.line([mid_x, cy0, mid_x, cy1], fill=(148, 163, 184, 180), width=2)
    draw.ellipse([mid_x - 36, mid_y - 36, mid_x + 36, mid_y + 36], outline=(148, 163, 184, 180), width=2)
    # Left & Right paints
    paint_w, paint_h = int(cw * 0.19), int(ch * 0.36)
    draw.rectangle([cx0, mid_y - paint_h // 2, cx0 + paint_w, mid_y + paint_h // 2], outline=(148, 163, 184, 180), width=2)
    draw.rectangle([cx1 - paint_w, mid_y - paint_h // 2, cx1, mid_y + paint_h // 2], outline=(148, 163, 184, 180), width=2)
    # 3pt arcs
    arc_r = int(ch * 0.42)
    draw.arc([cx0 - arc_r // 2, mid_y - arc_r, cx0 + arc_r, mid_y + arc_r], start=275, end=85, fill=(148, 163, 184, 160), width=2)
    draw.arc([cx1 - arc_r, mid_y - arc_r, cx1 + arc_r // 2, mid_y + arc_r], start=95, end=265, fill=(148, 163, 184, 160), width=2)

    # Normalize energy array -> RGBA heat overlay
    norm = accum_energy.astype(np.float32)
    if norm.max() > 1e-6:
        norm = norm / norm.max()
    norm = np.power(norm, 0.72)

    eh, ew = norm.shape
    heat_rgba = np.zeros((eh, ew, 4), dtype=np.uint8)
    # Thermal ramp: transparent blue -> cyan -> yellow -> orange -> red
    r = np.clip((norm - 0.35) * 2.2, 0.0, 1.0)
    g = np.clip(np.where(norm < 0.6, norm * 1.8, (1.0 - norm) * 2.2), 0.0, 1.0)
    b = np.clip((0.55 - norm) * 1.8, 0.0, 1.0)
    a = np.clip(norm * 235.0, 0.0, 225.0)

    heat_rgba[..., 0] = (r * 255).astype(np.uint8)
    heat_rgba[..., 1] = (g * 255).astype(np.uint8)
    heat_rgba[..., 2] = (b * 255).astype(np.uint8)
    heat_rgba[..., 3] = a.astype(np.uint8)

    heat_img = Image.fromarray(heat_rgba, mode="RGBA").resize((cw, ch), Image.Resampling.BILINEAR)
    heat_img = heat_img.filter(ImageFilter.GaussianBlur(radius=6))
    base.alpha_composite(heat_img, dest=(cx0, cy0))

    # Re-draw crisp court lines lightly on top
    overlay_draw = ImageDraw.Draw(base)
    overlay_draw.rectangle([cx0, cy0, cx1, cy1], outline=(226, 232, 240, 210), width=2)
    overlay_draw.line([mid_x, cy0, mid_x, cy1], fill=(226, 232, 240, 130), width=1)
    base.convert("RGB").save(out_path, format="PNG")


def _segment_timeline(timestamps: List[float], energies: List[float], pans: List[float], duration: float) -> List[Tuple[int, int]]:
    n = len(timestamps)
    if n <= 4 or duration <= 6.0:
        return [(0, max(0, n - 1))]

    # Target ~5-10 seconds per tactical possession segment
    target_segments = max(2, min(14, int(round(duration / 7.5))))
    min_gap = max(3, n // (target_segments * 2))

    # Combined boundary score: low motion troughs OR high camera pan transitions
    e_arr = np.array(energies, dtype=np.float32)
    p_arr = np.array(pans, dtype=np.float32)
    e_norm = (e_arr - e_arr.min()) / (float(np.ptp(e_arr)) + 1e-6)
    p_norm = (p_arr - p_arr.min()) / (float(np.ptp(p_arr)) + 1e-6)
    boundary_score = (1.0 - e_norm) * 0.55 + p_norm * 0.45

    cuts = [0]
    step = n / float(target_segments)
    for k in range(1, target_segments):
        center = int(round(k * step))
        lo = max(cuts[-1] + min_gap, center - min_gap)
        hi = min(n - min_gap, center + min_gap)
        if lo >= hi:
            continue
        local_best = lo + int(np.argmax(boundary_score[lo:hi]))
        cuts.append(local_best)
    cuts.append(n - 1)

    segments: List[Tuple[int, int]] = []
    for i in range(len(cuts) - 1):
        a, b = cuts[i], cuts[i + 1]
        if b > a:
            segments.append((a, b))
    return segments or [(0, n - 1)]


def analyze_video_file(
    video_path: Path,
    original_filename: str,
    video_url: str,
    team_name: str = "主队",
    opponent_name: str = "客队",
    keep_video_locally: bool = True,
) -> AnalysisSummary:
    ensure_dirs()
    tactics = load_tactics()
    if not tactics:
        raise ValueError("战术库为空，请先添加或重置默认战术。")

    analysis_id = f"ana-{uuid.uuid4().hex[:10]}"
    video_size_mb = round(video_path.stat().st_size / (1024 * 1024), 2)

    container = av.open(str(video_path))
    video_stream = next((s for s in container.streams if s.type == "video"), None)
    if video_stream is None:
        container.close()
        raise ValueError("未在文件中检测到有效视频流。")

    width = int(video_stream.width or 1280)
    height = int(video_stream.height or 720)
    fps = float(video_stream.average_rate) if video_stream.average_rate else 25.0
    if video_stream.duration and video_stream.time_base:
        duration_sec = float(video_stream.duration * video_stream.time_base)
    elif container.duration:
        duration_sec = float(container.duration / av.time_base)
    else:
        duration_sec = 0.0

    # Adaptive sampling: aim for ~2.5 fps, capped at 180 frames for speed
    target_interval = max(0.35, duration_sec / 160.0) if duration_sec > 0 else 0.4
    frames_rgb: List[np.ndarray] = []
    timestamps: List[float] = []
    last_t = -1e9

    for idx, frame in enumerate(container.decode(video_stream)):
        if frame.pts is not None and video_stream.time_base:
            t_sec = float(frame.pts * video_stream.time_base)
        else:
            t_sec = idx / max(fps, 1.0)
        if t_sec - last_t >= target_interval or not frames_rgb:
            small = frame.reformat(width=160, height=90, format="rgb24").to_ndarray()
            frames_rgb.append(small)
            timestamps.append(t_sec)
            last_t = t_sec
            if len(frames_rgb) >= 180:
                break

    container.close()

    if len(frames_rgb) < 2:
        raise ValueError("视频时长过短，至少需要2帧以上才能执行战术运动分析。")

    if duration_sec <= 0:
        duration_sec = max(timestamps[-1], len(frames_rgb) * target_interval)

    # Frame-by-frame motion & spatial feature extraction
    fh, fw = 90, 160
    motion_maps: List[np.ndarray] = []
    frame_energies: List[float] = []
    frame_pans: List[float] = []
    frame_color_splits: List[float] = []
    accum_energy = np.zeros((fh, fw), dtype=np.float32)

    prev_rgb = frames_rgb[0].astype(np.float32)
    prev_gray = prev_rgb.mean(axis=2)

    for i in range(1, len(frames_rgb)):
        curr_rgb = frames_rgb[i].astype(np.float32)
        curr_gray = curr_rgb.mean(axis=2)

        diff = np.abs(curr_rgb - prev_rgb).mean(axis=2)
        # Suppress low-level compression noise
        motion = np.where(diff > 10.0, diff, 0.0)
        motion_maps.append(motion)
        accum_energy += motion

        energy = float(motion.mean()) / 38.0
        frame_energies.append(_clamp01(energy))
        pan = _estimate_pan_shift(prev_gray, curr_gray)
        frame_pans.append(pan)

        # Estimate warm vs cool jersey color balance on active motion pixels
        active_mask = motion > 14.0
        if active_mask.sum() > 20:
            active_px = curr_rgb[active_mask]
            warm = float((active_px[:, 0] > active_px[:, 2] + 18).mean())
            cool = float((active_px[:, 2] > active_px[:, 0] + 18).mean())
            denom = warm + cool + 1e-5
            frame_color_splits.append(_clamp01(warm / denom))
        else:
            frame_color_splits.append(0.5)

        prev_rgb = curr_rgb
        prev_gray = curr_gray

    # Align arrays with timestamps[1:]
    ts_motion = timestamps[1:]
    seg_bounds = _segment_timeline(ts_motion, frame_energies, frame_pans, duration_sec)

    # Zone definitions on broadcast 160x90 frame
    zone_totals: Dict[str, float] = {
        "禁区/篮下 (Paint)": 0.0,
        "罚球线/肘区 (High Post)": 0.0,
        "左侧翼位/底角 (Left Wing)": 0.0,
        "右侧翼位/底角 (Right Wing)": 0.0,
        "弧顶/外线 (Top Key)": 0.0,
    }

    segments: List[DetectedSegment] = []
    for s_idx, (a, b) in enumerate(seg_bounds):
        seg_maps = motion_maps[a : b + 1]
        seg_e = np.mean(frame_energies[a : b + 1])
        seg_pan = np.mean(frame_pans[a : b + 1])
        seg_split = float(np.mean(frame_color_splits[a : b + 1]))

        mean_map = np.mean(seg_maps, axis=0)
        total_m = float(mean_map.sum()) + 1e-5

        # Spatial masks (broadcast view: paint is lower-left/right or center-mid depending on camera)
        paint_mask = mean_map[int(fh * 0.32) : int(fh * 0.78), int(fw * 0.14) : int(fw * 0.36)].sum() + \
                     mean_map[int(fh * 0.32) : int(fh * 0.78), int(fw * 0.64) : int(fw * 0.86)].sum()
        high_post_mask = mean_map[int(fh * 0.30) : int(fh * 0.68), int(fw * 0.34) : int(fw * 0.66)].sum()
        left_wing_mask = mean_map[:, : int(fw * 0.28)].sum()
        right_wing_mask = mean_map[:, int(fw * 0.72) :].sum()
        top_key_mask = mean_map[: int(fh * 0.42), int(fw * 0.28) : int(fw * 0.72)].sum()

        z_scores = {
            "禁区/篮下 (Paint)": float(paint_mask),
            "罚球线/肘区 (High Post)": float(high_post_mask),
            "左侧翼位/底角 (Left Wing)": float(left_wing_mask),
            "右侧翼位/底角 (Right Wing)": float(right_wing_mask),
            "弧顶/外线 (Top Key)": float(top_key_mask),
        }
        for zk, zv in z_scores.items():
            zone_totals[zk] += zv
        dominant_zone = max(z_scores.items(), key=lambda kv: kv[1])[0]

        # Horizontal spread (std of motion X)
        x_proj = mean_map.sum(axis=0)
        xs = np.linspace(0.0, 1.0, fw)
        x_mean = float(np.dot(xs, x_proj) / (x_proj.sum() + 1e-5))
        x_std = math.sqrt(float(np.dot((xs - x_mean) ** 2, x_proj) / (x_proj.sum() + 1e-5)))

        # Screen convergence: peak localized cluster energy relative to mean
        # Divide into 8x5 blocks
        blocks = mean_map.reshape(5, fh // 5, 8, fw // 8).mean(axis=(1, 3))
        top2 = np.sort(blocks.ravel())[-2:].mean()
        screen_conv = _clamp01((top2 / (blocks.mean() + 1e-5) - 1.2) / 3.8)

        # Weakside shift: compare first half vs second half left/right centroid
        mid_k = max(1, len(seg_maps) // 2)
        first_half = np.mean(seg_maps[:mid_k], axis=0).sum(axis=0)
        second_half = np.mean(seg_maps[mid_k:], axis=0).sum(axis=0)
        c1 = float(np.dot(xs, first_half) / (first_half.sum() + 1e-5))
        c2 = float(np.dot(xs, second_half) / (second_half.sum() + 1e-5))
        weakside_shift = _clamp01(abs(c2 - c1) * 3.4 + (left_wing_mask + right_wing_mask) / (total_m * 1.8))

        tempo = _clamp01(seg_e * 0.62 + seg_pan * 0.68)
        paint_density = _clamp01((paint_mask / total_m) * 1.95)
        perimeter_spread = _clamp01(x_std * 3.2)
        high_post_activity = _clamp01((high_post_mask / total_m) * 2.1)

        features = CVSignature(
            tempo=round(tempo, 3),
            paint_density=round(paint_density, 3),
            perimeter_spread=round(perimeter_spread, 3),
            screen_convergence=round(screen_conv, 3),
            high_post_activity=round(high_post_activity, 3),
            weakside_action=round(weakside_shift, 3),
        )

        best_tactic, conf, runner_tactic, runner_conf = _match_tactic(features, tactics)

        start_s = round(ts_motion[a], 2)
        end_s = round(ts_motion[b] if b < len(ts_motion) else duration_sec, 2)
        if s_idx == 0:
            start_s = 0.0
        if s_idx == len(seg_bounds) - 1:
            end_s = round(duration_sec, 2)
        if end_s <= start_s:
            end_s = round(min(duration_sec, start_s + 1.0), 2)

        if tempo >= 0.72:
            pace_label = "快攻转换"
        elif tempo >= 0.50:
            pace_label = "早攻衔接"
        else:
            pace_label = "阵地落位"

        segments.append(
            DetectedSegment(
                segment_id=f"seg-{s_idx + 1}",
                start_sec=start_s,
                end_sec=end_s,
                duration_sec=round(end_s - start_s, 2),
                matched_tactic_id=best_tactic.id,
                matched_tactic_code=best_tactic.code,
                matched_tactic_name_zh=best_tactic.name_zh,
                matched_tactic_name_en=best_tactic.name_en,
                category=best_tactic.category,
                confidence=conf,
                runner_up_name=runner_tactic.name_zh if runner_tactic else None,
                runner_up_confidence=runner_conf if runner_tactic else None,
                features=features,
                dominant_zone=dominant_zone,
                possession_pace=pace_label,
                team_activity_balance=round(seg_split, 3),
                analyst_note="",
            )
        )

    # Render heatmap PNG locally
    heatmap_filename = f"{analysis_id}.png"
    heatmap_path = HEATMAPS_DIR / heatmap_filename
    _render_heatmap_png(accum_energy, heatmap_path)

    # Normalize zone distribution
    z_sum = sum(zone_totals.values()) + 1e-5
    zone_distribution = {k: round(v / z_sum, 3) for k, v in zone_totals.items()}

    # Build tactic breakdown
    counts: Dict[str, dict] = {}
    for seg in segments:
        entry = counts.setdefault(
            seg.matched_tactic_id,
            {
                "tactic_id": seg.matched_tactic_id,
                "code": seg.matched_tactic_code,
                "name_zh": seg.matched_tactic_name_zh,
                "name_en": seg.matched_tactic_name_en,
                "category": seg.category,
                "count": 0,
                "avg_confidence": 0.0,
            },
        )
        entry["count"] += 1
        entry["avg_confidence"] += seg.confidence

    breakdown = []
    for v in counts.values():
        v["avg_confidence"] = round(v["avg_confidence"] / v["count"], 3)
        v["share"] = round(v["count"] / max(len(segments), 1), 3)
        breakdown.append(v)
    breakdown.sort(key=lambda x: x["count"], reverse=True)

    avg_tempo = round(float(np.mean([s.features.tempo for s in segments])), 3)
    avg_spread = round(float(np.mean([s.features.perimeter_spread for s in segments])), 3)
    avg_paint = round(float(np.mean([s.features.paint_density for s in segments])), 3)
    avg_pan = float(np.mean(frame_pans))
    court_view = "全场转播视角 (Full-Court Broadcast)" if avg_pan > 0.22 else "半场战术视角 (Half-Court Tactical)"

    top_tactic = breakdown[0]
    top_zone = max(zone_distribution.items(), key=lambda kv: kv[1])[0]
    fast_count = sum(1 for s in segments if s.possession_pace == "快攻转换")

    key_insights = [
        f"共识别 {len(segments)} 个战术回合，最高频战术为「{top_tactic['name_zh']}」（出现 {top_tactic['count']} 次，占比 {int(top_tactic['share']*100)}%）。",
        f"球队进攻热区集中在「{top_zone}」，空间拉开指数 {int(avg_spread*100)}%，禁区密度 {int(avg_paint*100)}%。",
        f"整体节奏指数 {int(avg_tempo*100)}%（含 {fast_count} 次快攻转换回合），镜头判定为 {court_view}。",
        "所有视频解码、特征提取与热力图渲染均在本地完成，未上传任何云端服务器。",
    ]

    return AnalysisSummary(
        analysis_id=analysis_id,
        video_filename=original_filename,
        video_url=video_url,
        video_size_mb=video_size_mb,
        duration_sec=round(duration_sec, 2),
        fps=round(fps, 2),
        width=width,
        height=height,
        sampled_frames=len(frames_rgb),
        created_at=datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        team_name=team_name or "主队",
        opponent_name=opponent_name or "客队",
        court_view=court_view,
        avg_tempo=avg_tempo,
        avg_perimeter_spread=avg_spread,
        avg_paint_density=avg_paint,
        heatmap_url=f"/local_data/heatmaps/{heatmap_filename}",
        zone_distribution=zone_distribution,
        tactic_breakdown=breakdown,
        segments=segments,
        key_insights=key_insights,
        keep_video_locally=keep_video_locally,
    )
