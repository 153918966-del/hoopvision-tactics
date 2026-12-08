/* HoopVision 100% 本地视频自动技战术分析引擎
 * - 使用原生 HTML5 <video> + 离屏 <canvas> 逐帧解码抽样（零上传、零服务器依赖）
 * - 提取 7 维战术视觉特征（tempo, paint, spread, screen, highpost, weak, ballmove）
 * - 自动切分攻防回合，并直接通过 HV.matchTactics() 与当前完整的 50+ 国际/NCAA/自定义战术库实时匹配
 * - 支持分析师人工纠错后将特征写入对应战术的 exemplars（样本库），越用越准
 */
(function () {
  const HV = (window.HV = window.HV || {});
  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  function estimatePanShift(prevGray, currGray, fw, fh, maxShift = 10) {
    const pProf = new Float32Array(fw);
    const cProf = new Float32Array(fw);
    for (let y = 0; y < fh; y++) {
      const row = y * fw;
      for (let x = 0; x < fw; x++) {
        pProf[x] += prevGray[row + x];
        cProf[x] += currGray[row + x];
      }
    }
    let pm = 0, cm = 0;
    for (let x = 0; x < fw; x++) {
      pProf[x] /= fh;
      cProf[x] /= fh;
      pm += pProf[x];
      cm += cProf[x];
    }
    pm /= fw;
    cm /= fw;
    for (let x = 0; x < fw; x++) {
      pProf[x] -= pm;
      cProf[x] -= cm;
    }

    let bestShift = 0;
    let bestScore = -1e18;
    for (let s = -maxShift; s <= maxShift; s++) {
      let sc = 0;
      if (s >= 0) {
        for (let x = 0; x < fw - s; x++) sc += pProf[x] * cProf[x + s];
      } else {
        for (let x = -s; x < fw; x++) sc += pProf[x] * cProf[x + s];
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestShift = s;
      }
    }
    return Math.abs(bestShift) / maxShift;
  }

  function segmentTimeline(timestamps, energies, pans, duration) {
    const n = timestamps.length;
    if (n <= 4 || duration <= 6) return [[0, Math.max(0, n - 1)]];

    const targetSegs = Math.max(2, Math.min(16, Math.round(duration / 7.0)));
    const minGap = Math.max(3, Math.floor(n / (targetSegs * 2)));

    let eMin = 1e9, eMax = -1e9, pMin = 1e9, pMax = -1e9;
    for (let i = 0; i < n; i++) {
      if (energies[i] < eMin) eMin = energies[i];
      if (energies[i] > eMax) eMax = energies[i];
      if (pans[i] < pMin) pMin = pans[i];
      if (pans[i] > pMax) pMax = pans[i];
    }
    const bScore = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const en = (energies[i] - eMin) / (eMax - eMin + 1e-6);
      const pn = (pans[i] - pMin) / (pMax - pMin + 1e-6);
      bScore[i] = (1 - en) * 0.55 + pn * 0.45;
    }

    const cuts = [0];
    const step = n / targetSegs;
    for (let k = 1; k < targetSegs; k++) {
      const center = Math.round(k * step);
      const lo = Math.max(cuts[cuts.length - 1] + minGap, center - minGap);
      const hi = Math.min(n - minGap, center + minGap);
      if (lo >= hi) continue;
      let bestIdx = lo;
      for (let i = lo + 1; i < hi; i++) {
        if (bScore[i] > bScore[bestIdx]) bestIdx = i;
      }
      cuts.push(bestIdx);
    }
    cuts.push(n - 1);

    const out = [];
    for (let i = 0; i < cuts.length - 1; i++) {
      if (cuts[i + 1] > cuts[i]) out.push([cuts[i], cuts[i + 1]]);
    }
    return out.length ? out : [[0, n - 1]];
  }

  function renderHeatmapDataUrl(accum, fw, fh) {
    const w = 520, h = 320;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");

    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, w, h);

    const pad = 18;
    const cx0 = pad, cy0 = pad, cw = w - pad * 2, ch = h - pad * 2;
    ctx.fillStyle = "#1c273a";
    ctx.fillRect(cx0, cy0, cw, ch);

    // Court outlines
    ctx.strokeStyle = "rgba(148,163,184,0.75)";
    ctx.lineWidth = 2;
    ctx.strokeRect(cx0, cy0, cw, ch);
    const mx = cx0 + cw / 2, my = cy0 + ch / 2;
    ctx.beginPath();
    ctx.moveTo(mx, cy0);
    ctx.lineTo(mx, cy0 + ch);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(mx, my, 32, 0, Math.PI * 2);
    ctx.stroke();
    const pw = cw * 0.19, ph = ch * 0.36;
    ctx.strokeRect(cx0, my - ph / 2, pw, ph);
    ctx.strokeRect(cx0 + cw - pw, my - ph / 2, pw, ph);

    // Heat overlay
    let maxV = 1e-6;
    for (let i = 0; i < accum.length; i++) if (accum[i] > maxV) maxV = accum[i];
    const hc = document.createElement("canvas");
    hc.width = fw;
    hc.height = fh;
    const hctx = hc.getContext("2d");
    const img = hctx.createImageData(fw, fh);
    for (let i = 0; i < accum.length; i++) {
      const v = Math.pow(accum[i] / maxV, 0.72);
      const r = clamp01((v - 0.32) * 2.2);
      const g = clamp01(v < 0.6 ? v * 1.8 : (1 - v) * 2.2);
      const b = clamp01((0.55 - v) * 1.8);
      const a = clamp01(v * 0.92);
      img.data[i * 4] = Math.round(r * 255);
      img.data[i * 4 + 1] = Math.round(g * 255);
      img.data[i * 4 + 2] = Math.round(b * 255);
      img.data[i * 4 + 3] = Math.round(a * 230);
    }
    hctx.putImageData(img, 0, 0);

    ctx.save();
    ctx.filter = "blur(6px)";
    ctx.drawImage(hc, cx0, cy0, cw, ch);
    ctx.restore();

    ctx.strokeStyle = "rgba(226,232,240,0.85)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx0, cy0, cw, ch);
    return c.toDataURL("image/png");
  }

  function seekVideo(video, timeSec) {
    return new Promise((resolve) => {
      const onSeeked = () => {
        video.removeEventListener("seeked", onSeeked);
        resolve();
      };
      video.addEventListener("seeked", onSeeked);
      video.currentTime = Math.max(0, Math.min(timeSec, Math.max(0, video.duration - 0.05)));
    });
  }

  HV.analyzeLocalVideo = async function (file, normTactics, opts = {}) {
    const { teamName = "主队", oppName = "客队", mode = "all", onProgress = () => {} } = opts;
    if (!normTactics || !normTactics.length) throw new Error("战术库为空，请先添加或恢复默认战术。");

    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = objectUrl;

    await new Promise((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("无法解码此视频文件，请确认是常见 MP4 / MOV / WebM 格式。"));
    });

    const duration = Number(video.duration) || 0;
    if (duration < 0.8) throw new Error("视频时长过短（需大于 1 秒）。");

    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    // Sample ~2 frames/sec, capped at 110 frames for crisp local responsiveness
    const sampleCount = Math.max(6, Math.min(110, Math.round(duration * 2.0)));
    const fw = 128, fh = 72;
    const offCanvas = document.createElement("canvas");
    offCanvas.width = fw;
    offCanvas.height = fh;
    const offCtx = offCanvas.getContext("2d", { willReadFrequently: true });

    const motionMaps = [];
    const timestamps = [];
    const energies = [];
    const pans = [];
    const accum = new Float32Array(fw * fh);

    let prevRgb = null;
    let prevGray = null;

    for (let i = 0; i < sampleCount; i++) {
      const tSec = (i / Math.max(sampleCount - 1, 1)) * Math.max(0.1, duration - 0.08);
      await seekVideo(video, tSec);
      offCtx.drawImage(video, 0, 0, fw, fh);
      const data = offCtx.getImageData(0, 0, fw, fh).data;

      const currRgb = new Uint8Array(fw * fh * 3);
      const currGray = new Float32Array(fw * fh);
      for (let p = 0; p < fw * fh; p++) {
        const r = data[p * 4], g = data[p * 4 + 1], b = data[p * 4 + 2];
        currRgb[p * 3] = r;
        currRgb[p * 3 + 1] = g;
        currRgb[p * 3 + 2] = b;
        currGray[p] = (r + g + b) / 3;
      }

      if (prevRgb) {
        const motion = new Float32Array(fw * fh);
        let sumM = 0;
        for (let p = 0; p < fw * fh; p++) {
          const d =
            (Math.abs(currRgb[p * 3] - prevRgb[p * 3]) +
              Math.abs(currRgb[p * 3 + 1] - prevRgb[p * 3 + 1]) +
              Math.abs(currRgb[p * 3 + 2] - prevRgb[p * 3 + 2])) /
            3;
          const v = d > 10 ? d : 0;
          motion[p] = v;
          accum[p] += v;
          sumM += v;
        }
        motionMaps.push(motion);
        timestamps.push(tSec);
        energies.push(clamp01(sumM / (fw * fh * 36)));
        pans.push(estimatePanShift(prevGray, currGray, fw, fh));
      }

      prevRgb = currRgb;
      prevGray = currGray;
      onProgress(Math.round(((i + 1) / sampleCount) * 85));
    }

    const segBounds = segmentTimeline(timestamps, energies, pans, duration);

    const filterFn =
      mode === "offense"
        ? (t) => t.category !== "防守战术"
        : mode === "defense"
        ? (t) => t.category === "防守战术"
        : null;

    const zoneTotals = {
      "禁区/篮下 (Paint)": 0,
      "罚球线/肘区 (High Post)": 0,
      "左侧翼位/底角 (Left)": 0,
      "右侧翼位/底角 (Right)": 0,
      "弧顶/外线 (Top Key)": 0,
    };

    const segments = segBounds.map(([a, b], idx) => {
      const len = b - a + 1;
      const meanMap = new Float32Array(fw * fh);
      let eSum = 0, pSum = 0;
      for (let k = a; k <= b; k++) {
        eSum += energies[k];
        pSum += pans[k];
        const m = motionMaps[k];
        for (let p = 0; p < fw * fh; p++) meanMap[p] += m[p] / len;
      }
      const segE = eSum / len;
      const segPan = pSum / len;

      let totalM = 1e-5, paintM = 0, hpM = 0, leftM = 0, rightM = 0, topM = 0;
      const xProj = new Float32Array(fw);
      for (let y = 0; y < fh; y++) {
        const ny = y / fh;
        for (let x = 0; x < fw; x++) {
          const nx = x / fw;
          const v = meanMap[y * fw + x];
          totalM += v;
          xProj[x] += v;
          if (ny >= 0.3 && ny <= 0.78 && ((nx >= 0.14 && nx <= 0.36) || (nx >= 0.64 && nx <= 0.86))) paintM += v;
          if (ny >= 0.3 && ny <= 0.68 && nx >= 0.34 && nx <= 0.66) hpM += v;
          if (nx < 0.28) leftM += v;
          if (nx > 0.72) rightM += v;
          if (ny < 0.42 && nx >= 0.28 && nx <= 0.72) topM += v;
        }
      }

      const zMap = {
        "禁区/篮下 (Paint)": paintM,
        "罚球线/肘区 (High Post)": hpM,
        "左侧翼位/底角 (Left)": leftM,
        "右侧翼位/底角 (Right)": rightM,
        "弧顶/外线 (Top Key)": topM,
      };
      let dominantZone = "禁区/篮下 (Paint)";
      let bestZ = -1;
      Object.keys(zMap).forEach((zk) => {
        zoneTotals[zk] += zMap[zk];
        if (zMap[zk] > bestZ) {
          bestZ = zMap[zk];
          dominantZone = zk;
        }
      });

      // Horizontal spread
      let xMean = 0;
      for (let x = 0; x < fw; x++) xMean += (x / fw) * xProj[x];
      xMean /= totalM;
      let xVar = 0;
      for (let x = 0; x < fw; x++) xVar += (x / fw - xMean) ** 2 * xProj[x];
      const xStd = Math.sqrt(xVar / totalM);

      // Localized convergence (8x4 grid peaks)
      const gx = 8, gy = 4;
      const blocks = [];
      let bMean = 0;
      for (let by = 0; by < gy; by++) {
        for (let bx = 0; bx < gx; bx++) {
          let s = 0;
          const y0 = Math.floor((by * fh) / gy), y1 = Math.floor(((by + 1) * fh) / gy);
          const x0 = Math.floor((bx * fw) / gx), x1 = Math.floor(((bx + 1) * fw) / gx);
          for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += meanMap[y * fw + x];
          const avg = s / Math.max(1, (y1 - y0) * (x1 - x0));
          blocks.push(avg);
          bMean += avg;
        }
      }
      bMean /= blocks.length;
      blocks.sort((u, v) => v - u);
      const top2 = (blocks[0] + blocks[1]) / 2;
      const screenConv = clamp01((top2 / (bMean + 1e-5) - 1.15) / 3.6);

      // First-half vs second-half centroid shift (weakside & ball reversal)
      const mid = a + Math.max(1, Math.floor(len / 2));
      const centroidX = (sIdx, eIdx) => {
        let num = 0, den = 1e-5;
        for (let k = sIdx; k <= eIdx; k++) {
          const m = motionMaps[k];
          for (let y = 0; y < fh; y++) {
            for (let x = 0; x < fw; x++) {
              const v = m[y * fw + x];
              num += (x / fw) * v;
              den += v;
            }
          }
        }
        return num / den;
      };
      const shift = Math.abs(centroidX(mid, b) - centroidX(a, Math.max(a, mid - 1)));
      const ballReversals = clamp01(shift * 4.2 + (leftM > 0.12 * totalM && rightM > 0.12 * totalM ? 0.35 : 0));

      const features = {
        tempo: Math.round(clamp01(segE * 0.62 + segPan * 0.68) * 1000) / 1000,
        paint: Math.round(clamp01((paintM / totalM) * 2.0) * 1000) / 1000,
        spread: Math.round(clamp01(xStd * 3.2) * 1000) / 1000,
        screen: Math.round(screenConv * 1000) / 1000,
        highpost: Math.round(clamp01((hpM / totalM) * 2.1) * 1000) / 1000,
        weak: Math.round(clamp01(shift * 3.2 + (leftM + rightM) / (totalM * 1.9)) * 1000) / 1000,
        ballmove: Math.round(ballReversals * 1000) / 1000,
      };

      const ranked = HV.matchTactics(features, normTactics, filterFn);
      const best = ranked[0];
      const top3 = ranked.slice(0, 3);

      const startSec = idx === 0 ? 0 : Math.round(timestamps[a] * 100) / 100;
      const endSec = idx === segBounds.length - 1 ? Math.round(duration * 100) / 100 : Math.round(timestamps[b] * 100) / 100;
      const pace = features.tempo >= 0.7 ? "快攻转换" : features.tempo >= 0.48 ? "早攻衔接" : "阵地落位";

      return {
        segment_id: `seg-${idx + 1}`,
        start_sec: startSec,
        end_sec: Math.max(startSec + 0.5, endSec),
        duration_sec: Math.round(Math.max(0.5, endSec - startSec) * 100) / 100,
        matched_tactic_id: best.id,
        matched_tactic_code: best.code,
        matched_tactic_name_zh: best.name_zh,
        category: best.category,
        confidence: best.score,
        from_exemplar: best.fromExemplar,
        candidates: top3,
        features,
        dominant_zone: dominantZone,
        possession_pace: pace,
        analyst_note: "",
      };
    });

    onProgress(95);
    const heatmapDataUrl = renderHeatmapDataUrl(accum, fw, fh);

    const zSum = Object.values(zoneTotals).reduce((a, b) => a + b, 0) + 1e-5;
    const zoneDistribution = {};
    Object.keys(zoneTotals).forEach((k) => {
      zoneDistribution[k] = Math.round((zoneTotals[k] / zSum) * 1000) / 1000;
    });

    const avg = (k) => Math.round((segments.reduce((s, x) => s + x.features[k], 0) / segments.length) * 1000) / 1000;
    const avgPan = pans.reduce((a, b) => a + b, 0) / Math.max(1, pans.length);
    const courtView = avgPan > 0.22 ? "全场转播视角" : "半场战术视角";

    const summary = {
      analysis_id: "ana-" + Date.now().toString(36),
      video_filename: file.name,
      video_size_mb: Math.round((file.size / (1024 * 1024)) * 100) / 100,
      duration_sec: Math.round(duration * 100) / 100,
      width,
      height,
      sampled_frames: sampleCount,
      created_at: new Date().toISOString().slice(0, 19).replace("T", " "),
      team_name: teamName,
      opponent_name: oppName,
      court_view: courtView,
      avg_tempo: avg("tempo"),
      avg_spread: avg("spread"),
      avg_paint: avg("paint"),
      avg_ballmove: avg("ballmove"),
      heatmap_data_url: heatmapDataUrl,
      zone_distribution: zoneDistribution,
      segments,
      tactic_breakdown: [],
      key_insights: [],
    };
    HV.recomputeAnalysisStats(summary);
    onProgress(100);
    return { summary, objectUrl };
  };

  HV.recomputeAnalysisStats = function (summary) {
    const counts = {};
    const total = Math.max(1, summary.segments.length);
    summary.segments.forEach((s) => {
      if (!counts[s.matched_tactic_id]) {
        counts[s.matched_tactic_id] = {
          tactic_id: s.matched_tactic_id,
          code: s.matched_tactic_code,
          name_zh: s.matched_tactic_name_zh,
          category: s.category,
          count: 0,
          avg_conf: 0,
        };
      }
      counts[s.matched_tactic_id].count += 1;
      counts[s.matched_tactic_id].avg_conf += s.confidence;
    });
    const breakdown = Object.values(counts)
      .map((v) => ({
        ...v,
        avg_conf: Math.round((v.avg_conf / v.count) * 1000) / 1000,
        share: Math.round((v.count / total) * 1000) / 1000,
      }))
      .sort((a, b) => b.count - a.count);
    summary.tactic_breakdown = breakdown;

    const top = breakdown[0];
    const topZone = Object.entries(summary.zone_distribution || {}).sort((a, b) => b[1] - a[1])[0];
    const fastCnt = summary.segments.filter((s) => s.possession_pace === "快攻转换").length;
    summary.key_insights = [
      top
        ? `共识别 ${summary.segments.length} 个回合，最常见战术为「${top.name_zh} (${top.code})」（${top.count} 次，占 ${Math.round(top.share * 100)}%）。`
        : `共识别 ${summary.segments.length} 个战术回合。`,
      topZone
        ? `球队主要运动热区集中在「${topZone[0]}」，空间拉开度 ${Math.round(summary.avg_spread * 100)}%，球转移指数 ${Math.round((summary.avg_ballmove || 0.5) * 100)}%。`
        : `空间拉开度 ${Math.round(summary.avg_spread * 100)}%。`,
      `整体节奏 ${Math.round(summary.avg_tempo * 100)}%（含 ${fastCnt} 次快攻转换），镜头视角判定为「${summary.court_view}」。`,
      `匹配引擎直接对接当前战术库（含 50+ 国际/NCAA 及自定义战术），您在下方手动纠正某回合后，系统会自动学习该样本特征。`,
    ];
  };
})();
