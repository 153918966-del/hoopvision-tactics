from __future__ import annotations

import io
import tempfile
from pathlib import Path

import av
import numpy as np
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from backend.main import app

client = TestClient(app)


def _generate_synthetic_basketball_mp4(out_path: Path, seconds: int = 10, fps: int = 10) -> None:
    """Create a real local MP4 video simulating a half-court PnR followed by a fast-break pan."""
    w, h = 320, 180
    container = av.open(str(out_path), mode="w")
    stream = container.add_stream("mpeg4", rate=fps)
    stream.width = w
    stream.height = h
    stream.pix_fmt = "yuv420p"

    total_frames = seconds * fps
    for f in range(total_frames):
        img = Image.new("RGB", (w, h), (195, 145, 90))
        draw = ImageDraw.Draw(img)
        # Draw court lines (with horizontal pan during second half to simulate transition)
        pan_x = int((f - total_frames // 2) * 2.5) if f > total_frames // 2 else 0
        draw.rectangle([15 - pan_x, 15, w - 15 - pan_x, h - 15], outline=(245, 245, 245), width=2)
        draw.line([w // 2 - pan_x, 15, w // 2 - pan_x, h - 15], fill=(245, 245, 245), width=2)

        # Moving offense (orange) and defense (blue) players
        t = f / max(total_frames - 1, 1)
        off_players = [
            (int(120 + 65 * np.sin(t * 4.0)), int(70 + 35 * np.cos(t * 3.0))),
            (int(160 + 50 * np.cos(t * 5.0)), int(110 - 40 * np.sin(t * 2.5))),
            (int(70 + 30 * np.sin(t * 2.0)), int(145)),
            (int(240 - 35 * np.sin(t * 3.5)), int(40 + 30 * np.cos(t * 2.0))),
            (int(155 + 20 * np.sin(t * 6.0)), int(85 + 20 * np.cos(t * 4.0))),
        ]
        def_players = [(px - 10, py + 8) for (px, py) in off_players]

        for px, py in off_players:
            draw.ellipse([px - 6, py - 6, px + 6, py + 6], fill=(235, 90, 20), outline=(255, 255, 255))
        for px, py in def_players:
            draw.ellipse([px - 6, py - 6, px + 6, py + 6], fill=(35, 95, 230), outline=(255, 255, 255))

        frame = av.VideoFrame.from_ndarray(np.asarray(img), format="rgb24")
        for packet in stream.encode(frame):
            container.mux(packet)

    for packet in stream.encode():
        container.mux(packet)
    container.close()


def run_all_tests() -> None:
    print("1. Testing health & local storage stats...")
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["mode"] == "local_only"

    print("2. Testing default international tactics library...")
    r = client.get("/api/tactics")
    assert r.status_code == 200
    tactics = r.json()
    assert len(tactics) >= 15, f"Expected >=15 default tactics, got {len(tactics)}"

    print("3. Testing tactic CRUD (Create -> Read -> Update -> GIF Export -> Delete)...")
    new_payload = {
        "code": "Test-5Out",
        "name_zh": "五外拉空延时配合 (测试)",
        "name_en": "5-Out Delay Action",
        "category": "进攻战术",
        "court_type": "half",
        "difficulty": "中级",
        "tags": ["测试", "五外空间"],
        "summary": "五人全部站在三分线外拉开空间，中锋弧顶策应手递手。",
        "coaching_points": ["保持五外间距", "背切果断"],
        "counters": ["反跑空切"],
        "cv_signature": {
            "tempo": 0.6,
            "paint_density": 0.35,
            "perimeter_spread": 0.95,
            "screen_convergence": 0.72,
            "high_post_activity": 0.65,
            "weakside_action": 0.80,
        },
        "steps": [
            {
                "step_index": 0,
                "title": "1. 五外站位",
                "description": "5号位弧顶持球策应。",
                "duration_ms": 1200,
                "players": [
                    {"id": "1", "team": "offense", "x": 18, "y": 48, "action": "cut"},
                    {"id": "5", "team": "offense", "x": 50, "y": 64, "action": "pass"},
                ],
                "ball": {"holder_id": "5", "x": 50, "y": 64, "action": "hold"},
            },
            {
                "step_index": 1,
                "title": "2. 空切篮下",
                "description": "1号位反跑切向篮下接球。",
                "duration_ms": 1200,
                "players": [
                    {"id": "1", "team": "offense", "x": 48, "y": 16, "action": "shoot"},
                    {"id": "5", "team": "offense", "x": 50, "y": 64, "action": "pass"},
                ],
                "ball": {"holder_id": "1", "x": 48, "y": 16, "action": "pass"},
            },
        ],
    }
    r = client.post("/api/tactics", json=new_payload)
    assert r.status_code == 201, r.text
    created = r.json()
    tid = created["id"]

    r = client.put(f"/api/tactics/{tid}", json={"difficulty": "高级"})
    assert r.status_code == 200 and r.json()["difficulty"] == "高级"

    # GIF export test
    r_gif = client.get(f"/api/tactics/{tid}/gif")
    assert r_gif.status_code == 200
    assert r_gif.headers["content-type"].startswith("image/gif")
    gif_img = Image.open(io.BytesIO(r_gif.content))
    assert getattr(gif_img, "is_animated", False) and getattr(gif_img, "n_frames", 1) > 5

    # Built-in tactic GIF export test
    r_gif2 = client.get("/api/tactics/pnr-spread/gif")
    assert r_gif2.status_code == 200 and len(r_gif2.content) > 5000

    print("4. Testing real local MP4 video upload & automatic tactical analysis...")
    with tempfile.TemporaryDirectory() as tmpdir:
        mp4_path = Path(tmpdir) / "sample_game.mp4"
        _generate_synthetic_basketball_mp4(mp4_path, seconds=12, fps=10)
        with mp4_path.open("rb") as f:
            r_ana = client.post(
                "/api/analyze",
                files={"file": ("sample_game.mp4", f, "video/mp4")},
                data={"team_name": "蓝队", "opponent_name": "红队", "keep_video_locally": "true"},
            )
    assert r_ana.status_code == 200, r_ana.text
    analysis = r_ana.json()
    aid = analysis["analysis_id"]
    assert analysis["sampled_frames"] >= 10
    assert len(analysis["segments"]) >= 2
    assert analysis["heatmap_url"].startswith("/local_data/heatmaps/")

    # Verify heatmap image is served
    r_hm = client.get(analysis["heatmap_url"])
    assert r_hm.status_code == 200 and len(r_hm.content) > 2000

    # Verify segment note update & manual tactic override
    seg_id = analysis["segments"][0]["segment_id"]
    r_patch = client.patch(
        f"/api/analyses/{aid}/segments/{seg_id}",
        json={"analyst_note": "高位挡拆顺下非常坚决", "matched_tactic_id": tid},
    )
    assert r_patch.status_code == 200
    assert r_patch.json()["segments"][0]["analyst_note"] == "高位挡拆顺下非常坚决"
    assert r_patch.json()["segments"][0]["matched_tactic_id"] == tid

    # Clean up test analysis & test tactic
    r_del_a = client.delete(f"/api/analyses/{aid}")
    assert r_del_a.status_code == 200
    r_del_t = client.delete(f"/api/tactics/{tid}")
    assert r_del_t.status_code == 200

    print("ALL END-TO-END TESTS PASSED SUCCESSFULLY!")


if __name__ == "__main__":
    run_all_tests()
