from __future__ import annotations

import math
from pathlib import Path
from typing import List, Tuple

from PIL import Image, ImageDraw, ImageFont

from backend.models import Tactic
from backend.storage import GIFS_DIR, ensure_dirs


def _lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def _ease_in_out(t: float) -> float:
    return 0.5 - 0.5 * math.cos(math.pi * max(0.0, min(1.0, t)))


def _load_font(size: int) -> ImageFont.ImageFont:
    candidates = [
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Helvetica.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def _draw_court(draw: ImageDraw.ImageDraw, w: int, h: int, court_type: str, pad_x: int, pad_top: int, pad_bot: int) -> Tuple[int, int, int, int]:
    cx0, cy0 = pad_x, pad_top
    cw, ch = w - 2 * pad_x, h - pad_top - pad_bot
    cx1, cy1 = cx0 + cw, cy0 + ch

    # Dark studio background
    draw.rectangle([0, 0, w, h], fill=(15, 22, 34))
    # Hardwood floor
    draw.rectangle([cx0, cy0, cx1, cy1], fill=(208, 160, 102), outline=(245, 245, 245), width=3)

    # Subtle planks
    for i in range(1, 14):
        py = cy0 + int(ch * i / 14)
        draw.line([cx0 + 2, py, cx1 - 2, py], fill=(196, 148, 92), width=1)

    line_col = (248, 250, 252)
    paint_col = (28, 78, 128)

    if court_type == "half":
        # Paint (key)
        px0 = cx0 + int(cw * 0.34)
        px1 = cx0 + int(cw * 0.66)
        py1 = cy0 + int(ch * 0.39)
        draw.rectangle([px0, cy0, px1, py1], fill=paint_col, outline=line_col, width=2)
        # Free throw circle
        ft_r = int(cw * 0.12)
        draw.ellipse([cx0 + cw // 2 - ft_r, py1 - ft_r, cx0 + cw // 2 + ft_r, py1 + ft_r], outline=line_col, width=2)
        # 3-point arc
        arc_r = int(cw * 0.43)
        rim_x = cx0 + cw // 2
        rim_y = cy0 + int(ch * 0.105)
        draw.line([cx0 + int(cw * 0.07), cy0, cx0 + int(cw * 0.07), cy0 + int(ch * 0.24)], fill=line_col, width=2)
        draw.line([cx1 - int(cw * 0.07), cy0, cx1 - int(cw * 0.07), cy0 + int(ch * 0.24)], fill=line_col, width=2)
        draw.arc([rim_x - arc_r, rim_y - arc_r, rim_x + arc_r, rim_y + arc_r], start=18, end=162, fill=line_col, width=2)
        # Backboard & rim
        draw.line([rim_x - 22, cy0 + int(ch * 0.075), rim_x + 22, cy0 + int(ch * 0.075)], fill=(255, 255, 255), width=4)
        draw.ellipse([rim_x - 7, rim_y - 7, rim_x + 7, rim_y + 7], outline=(234, 88, 12), width=3)
        # Half court center arc
        hc_r = int(cw * 0.12)
        draw.arc([rim_x - hc_r, cy1 - hc_r, rim_x + hc_r, cy1 + hc_r], start=180, end=360, fill=line_col, width=2)
    else:
        # Full court (vertical)
        mid_y = cy0 + ch // 2
        draw.line([cx0, mid_y, cx1, mid_y], fill=line_col, width=2)
        hc_r = int(cw * 0.11)
        draw.ellipse([cx0 + cw // 2 - hc_r, mid_y - hc_r, cx0 + cw // 2 + hc_r, mid_y + hc_r], outline=line_col, width=2)
        # Top paint
        px0, px1 = cx0 + int(cw * 0.34), cx0 + int(cw * 0.66)
        draw.rectangle([px0, cy0, px1, cy0 + int(ch * 0.20)], fill=paint_col, outline=line_col, width=2)
        # Bottom paint
        draw.rectangle([px0, cy1 - int(ch * 0.20), px1, cy1], fill=paint_col, outline=line_col, width=2)
        rim_x = cx0 + cw // 2
        draw.ellipse([rim_x - 6, cy0 + int(ch * 0.06) - 6, rim_x + 6, cy0 + int(ch * 0.06) + 6], outline=(234, 88, 12), width=3)
        draw.ellipse([rim_x - 6, cy1 - int(ch * 0.06) - 6, rim_x + 6, cy1 - int(ch * 0.06) + 6], outline=(234, 88, 12), width=3)

    return cx0, cy0, cw, ch


def _draw_arrow(draw: ImageDraw.ImageDraw, x0: float, y0: float, x1: float, y1: float, color: Tuple[int, int, int], dashed: bool = False, width: int = 3) -> None:
    dx, dy = x1 - x0, y1 - y0
    dist = math.hypot(dx, dy)
    if dist < 6:
        return
    if dashed:
        steps = max(2, int(dist / 10))
        for i in range(0, steps, 2):
            t0 = i / steps
            t1 = min(1.0, (i + 1) / steps)
            draw.line([_lerp(x0, x1, t0), _lerp(y0, y1, t0), _lerp(x0, x1, t1), _lerp(y0, y1, t1)], fill=color, width=width)
    else:
        draw.line([x0, y0, x1, y1], fill=color, width=width)
    # Arrowhead
    ang = math.atan2(dy, dx)
    head_len = 9
    a1 = ang + math.pi * 0.82
    a2 = ang - math.pi * 0.82
    draw.polygon(
        [
            (x1, y1),
            (x1 + head_len * math.cos(a1), y1 + head_len * math.sin(a1)),
            (x1 + head_len * math.cos(a2), y1 + head_len * math.sin(a2)),
        ],
        fill=color,
    )


def render_tactic_gif(tactic: Tactic, force: bool = False) -> Path:
    ensure_dirs()
    out_path = GIFS_DIR / f"{tactic.id}.gif"
    if out_path.exists() and not force:
        return out_path

    w, h = 540, 580
    pad_x, pad_top, pad_bot = 24, 58, 56
    font_title = _load_font(17)
    font_sub = _load_font(13)
    font_player = _load_font(13)

    frames: List[Image.Image] = []
    durations: List[int] = []
    steps = tactic.steps
    subframes_per_transition = 10

    def to_px(nx: float, ny: float, cx0: int, cy0: int, cw: int, ch: int) -> Tuple[float, float]:
        return cx0 + (nx / 100.0) * cw, cy0 + (ny / 100.0) * ch

    for s_idx, step in enumerate(steps):
        next_step = steps[s_idx + 1] if s_idx + 1 < len(steps) else None
        p_map_curr = {p.id: p for p in step.players}
        p_map_next = {p.id: p for p in next_step.players} if next_step else p_map_curr

        total_sub = subframes_per_transition if next_step else 6
        frame_ms = max(70, int(step.duration_ms / max(total_sub, 1)))

        for sub in range(total_sub):
            t_raw = sub / max(total_sub - 1, 1) if next_step else 0.0
            t = _ease_in_out(t_raw)

            img = Image.new("RGB", (w, h), (15, 22, 34))
            draw = ImageDraw.Draw(img)
            cx0, cy0, cw, ch = _draw_court(draw, w, h, tactic.court_type, pad_x, pad_top, pad_bot)

            # Header
            header_text = f"{tactic.code}  {tactic.name_zh}"
            draw.text((pad_x, 14), header_text[:38], fill=(248, 250, 252), font=font_title)
            draw.text((pad_x, 36), f"步骤 {s_idx + 1}/{len(steps)}: {step.title}", fill=(251, 146, 60), font=font_sub)

            # Draw action vectors from current step -> next step
            if next_step:
                for pid, p0 in p_map_curr.items():
                    p1 = p_map_next.get(pid, p0)
                    x0, y0 = to_px(p0.x, p0.y, cx0, cy0, cw, ch)
                    x1, y1 = to_px(p1.x, p1.y, cx0, cy0, cw, ch)
                    if math.hypot(x1 - x0, y1 - y0) > 10:
                        if p0.action == "dribble":
                            _draw_arrow(draw, x0, y0, x1, y1, (250, 204, 21), dashed=False, width=3)
                        elif p0.team == "offense":
                            _draw_arrow(draw, x0, y0, x1, y1, (56, 189, 248), dashed=False, width=2)
                    if p0.action == "screen":
                        # Draw T-bar screen symbol
                        sx, sy = to_px(_lerp(p0.x, p1.x, t), _lerp(p0.y, p1.y, t), cx0, cy0, cw, ch)
                        draw.line([sx - 14, sy - 16, sx + 14, sy - 16], fill=(250, 204, 21), width=4)

                # Pass vector
                bx0, by0 = to_px(step.ball.x, step.ball.y, cx0, cy0, cw, ch)
                bx1, by1 = to_px(next_step.ball.x, next_step.ball.y, cx0, cy0, cw, ch)
                if next_step.ball.action == "pass" or step.ball.action == "pass":
                    _draw_arrow(draw, bx0, by0, bx1, by1, (249, 115, 22), dashed=True, width=2)

            # Draw players interpolated
            for pid, p0 in p_map_curr.items():
                p1 = p_map_next.get(pid, p0)
                px, py = to_px(_lerp(p0.x, p1.x, t), _lerp(p0.y, p1.y, t), cx0, cy0, cw, ch)
                r = 15
                if p0.team == "offense":
                    fill_col = (234, 88, 12)
                    outline_col = (255, 255, 255)
                else:
                    fill_col = (37, 99, 235)
                    outline_col = (226, 232, 240)
                draw.ellipse([px - r, py - r, px + r, py + r], fill=fill_col, outline=outline_col, width=2)
                bbox = draw.textbbox((0, 0), pid, font=font_player)
                tw = bbox[2] - bbox[0]
                th = bbox[3] - bbox[1]
                draw.text((px - tw / 2, py - th / 2 - 1), pid, fill=(255, 255, 255), font=font_player)

            # Draw basketball interpolated
            b0 = step.ball
            b1 = next_step.ball if next_step else b0
            bx, by = to_px(_lerp(b0.x, b1.x, t), _lerp(b0.y, b1.y, t), cx0, cy0, cw, ch)
            br = 8
            draw.ellipse([bx - br, by - br, bx + br, by + br], fill=(249, 115, 22), outline=(30, 20, 10), width=2)
            draw.line([bx - br + 1, by, bx + br - 1, by], fill=(30, 20, 10), width=1)
            draw.line([bx, by - br + 1, bx, by + br - 1], fill=(30, 20, 10), width=1)

            # Footer caption
            desc = step.description[:44] + ("..." if len(step.description) > 44 else "")
            draw.text((pad_x, h - 44), desc, fill=(203, 213, 225), font=font_sub)
            draw.text((w - 175, h - 22), "HoopVision Local Studio", fill=(100, 116, 139), font=font_sub)

            frames.append(img.convert("P", palette=Image.ADAPTIVE, colors=128))
            durations.append(frame_ms)

    # Hold final frame slightly longer before looping
    if durations:
        durations[-1] = 850

    frames[0].save(
        out_path,
        save_all=True,
        append_images=frames[1:],
        duration=durations,
        loop=0,
        optimize=True,
    )
    return out_path
