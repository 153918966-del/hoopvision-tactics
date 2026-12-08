/* HoopVision 主应用程序逻辑（纯本地桌面软件） */
(function () {
  const HV = window.HV;
  const SEG_COLORS = ["#f97316", "#38bdf8", "#22c55e", "#a855f7", "#eab308", "#ec4899", "#14b8a6"];

  const appState = {
    store: null,        // persisted { version, deletedBuiltinIds, tactics, analyses }
    normMap: new Map(), // id -> normalized 5v5 tactic
    selectedTacticId: null,
    filterLeague: "全部",
    filterCategory: "全部",
    searchQuery: "",

    selectedVideoFile: null,
    videoUrls: new Map(), // analysis_id -> objectUrl (in-session)
    currentAnalysisId: null,
    activeSegmentId: null,

    editingId: null,
    draftRaw: null,     // expanded raw tactic being edited
    lastGifBytes: null,
    lastGifName: "tactic.gif",
  };

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  // Court players
  const playbookPlayer = new HV.CourtPlayer(document.getElementById("playbookCanvas"), {
    onStepChange: (idx) => updatePlaybookStepUI(idx),
  });

  const syncedPlayer = new HV.CourtPlayer(document.getElementById("syncedCourtCanvas"), { pad: 14 });

  const editorPlayer = new HV.CourtPlayer(document.getElementById("editorCanvas"), {
    editable: true,
    onStepChange: (idx) => updateEditorStepUI(idx),
    onSelect: (sel) => updateEditorSelectedUI(sel),
    onDrag: (sel, pos) => handleEditorDrag(sel, pos),
  });

  function rebuildNormMap() {
    appState.normMap.clear();
    appState.store.tactics.forEach((raw) => {
      try {
        appState.normMap.set(raw.id, HV.normalizeTactic(raw));
      } catch (err) {
        console.error("Failed to normalize tactic:", raw.id, err);
      }
    });
    document.getElementById("matchLibCount").textContent = String(appState.normMap.size);
    updateStorageBadge();
  }

  function persist() {
    HV.storage.save(appState.store);
    updateStorageBadge();
  }

  function updateStorageBadge() {
    const kb = HV.storage.estimateSizeKB(appState.store);
    const mode = HV.storage.isNative() ? "本地桌面软件" : "本地模式";
    document.getElementById("storageText").textContent = `${mode} · ${appState.store.tactics.length} 套战术 · 本地 ${kb}KB · 0云端`;
  }

  function switchView(name) {
    document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
    document.querySelectorAll(".view-section").forEach((s) => s.classList.toggle("active", s.id === `view-${name}`));
    if (name !== "playbook") playbookPlayer.pause();
    if (name !== "analyzer") syncedPlayer.pause();
    if (name !== "editor") editorPlayer.pause();
  }

  // ==================== VIEW 1: PLAYBOOK ====================

  function getFilteredTactics() {
    const q = appState.searchQuery.trim().toLowerCase();
    return appState.store.tactics.filter((t) => {
      if (appState.filterLeague !== "全部" && !(t.league || []).includes(appState.filterLeague)) return false;
      if (appState.filterCategory !== "全部" && t.category !== appState.filterCategory) return false;
      if (!q) return true;
      return (
        (t.name_zh || "").toLowerCase().includes(q) ||
        (t.name_en || "").toLowerCase().includes(q) ||
        (t.code || "").toLowerCase().includes(q) ||
        (t.tags || []).some((x) => x.toLowerCase().includes(q)) ||
        (t.league || []).some((x) => x.toLowerCase().includes(q))
      );
    });
  }

  function renderTacticList() {
    const list = getFilteredTactics();
    document.getElementById("tacticCount").textContent = String(list.length);
    const el = document.getElementById("tacticList");
    el.innerHTML = "";
    if (!list.length) {
      el.innerHTML = `<div style="font-size:12px; color:var(--text-dim); padding:10px;">无匹配战术</div>`;
      return;
    }
    list.forEach((t) => {
      const norm = appState.normMap.get(t.id);
      const item = document.createElement("div");
      item.className = `tactic-item ${t.id === appState.selectedTacticId ? "active" : ""}`;
      const leagues = (t.league || []).map((lg) => `<span class="badge ${lg === "NCAA" ? "badge-purple" : "badge-blue"}">${lg}</span>`).join("");
      item.innerHTML = `
        <div class="tactic-item-top">
          <span class="tactic-item-title">${t.name_zh}</span>
          ${t.is_builtin ? "" : '<span class="badge badge-orange">自定义</span>'}
        </div>
        <div class="tactic-item-sub">
          <span>${t.code}</span><span>·</span><span>${t.category}</span><span>·</span><span>${norm ? norm.nsteps.length : 0}步 5v5</span>
          ${leagues}
        </div>
      `;
      item.addEventListener("click", () => selectTactic(t.id, true));
      el.appendChild(item);
    });
  }

  function selectTactic(id, autoPlay = true) {
    const norm = appState.normMap.get(id);
    if (!norm) return;
    appState.selectedTacticId = id;
    renderTacticList();

    document.getElementById("stageCode").textContent = norm.code;
    document.getElementById("stageTitle").textContent = norm.name_zh;
    document.getElementById("stageDefBadge").textContent = `5v5 · ${HV.DEFENSE_SCHEMES[norm.def] || "人盯人"}`;
    document.getElementById("stageSubtitle").textContent =
      `${norm.name_en} · ${(norm.league || []).join("/")} · ${norm.category} · ${norm.court === "full" ? "全场" : "半场"} · 难度：${norm.difficulty || "中级"}`;

    const tags = (norm.league || []).concat(norm.tags || []);
    document.getElementById("detailTags").innerHTML = tags.map((x) => `<span class="badge">${x}</span>`).join("");
    document.getElementById("detailSummary").textContent = norm.summary || "";
    document.getElementById("detailPoints").innerHTML = (norm.points || []).map((x) => `<li>${x}</li>`).join("") || "<li>暂无</li>";
    document.getElementById("detailCounters").innerHTML = (norm.counters || []).map((x) => `<li>${x}</li>`).join("") || "<li>暂无</li>";

    const sig = norm.signature || {};
    document.getElementById("detailSignatureBars").innerHTML = HV.FEATURE_KEYS.map((k) => {
      const pct = Math.round((sig[k] || 0) * 100);
      return `<div class="metric-bar-row">
        <div class="metric-bar-head"><span>${HV.FEATURE_LABELS[k]}</span><span>${pct}%</span></div>
        <div class="metric-track"><div class="metric-fill" style="width:${pct}%"></div></div>
      </div>`;
    }).join("");

    const exCount = (norm.exemplars || []).length;
    document.getElementById("detailExemplarInfo").textContent =
      exCount > 0 ? `已积累 ${exCount} 条视频人工复核学习样本（优先参与自动识别）` : "视频自动识别将实时比对以上 7 维 5v5 跑位特征。";

    const chips = document.getElementById("stageStepChips");
    chips.innerHTML = "";
    norm.nsteps.forEach((st, idx) => {
      const btn = document.createElement("button");
      btn.className = `step-chip ${idx === 0 ? "active" : ""}`;
      btn.textContent = st.title;
      btn.addEventListener("click", () => {
        playbookPlayer.pause();
        playbookPlayer.setStep(idx);
        syncPlayBtn();
      });
      chips.appendChild(btn);
    });

    playbookPlayer.setTactic(norm, autoPlay);
    syncPlayBtn();
    updatePlaybookStepUI(0);
  }

  function updatePlaybookStepUI(idx) {
    const norm = appState.normMap.get(appState.selectedTacticId);
    if (!norm) return;
    const st = norm.nsteps[idx] || norm.nsteps[0];
    document.querySelectorAll("#stageStepChips .step-chip").forEach((c, i) => c.classList.toggle("active", i === idx));
    const actText =
      st.ballAction === "pass" && st.passTo
        ? `【传球：${st.holder}号 → ${st.passTo}号】`
        : st.ballAction === "shoot"
        ? `【终结：${st.shooter}号出手】`
        : st.ballAction === "dribble"
        ? `【持球推进：${st.holder}号】`
        : "";
    document.getElementById("stageStepCaption").textContent = `${st.title} ${actText} ${st.desc || ""}`;
  }

  function syncPlayBtn() {
    document.getElementById("btnPlayToggle").textContent = playbookPlayer.playing ? "⏸ 暂停 5v5 动图" : "▶ 播放 5v5 动图";
  }

  // ==================== VIEW 2: VIDEO AUTO ANALYZER ====================

  function renderAnalysisHistory() {
    const list = appState.store.analyses || [];
    document.getElementById("historyCount").textContent = `${list.length} 条`;
    const el = document.getElementById("analysisHistoryList");
    if (!list.length) {
      el.innerHTML = `<div style="font-size:12px; color:var(--text-dim);">暂无分析记录，请导入本地视频开始自动分析。</div>`;
      return;
    }
    el.innerHTML = "";
    list.forEach((a) => {
      const card = document.createElement("div");
      card.className = `tactic-item ${appState.currentAnalysisId === a.analysis_id ? "active" : ""}`;
      card.innerHTML = `
        <div class="tactic-item-top">
          <span class="tactic-item-title">${a.team_name} vs ${a.opponent_name} · ${a.video_filename}</span>
          <button class="btn btn-danger btn-sm" data-del="${a.analysis_id}" style="padding:2px 6px; font-size:10.5px;">删除</button>
        </div>
        <div class="tactic-item-sub">${a.duration_sec}s · ${a.segments.length} 回合 · ${a.created_at}</div>
      `;
      card.addEventListener("click", (e) => {
        if (e.target.dataset.del) return;
        renderAnalysisResult(a);
      });
      card.querySelector("[data-del]").addEventListener("click", (e) => {
        e.stopPropagation();
        if (!confirm(`确定删除「${a.video_filename}」的分析记录吗？`)) return;
        appState.store.analyses = appState.store.analyses.filter((x) => x.analysis_id !== a.analysis_id);
        if (appState.currentAnalysisId === a.analysis_id) {
          appState.currentAnalysisId = null;
          document.getElementById("analysisResultArea").style.display = "none";
        }
        persist();
        renderAnalysisHistory();
        showToast("已删除分析记录");
      });
      el.appendChild(card);
    });
  }

  function renderAnalysisResult(analysis) {
    appState.currentAnalysisId = analysis.analysis_id;
    renderAnalysisHistory();
    document.getElementById("analysisResultArea").style.display = "block";

    document.getElementById("kpiSegments").textContent = String(analysis.segments.length);
    document.getElementById("kpiTempo").textContent = `${Math.round((analysis.avg_tempo || 0) * 100)}%`;
    document.getElementById("kpiSpread").textContent = `${Math.round((analysis.avg_spread || 0) * 100)}%`;
    document.getElementById("kpiBallMove").textContent = `${Math.round((analysis.avg_ballmove || 0.5) * 100)}%`;
    document.getElementById("resVideoTitle").textContent =
      `${analysis.team_name} vs ${analysis.opponent_name} — ${analysis.video_filename} (${analysis.width}×${analysis.height}, ${analysis.duration_sec}s)`;

    const videoEl = document.getElementById("analysisVideoPlayer");
    const noVid = document.getElementById("noVideoNotice");
    const vUrl = appState.videoUrls.get(analysis.analysis_id);
    if (vUrl) {
      videoEl.style.display = "block";
      noVid.style.display = "none";
      if (videoEl.src !== vUrl) videoEl.src = vUrl;
    } else {
      videoEl.style.display = "none";
      videoEl.removeAttribute("src");
      noVid.style.display = "block";
    }

    // Timeline
    const tl = document.getElementById("analysisTimeline");
    tl.innerHTML = "";
    const totalDur = Math.max(analysis.duration_sec, 1);
    analysis.segments.forEach((seg, idx) => {
      const d = document.createElement("div");
      d.className = "timeline-seg";
      d.dataset.segId = seg.segment_id;
      d.style.width = `${Math.max(5, (seg.duration_sec / totalDur) * 100)}%`;
      d.style.background = SEG_COLORS[idx % SEG_COLORS.length];
      d.title = `${formatTime(seg.start_sec)}-${formatTime(seg.end_sec)} ${seg.matched_tactic_name_zh} (${Math.round(seg.confidence * 100)}%)`;
      d.textContent = seg.matched_tactic_code;
      d.addEventListener("click", () => focusSegment(seg, true));
      tl.appendChild(d);
    });

    document.getElementById("resInsights").innerHTML = (analysis.key_insights || []).map((x) => `<li>${x}</li>`).join("");

    // Table with live tactic library options
    const optsHtml = appState.store.tactics
      .map((t) => `<option value="${t.id}">[${t.category.slice(0, 2)}] ${t.code} - ${t.name_zh}</option>`)
      .join("");

    const tbody = document.getElementById("segmentsTableBody");
    tbody.innerHTML = "";
    analysis.segments.forEach((seg) => {
      const tr = document.createElement("tr");
      tr.dataset.segId = seg.segment_id;
      const candText = (seg.candidates || [])
        .slice(1, 3)
        .map((c) => `${c.code}(${Math.round(c.score * 100)}%)`)
        .join(" / ");
      tr.innerHTML = `
        <td style="white-space:nowrap; font-weight:700;">${formatTime(seg.start_sec)} - ${formatTime(seg.end_sec)}</td>
        <td><span class="badge ${seg.possession_pace === "快攻转换" ? "badge-orange" : "badge-blue"}">${seg.possession_pace}</span></td>
        <td>
          <select class="select seg-sel" style="min-width:210px; padding:4px 6px; font-size:11.5px;">${optsHtml}</select>
        </td>
        <td>
          <span class="badge badge-green">${Math.round(seg.confidence * 100)}%</span>
          ${seg.from_exemplar ? '<span class="badge badge-purple">已学习</span>' : ""}
          <div style="font-size:10px; color:var(--text-dim); margin-top:2px;">次选: ${candText || "-"}</div>
        </td>
        <td>${seg.dominant_zone}</td>
        <td><input class="input seg-note" style="padding:4px 6px; font-size:11.5px;" value="${(seg.analyst_note || "").replace(/"/g, "&quot;")}" placeholder="批注..." /></td>
        <td><button class="btn btn-sm seg-jump">对照</button></td>
      `;
      const sel = tr.querySelector(".seg-sel");
      sel.value = seg.matched_tactic_id;
      sel.addEventListener("change", () => {
        const chosen = appState.store.tactics.find((t) => t.id === sel.value);
        if (!chosen) return;
        seg.matched_tactic_id = chosen.id;
        seg.matched_tactic_code = chosen.code;
        seg.matched_tactic_name_zh = chosen.name_zh;
        seg.category = chosen.category;
        // Record this segment's visual features as a learned exemplar for the chosen tactic!
        chosen.exemplars = chosen.exemplars || [];
        chosen.exemplars.push(Object.assign({}, seg.features));
        if (chosen.exemplars.length > 20) chosen.exemplars.shift();
        rebuildNormMap();
        HV.recomputeAnalysisStats(analysis);
        persist();
        renderAnalysisResult(analysis);
        focusSegment(seg, false);
        showToast(`已改标为「${chosen.name_zh}」，并自动加入学习样本库`);
      });

      const noteEl = tr.querySelector(".seg-note");
      noteEl.addEventListener("change", () => {
        seg.analyst_note = noteEl.value;
        persist();
        showToast("已保存批注");
      });

      tr.querySelector(".seg-jump").addEventListener("click", () => focusSegment(seg, true));
      tbody.appendChild(tr);
    });

    document.getElementById("tacticBreakdownBars").innerHTML = (analysis.tactic_breakdown || [])
      .map(
        (b) => `<div class="metric-bar-row">
          <div class="metric-bar-head"><span>${b.name_zh} (${b.code})</span><span>${b.count}次 · ${Math.round(b.share * 100)}%</span></div>
          <div class="metric-track"><div class="metric-fill" style="width:${Math.round(b.share * 100)}%"></div></div>
        </div>`
      )
      .join("");

    document.getElementById("zoneDistributionBars").innerHTML = Object.entries(analysis.zone_distribution || {})
      .sort((a, b) => b[1] - a[1])
      .map(
        ([z, s]) => `<div class="metric-bar-row">
          <div class="metric-bar-head"><span>${z}</span><span>${Math.round(s * 100)}%</span></div>
          <div class="metric-track"><div class="metric-fill" style="width:${Math.round(s * 100)}%"></div></div>
        </div>`
      )
      .join("");

    document.getElementById("resHeatmapImg").src = analysis.heatmap_data_url || "";
    if (analysis.segments.length) focusSegment(analysis.segments[0], false);
  }

  function focusSegment(seg, seekVideo) {
    appState.activeSegmentId = seg.segment_id;
    document.querySelectorAll(".timeline-seg").forEach((el) => el.classList.toggle("active", el.dataset.segId === seg.segment_id));
    document.querySelectorAll("#segmentsTableBody tr").forEach((tr) => tr.classList.toggle("active-row", tr.dataset.segId === seg.segment_id));

    if (seekVideo) {
      const videoEl = document.getElementById("analysisVideoPlayer");
      if (videoEl && videoEl.src) {
        videoEl.currentTime = seg.start_sec;
        videoEl.play().catch(() => {});
      }
    }

    document.getElementById("syncedTacticBadge").textContent = `${seg.matched_tactic_code} (${Math.round(seg.confidence * 100)}%)`;
    const norm = appState.normMap.get(seg.matched_tactic_id);
    if (norm) syncedPlayer.setTactic(norm, true);
  }

  // ==================== VIEW 3: 5v5 EDITOR ====================

  function makeBlankRaw() {
    return HV.expandRaw({
      code: "Custom-5v5",
      name_zh: "",
      name_en: "",
      category: "进攻战术",
      league: ["NCAA", "NBA", "FIBA"],
      court: "half",
      difficulty: "中级",
      def: "man",
      cov: "drop",
      tags: ["自定义", "5v5"],
      summary: "",
      points: [],
      counters: [],
      steps: [
        { t: "1. 初始落位", d: "1号弧顶持球，5号准备上提掩护。", p: { 1: "top", 2: "rw", 3: "lw", 4: "lc", 5: "ft" }, b: 1, s: [], sh: null },
        { t: "2. 挡拆掩护", d: "5号上提为1号设立掩护。", p: { 5: [56, 60] }, b: 1, s: [5], sh: null },
        { t: "3. 突破顺下与分球", d: "1号突破吸引协防，分球底角或顺下。", p: { 1: [66, 42], 5: [50, 16], 2: "rc" }, b: 2, s: [], sh: 2 },
      ],
    });
  }

  function populateEditorDropdowns() {
    const defSel = document.getElementById("edDefScheme");
    defSel.innerHTML = Object.entries(HV.DEFENSE_SCHEMES)
      .map(([k, v]) => `<option value="${k}">${v}</option>`)
      .join("");
    const covSel = document.getElementById("edCoverage");
    covSel.innerHTML = Object.entries(HV.COVERAGES)
      .map(([k, v]) => `<option value="${k}">${v}</option>`)
      .join("");
  }

  function openEditor(rawTactic = null) {
    if (rawTactic) {
      appState.editingId = rawTactic.id;
      appState.draftRaw = HV.expandRaw(rawTactic);
      document.getElementById("editorHeading").textContent = `编辑 5v5 战术：${rawTactic.name_zh}`;
      document.getElementById("btnDeleteInEditor").style.display = "inline-flex";
    } else {
      appState.editingId = null;
      appState.draftRaw = makeBlankRaw();
      document.getElementById("editorHeading").textContent = "新增 5v5 自定义战术";
      document.getElementById("btnDeleteInEditor").style.display = "none";
    }

    const d = appState.draftRaw;
    document.getElementById("edCode").value = d.code || "";
    document.getElementById("edNameZh").value = d.name_zh || "";
    document.getElementById("edNameEn").value = d.name_en || "";
    document.getElementById("edCategory").value = d.category || "进攻战术";
    document.getElementById("edCourt").value = d.court || "half";
    document.getElementById("edDifficulty").value = d.difficulty || "中级";
    document.getElementById("edDefScheme").value = d.def || "man";
    document.getElementById("edCoverage").value = d.cov || "drop";
    document.getElementById("edTags").value = (d.tags || []).join(", ");
    document.getElementById("edSummary").value = d.summary || "";
    document.getElementById("edPoints").value = (d.points || []).join("\n");
    document.getElementById("edCounters").value = (d.counters || []).join("\n");
    document.querySelectorAll(".ed-league").forEach((cb) => {
      cb.checked = (d.league || []).includes(cb.value);
    });

    refreshEditorCanvas(false, 0);
    switchView("editor");
  }

  function refreshEditorCanvas(keepStep = true, forceStep = null) {
    if (!appState.draftRaw) return;
    const norm = HV.normalizeTactic(appState.draftRaw);
    if (forceStep !== null) {
      editorPlayer.setTactic(norm, false);
      editorPlayer.setStep(forceStep);
    } else {
      editorPlayer.updateNormalized(norm, keepStep);
    }
    renderEditorStepTabs();
    updateEditorStepUI(editorPlayer.stepIndex);
  }

  function renderEditorStepTabs() {
    const el = document.getElementById("editorStepTabs");
    el.innerHTML = "";
    appState.draftRaw.steps.forEach((st, idx) => {
      const btn = document.createElement("button");
      btn.className = `btn btn-sm ${idx === editorPlayer.stepIndex ? "btn-primary" : ""}`;
      btn.textContent = `步骤 ${idx + 1}`;
      btn.addEventListener("click", () => {
        editorPlayer.pause();
        document.getElementById("btnEditorPreview").textContent = "▶ 试播 5v5 动图";
        editorPlayer.setStep(idx);
        renderEditorStepTabs();
        updateEditorStepUI(idx);
      });
      el.appendChild(btn);
    });
  }

  function updateEditorStepUI(idx) {
    if (!appState.draftRaw) return;
    const st = appState.draftRaw.steps[idx];
    if (!st) return;
    document.getElementById("edStepTitle").value = st.t || "";
    document.getElementById("edStepDur").value = st.dur || 1500;
    document.getElementById("edStepDesc").value = st.d || "";
    document.getElementById("edHolder").value = String(st.b || "1");
    document.getElementById("edShooter").value = st.sh ? String(st.sh) : "";
    const screens = new Set((st.s || []).map(String));
    document.querySelectorAll("#edScreenChecks input").forEach((cb) => {
      cb.checked = screens.has(cb.value);
    });
    renderEditorStepTabs();
  }

  function updateEditorSelectedUI(sel) {
    const el = document.getElementById("edSelectedInfo");
    if (!sel || !appState.draftRaw) {
      el.textContent = "拖动球场上任意进攻(1-5)或防守(X1-X5)球员调整站位。";
      return;
    }
    const cur = editorPlayer.tactic.nsteps[editorPlayer.stepIndex];
    const p = sel.team === "off" ? cur.off[sel.id] : cur.def[sel.id];
    el.textContent = `已选中：${sel.team === "off" ? "进攻" : "防守"} ${sel.id} (X:${p[0]}, Y:${p[1]})`;
  }

  function handleEditorDrag(sel, pos) {
    const st = appState.draftRaw.steps[editorPlayer.stepIndex];
    if (!st) return;
    if (sel.team === "off") {
      st.p[sel.id] = pos;
    } else {
      st.dv = st.dv || {};
      st.dv[sel.id] = pos;
    }
    const norm = HV.normalizeTactic(appState.draftRaw);
    editorPlayer.updateNormalized(norm, true);
    updateEditorSelectedUI(sel);
  }

  function collectEditorDraft() {
    const d = appState.draftRaw;
    d.code = document.getElementById("edCode").value.trim();
    d.name_zh = document.getElementById("edNameZh").value.trim();
    d.name_en = document.getElementById("edNameEn").value.trim();
    d.category = document.getElementById("edCategory").value;
    d.court = document.getElementById("edCourt").value;
    d.difficulty = document.getElementById("edDifficulty").value;
    d.def = document.getElementById("edDefScheme").value;
    d.cov = document.getElementById("edCoverage").value;
    d.league = Array.from(document.querySelectorAll(".ed-league:checked")).map((cb) => cb.value);
    if (!d.league.length) d.league = ["FIBA"];
    d.tags = document.getElementById("edTags").value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    d.summary = document.getElementById("edSummary").value.trim();
    d.points = document.getElementById("edPoints").value.split("\n").map((s) => s.trim()).filter(Boolean);
    d.counters = document.getElementById("edCounters").value.split("\n").map((s) => s.trim()).filter(Boolean);
    return d;
  }

  // ==================== EVENTS ====================

  function bindEvents() {
    document.querySelectorAll(".nav-tab").forEach((b) => {
      b.addEventListener("click", () => {
        if (b.dataset.view === "editor" && !appState.draftRaw) openEditor(null);
        else switchView(b.dataset.view);
      });
    });

    // Playbook filters
    document.getElementById("tacticSearch").addEventListener("input", (e) => {
      appState.searchQuery = e.target.value;
      renderTacticList();
    });
    document.querySelectorAll("#leaguePills .pill").forEach((p) => {
      p.addEventListener("click", () => {
        document.querySelectorAll("#leaguePills .pill").forEach((x) => x.classList.remove("active"));
        p.classList.add("active");
        appState.filterLeague = p.dataset.league;
        renderTacticList();
      });
    });
    document.querySelectorAll("#categoryPills .pill").forEach((p) => {
      p.addEventListener("click", () => {
        document.querySelectorAll("#categoryPills .pill").forEach((x) => x.classList.remove("active"));
        p.classList.add("active");
        appState.filterCategory = p.dataset.cat;
        renderTacticList();
      });
    });

    // Playbook controls
    document.getElementById("btnPlayToggle").addEventListener("click", () => {
      playbookPlayer.togglePlay();
      syncPlayBtn();
    });
    document.getElementById("btnPrevStep").addEventListener("click", () => {
      playbookPlayer.pause();
      playbookPlayer.setStep(playbookPlayer.stepIndex - 1);
      syncPlayBtn();
    });
    document.getElementById("btnNextStep").addEventListener("click", () => {
      playbookPlayer.pause();
      playbookPlayer.setStep(playbookPlayer.stepIndex + 1);
      syncPlayBtn();
    });
    document.getElementById("playSpeed").addEventListener("change", (e) => playbookPlayer.setSpeed(e.target.value));
    document.getElementById("playLoop").addEventListener("change", (e) => playbookPlayer.setLoop(e.target.checked));
    document.getElementById("chkDefTrails").addEventListener("change", (e) => {
      playbookPlayer.showDefTrails = e.target.checked;
      playbookPlayer.draw();
    });

    // GIF modal
    document.getElementById("btnPreviewGif").addEventListener("click", () => {
      const norm = appState.normMap.get(appState.selectedTacticId);
      if (!norm) return;
      showToast("正在本地生成 5v5 GIF 动图...");
      setTimeout(() => {
        const bytes = HV.renderTacticGifBytes(norm);
        appState.lastGifBytes = bytes;
        appState.lastGifName = `${norm.code}-5v5.gif`;
        const b64 = HV.storage.bytesToBase64(bytes);
        document.getElementById("gifModalTitle").textContent = `${norm.name_zh} — 5v5 GIF 动图`;
        document.getElementById("gifModalImg").src = `data:image/gif;base64,${b64}`;
        document.getElementById("gifModal").classList.add("open");
      }, 30);
    });
    document.getElementById("btnSaveGifFile").addEventListener("click", () => {
      if (!appState.lastGifBytes) return;
      const b64 = HV.storage.bytesToBase64(appState.lastGifBytes);
      HV.storage.saveFile(appState.lastGifName, b64, true, "image/gif");
      showToast(`已导出 ${appState.lastGifName}`);
    });
    document.getElementById("btnCloseGifModal").addEventListener("click", () => document.getElementById("gifModal").classList.remove("open"));
    document.getElementById("gifModal").addEventListener("click", (e) => {
      if (e.target.id === "gifModal") e.target.classList.remove("open");
    });

    // Quick CRUD & backup
    document.getElementById("btnNewTacticQuick").addEventListener("click", () => openEditor(null));
    document.getElementById("btnEditCurrent").addEventListener("click", () => {
      const raw = appState.store.tactics.find((t) => t.id === appState.selectedTacticId);
      if (raw) openEditor(raw);
    });
    document.getElementById("btnDeleteCurrent").addEventListener("click", () => {
      const raw = appState.store.tactics.find((t) => t.id === appState.selectedTacticId);
      if (!raw) return;
      if (!confirm(`确定删除战术「${raw.name_zh}」吗？`)) return;
      deleteTacticById(raw.id);
    });
    document.getElementById("btnResetDefaults").addEventListener("click", () => {
      if (!confirm("恢复全部 54 套内置国际/NCAA 5v5 战术？（自定义战术将被保留）")) return;
      const customs = appState.store.tactics.filter((t) => !t.is_builtin);
      const builtins = HV.BUILTIN_TACTICS.map((t) => Object.assign({ is_builtin: true, exemplars: [] }, t));
      appState.store.deletedBuiltinIds = [];
      appState.store.tactics = customs.concat(builtins);
      rebuildNormMap();
      persist();
      renderTacticList();
      selectTactic(appState.store.tactics[0].id, true);
      showToast("已恢复全部 54 套内置战术");
    });
    document.getElementById("btnBackupExport").addEventListener("click", () => {
      const json = JSON.stringify(appState.store, null, 2);
      HV.storage.saveFile("HoopVision-Playbook-Backup.json", json, false, "application/json");
      showToast("已导出战术库本地备份");
    });

    // Video analyzer events
    const dz = document.getElementById("videoDropzone");
    const fi = document.getElementById("videoFileInput");
    dz.addEventListener("click", () => fi.click());
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("dragover");
      if (e.dataTransfer.files && e.dataTransfer.files[0]) setVideoFile(e.dataTransfer.files[0]);
    });
    fi.addEventListener("change", () => {
      if (fi.files && fi.files[0]) setVideoFile(fi.files[0]);
    });

    function setVideoFile(file) {
      appState.selectedVideoFile = file;
      const mb = (file.size / (1024 * 1024)).toFixed(2);
      document.getElementById("selectedFileText").textContent = `已导入本地视频：${file.name} (${mb} MB)`;
      document.getElementById("btnRunAnalysis").disabled = false;
    }

    document.getElementById("btnRunAnalysis").addEventListener("click", async () => {
      if (!appState.selectedVideoFile) return;
      const btn = document.getElementById("btnRunAnalysis");
      const wrap = document.getElementById("analysisProgressWrap");
      const fill = document.getElementById("analysisProgressFill");
      const txt = document.getElementById("analysisProgressText");
      btn.disabled = true;
      wrap.style.display = "block";
      fill.style.width = "5%";
      try {
        const normList = Array.from(appState.normMap.values());
        const { summary, objectUrl } = await HV.analyzeLocalVideo(appState.selectedVideoFile, normList, {
          teamName: document.getElementById("inputTeamName").value.trim() || "主队",
          oppName: document.getElementById("inputOppName").value.trim() || "客队",
          mode: document.getElementById("analysisScope").value,
          onProgress: (pct) => {
            fill.style.width = `${pct}%`;
            txt.textContent = `正在本地逐帧解码并匹配 ${normList.length} 套战术库... ${pct}%`;
          },
        });
        appState.videoUrls.set(summary.analysis_id, objectUrl);
        appState.store.analyses.unshift(summary);
        if (appState.store.analyses.length > 30) appState.store.analyses.pop();
        persist();
        renderAnalysisResult(summary);
        showToast(`本地分析完成！共识别 ${summary.segments.length} 个回合`);
      } catch (err) {
        alert(`视频分析失败：${err.message}`);
      } finally {
        btn.disabled = false;
        wrap.style.display = "none";
        txt.innerHTML = `将实时比对当前战术库中全部 <strong id="matchLibCount">${appState.normMap.size}</strong> 套战术`;
      }
    });

    document.getElementById("btnJumpToPlaybook").addEventListener("click", () => {
      const a = appState.store.analyses.find((x) => x.analysis_id === appState.currentAnalysisId);
      if (!a) return;
      const seg = a.segments.find((s) => s.segment_id === appState.activeSegmentId);
      if (seg && appState.normMap.has(seg.matched_tactic_id)) {
        switchView("playbook");
        selectTactic(seg.matched_tactic_id, true);
      }
    });

    document.getElementById("btnExportReport").addEventListener("click", () => {
      const a = appState.store.analyses.find((x) => x.analysis_id === appState.currentAnalysisId);
      if (!a) return;
      const md = [
        `# 篮球视频战术分析报告 — ${a.team_name} vs ${a.opponent_name}`,
        ``,
        `- **视频文件**: ${a.video_filename} (${a.width}×${a.height}, ${a.duration_sec}s)`,
        `- **分析时间**: ${a.created_at}`,
        `- **镜头视角**: ${a.court_view}`,
        ``,
        `## 球探核心洞察`,
        ...a.key_insights.map((k) => `- ${k}`),
        ``,
        `## 逐回合技战术匹配明细`,
        `| 时间段 | 节奏 | 匹配战术 | 匹配度 | 主导热区 | 批注 |`,
        `|---|---|---|---|---|---|`,
        ...a.segments.map((s) => `| ${formatTime(s.start_sec)}-${formatTime(s.end_sec)} | ${s.possession_pace} | ${s.matched_tactic_name_zh} (${s.matched_tactic_code}) | ${Math.round(s.confidence * 100)}% | ${s.dominant_zone} | ${s.analyst_note || "-"} |`),
      ].join("\n");
      HV.storage.saveFile(`战术战报_${a.team_name}_vs_${a.opponent_name}.md`, md, false, "text/markdown");
      showToast("已导出本地战报 (.md)");
    });

    // Editor events
    document.getElementById("btnEditorReset").addEventListener("click", () => openEditor(null));
    ["edCourt", "edDefScheme", "edCoverage"].forEach((id) => {
      document.getElementById(id).addEventListener("change", () => {
        if (!appState.draftRaw) return;
        appState.draftRaw.court = document.getElementById("edCourt").value;
        appState.draftRaw.def = document.getElementById("edDefScheme").value;
        appState.draftRaw.cov = document.getElementById("edCoverage").value;
        refreshEditorCanvas(true);
      });
    });

    document.getElementById("edStepTitle").addEventListener("input", (e) => {
      if (appState.draftRaw) appState.draftRaw.steps[editorPlayer.stepIndex].t = e.target.value;
    });
    document.getElementById("edStepDur").addEventListener("input", (e) => {
      if (appState.draftRaw) appState.draftRaw.steps[editorPlayer.stepIndex].dur = Math.max(400, Number(e.target.value) || 1500);
    });
    document.getElementById("edStepDesc").addEventListener("input", (e) => {
      if (appState.draftRaw) appState.draftRaw.steps[editorPlayer.stepIndex].d = e.target.value;
    });
    document.getElementById("edHolder").addEventListener("change", (e) => {
      if (!appState.draftRaw) return;
      appState.draftRaw.steps[editorPlayer.stepIndex].b = e.target.value;
      refreshEditorCanvas(true);
    });
    document.getElementById("edShooter").addEventListener("change", (e) => {
      if (!appState.draftRaw) return;
      appState.draftRaw.steps[editorPlayer.stepIndex].sh = e.target.value || null;
      refreshEditorCanvas(true);
    });
    document.querySelectorAll("#edScreenChecks input").forEach((cb) => {
      cb.addEventListener("change", () => {
        if (!appState.draftRaw) return;
        appState.draftRaw.steps[editorPlayer.stepIndex].s = Array.from(document.querySelectorAll("#edScreenChecks input:checked")).map((x) => x.value);
        refreshEditorCanvas(true);
      });
    });
    document.getElementById("btnResetStepDef").addEventListener("click", () => {
      if (!appState.draftRaw) return;
      appState.draftRaw.steps[editorPlayer.stepIndex].dv = {};
      refreshEditorCanvas(true);
      showToast("已恢复本步 5 名防守球员自动轮转");
    });

    document.getElementById("btnAddStep").addEventListener("click", () => {
      if (!appState.draftRaw) return;
      editorPlayer.pause();
      const cur = appState.draftRaw.steps[editorPlayer.stepIndex];
      const clone = JSON.parse(JSON.stringify(cur));
      clone.dv = {};
      clone.sh = null;
      const nIdx = appState.draftRaw.steps.length;
      clone.t = `${nIdx + 1}. 传导与轮转`;
      appState.draftRaw.steps.push(clone);
      refreshEditorCanvas(false, nIdx);
      showToast(`已新增步骤 ${nIdx + 1}`);
    });

    document.getElementById("btnDelStep").addEventListener("click", () => {
      if (!appState.draftRaw || appState.draftRaw.steps.length <= 1) {
        showToast("至少保留 1 个步骤");
        return;
      }
      editorPlayer.pause();
      appState.draftRaw.steps.splice(editorPlayer.stepIndex, 1);
      refreshEditorCanvas(false, Math.max(0, editorPlayer.stepIndex - 1));
    });

    document.getElementById("btnEditorPreview").addEventListener("click", () => {
      const playing = editorPlayer.togglePlay();
      document.getElementById("btnEditorPreview").textContent = playing ? "⏸ 停止试播" : "▶ 试播 5v5 动图";
    });

    document.getElementById("btnSaveTactic").addEventListener("click", () => {
      editorPlayer.pause();
      const draft = collectEditorDraft();
      if (!draft.code || !draft.name_zh || !draft.name_en) {
        alert("请完整填写战术代号、中文名称和英文标准名。");
        return;
      }
      if (appState.editingId) {
        const idx = appState.store.tactics.findIndex((t) => t.id === appState.editingId);
        if (idx >= 0) {
          draft.id = appState.editingId;
          draft.is_builtin = appState.store.tactics[idx].is_builtin;
          draft.exemplars = appState.store.tactics[idx].exemplars || [];
          appState.store.tactics[idx] = draft;
        }
        showToast(`已更新战术：${draft.name_zh}`);
      } else {
        draft.id = "custom-" + Date.now().toString(36);
        draft.is_builtin = false;
        draft.exemplars = [];
        appState.store.tactics.unshift(draft);
        showToast(`已新增 5v5 战术：${draft.name_zh}`);
      }
      rebuildNormMap();
      persist();
      switchView("playbook");
      selectTactic(draft.id, true);
    });

    document.getElementById("btnDeleteInEditor").addEventListener("click", () => {
      if (!appState.editingId) return;
      if (!confirm("确定永久删除此战术吗？")) return;
      deleteTacticById(appState.editingId);
      appState.editingId = null;
      appState.draftRaw = null;
      switchView("playbook");
    });
  }

  function deleteTacticById(id) {
    const target = appState.store.tactics.find((t) => t.id === id);
    if (!target) return;
    if (target.is_builtin) {
      appState.store.deletedBuiltinIds = appState.store.deletedBuiltinIds || [];
      if (!appState.store.deletedBuiltinIds.includes(id)) appState.store.deletedBuiltinIds.push(id);
    }
    appState.store.tactics = appState.store.tactics.filter((t) => t.id !== id);
    rebuildNormMap();
    persist();
    renderTacticList();
    if (appState.store.tactics.length) selectTactic(appState.store.tactics[0].id, false);
    showToast(`已删除战术：${target.name_zh}`);
  }

  function init() {
    populateEditorDropdowns();
    appState.store = HV.storage.load();
    rebuildNormMap();
    bindEvents();
    renderTacticList();
    renderAnalysisHistory();
    if (appState.store.tactics.length) selectTactic(appState.store.tactics[0].id, true);
    if (appState.store.analyses.length) renderAnalysisResult(appState.store.analyses[0]);
  }

  init();
})();
