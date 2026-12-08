import { api } from "./api.js";
import { CourtRenderer } from "./courtRenderer.js";

const SEG_COLORS = ["#f97316", "#38bdf8", "#22c55e", "#a855f7", "#eab308", "#ec4899", "#14b8a6"];

const state = {
  tactics: [],
  selectedTacticId: null,
  filterCategory: "全部",
  searchQuery: "",
  analyses: [],
  currentAnalysis: null,
  activeSegmentId: null,
  selectedFile: null,
  editingTacticId: null,
  draftTactic: null,
};

// Renderers
const playbookRenderer = new CourtRenderer(document.getElementById("playbookCanvas"), {
  onStepChange: (idx) => updatePlaybookStepUI(idx),
});

const syncedRenderer = new CourtRenderer(document.getElementById("syncedCourtCanvas"));

const editorRenderer = new CourtRenderer(document.getElementById("editorCanvas"), {
  editable: true,
  onStepChange: (idx) => updateEditorStepUI(idx),
  onSelectEntity: (ent) => updateSelectedEntityUI(ent),
  onPositionChange: () => updateSelectedEntityUI(editorRenderer.selectedEntity),
});

// Toast helper
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function switchView(viewName) {
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === viewName);
  });
  document.querySelectorAll(".view-section").forEach((sec) => {
    sec.classList.toggle("active", sec.id === `view-${viewName}`);
  });
  if (viewName !== "playbook") playbookRenderer.pause();
  if (viewName !== "analyzer") syncedRenderer.pause();
  if (viewName !== "editor") editorRenderer.pause();
}

async function refreshStorageBadge() {
  try {
    const st = await api.getStorage();
    document.getElementById("storageText").textContent = `100% 本地运行 · 本地占用 ${st.total_mb}MB · 0MB 云端`;
  } catch (_) {}
}

// ==================== VIEW 1: PLAYBOOK ====================

async function loadTactics() {
  state.tactics = await api.listTactics(state.filterCategory, state.searchQuery);
  document.getElementById("tacticCount").textContent = String(state.tactics.length);
  renderTacticList();
  if (!state.selectedTacticId || !state.tactics.some((t) => t.id === state.selectedTacticId)) {
    if (state.tactics.length > 0) selectTactic(state.tactics[0].id);
  } else {
    selectTactic(state.selectedTacticId, false);
  }
}

function renderTacticList() {
  const listEl = document.getElementById("tacticList");
  listEl.innerHTML = "";
  if (!state.tactics.length) {
    listEl.innerHTML = `<div style="font-size:12px; color:var(--text-dim); padding:10px;">未找到匹配的战术。</div>`;
    return;
  }
  for (const t of state.tactics) {
    const item = document.createElement("div");
    item.className = `tactic-item ${t.id === state.selectedTacticId ? "active" : ""}`;
    item.innerHTML = `
      <div class="tactic-item-top">
        <span class="tactic-item-title">${t.name_zh}</span>
        <span class="badge ${t.is_builtin ? "badge-blue" : "badge-orange"}">${t.is_builtin ? "国际" : "自定义"}</span>
      </div>
      <div class="tactic-item-sub">${t.code} · ${t.category} · ${t.steps.length} 步动图</div>
    `;
    item.addEventListener("click", () => selectTactic(t.id));
    listEl.appendChild(item);
  }
}

function selectTactic(id, autoPlay = true) {
  const tactic = state.tactics.find((t) => t.id === id);
  if (!tactic) return;
  state.selectedTacticId = id;
  renderTacticList();

  document.getElementById("stageCode").textContent = tactic.code;
  document.getElementById("stageTitle").textContent = tactic.name_zh;
  document.getElementById("stageSubtitle").textContent = `${tactic.name_en} · ${tactic.category} · ${tactic.court_type === "full" ? "全场" : "半场"} · 难度：${tactic.difficulty}`;

  // Tags
  const tagsEl = document.getElementById("detailTags");
  tagsEl.innerHTML = (tactic.tags || []).map((tag) => `<span class="badge">${tag}</span>`).join("");
  document.getElementById("detailSummary").textContent = tactic.summary || "暂无简介";

  // Points & Counters
  document.getElementById("detailPoints").innerHTML = (tactic.coaching_points || []).length
    ? tactic.coaching_points.map((p) => `<li>${p}</li>`).join("")
    : "<li>暂无执行要点</li>";
  document.getElementById("detailCounters").innerHTML = (tactic.counters || []).length
    ? tactic.counters.map((c) => `<li>${c}</li>`).join("")
    : "<li>暂无变化说明</li>";

  // CV Signature bars
  const sig = tactic.cv_signature || {};
  const sigItems = [
    ["节奏速度 Tempo", sig.tempo ?? 0.5],
    ["禁区密度 Paint", sig.paint_density ?? 0.5],
    ["外线空间 Spread", sig.perimeter_spread ?? 0.5],
    ["掩护聚合 Screen", sig.screen_convergence ?? 0.5],
    ["高位肘区 Post", sig.high_post_activity ?? 0.5],
    ["弱侧联动 Weakside", sig.weakside_action ?? 0.5],
  ];
  document.getElementById("detailSignatureBars").innerHTML = sigItems
    .map(
      ([label, val]) => `
      <div class="metric-bar-row">
        <div class="metric-bar-head"><span>${label}</span><span>${Math.round(val * 100)}%</span></div>
        <div class="metric-track"><div class="metric-fill" style="width:${Math.round(val * 100)}%"></div></div>
      </div>`
    )
    .join("");

  // Step chips
  const chipsEl = document.getElementById("stageStepChips");
  chipsEl.innerHTML = "";
  tactic.steps.forEach((st, idx) => {
    const btn = document.createElement("button");
    btn.className = `step-chip ${idx === 0 ? "active" : ""}`;
    btn.textContent = st.title || `步骤 ${idx + 1}`;
    btn.addEventListener("click", () => {
      playbookRenderer.pause();
      playbookRenderer.setStep(idx);
      syncPlayButtonLabel();
    });
    chipsEl.appendChild(btn);
  });

  playbookRenderer.setTactic(tactic, autoPlay);
  syncPlayButtonLabel();
  updatePlaybookStepUI(0);
}

function updatePlaybookStepUI(idx) {
  const tactic = state.tactics.find((t) => t.id === state.selectedTacticId);
  if (!tactic) return;
  const step = tactic.steps[idx] || tactic.steps[0];
  document.querySelectorAll("#stageStepChips .step-chip").forEach((el, i) => {
    el.classList.toggle("active", i === idx);
  });
  document.getElementById("stageStepCaption").textContent = step
    ? `${step.title}：${step.description || "观察球员无球跑位与持球路线。"}`
    : "";
}

function syncPlayButtonLabel() {
  document.getElementById("btnPlayToggle").textContent = playbookRenderer.isPlaying ? "⏸ 暂停动图" : "▶ 播放动图";
}

// ==================== VIEW 2: VIDEO ANALYZER ====================

async function loadAnalyses() {
  state.analyses = await api.listAnalyses();
  document.getElementById("historyCount").textContent = `${state.analyses.length} 条`;
  renderAnalysisHistory();
  if (!state.currentAnalysis && state.analyses.length > 0) {
    renderAnalysisResult(state.analyses[0]);
  }
}

function renderAnalysisHistory() {
  const el = document.getElementById("analysisHistoryList");
  if (!state.analyses.length) {
    el.innerHTML = `<div style="font-size:12px; color:var(--text-dim);">暂无本地分析记录，请上传视频开始分析。</div>`;
    return;
  }
  el.innerHTML = "";
  for (const a of state.analyses) {
    const card = document.createElement("div");
    card.className = `tactic-item ${state.currentAnalysis && state.currentAnalysis.analysis_id === a.analysis_id ? "active" : ""}`;
    card.innerHTML = `
      <div class="tactic-item-top">
        <span class="tactic-item-title">${a.team_name} vs ${a.opponent_name} · ${a.video_filename}</span>
        <button class="btn btn-danger btn-sm" data-del="${a.analysis_id}" style="padding:2px 7px; font-size:11px;">删除</button>
      </div>
      <div class="tactic-item-sub">${a.duration_sec}s · ${a.segments.length} 个战术回合 · ${a.created_at.slice(0, 16).replace("T", " ")}</div>
    `;
    card.addEventListener("click", (e) => {
      if (e.target.dataset.del) return;
      renderAnalysisResult(a);
    });
    card.querySelector("[data-del]").addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!confirm(`确定删除「${a.video_filename}」的本地分析记录及关联视频文件吗？`)) return;
      await api.deleteAnalysis(a.analysis_id);
      if (state.currentAnalysis && state.currentAnalysis.analysis_id === a.analysis_id) {
        state.currentAnalysis = null;
        document.getElementById("analysisResultArea").style.display = "none";
      }
      await loadAnalyses();
      await refreshStorageBadge();
      showToast("已删除本地分析记录");
    });
    el.appendChild(card);
  }
}

function renderAnalysisResult(analysis) {
  state.currentAnalysis = analysis;
  renderAnalysisHistory();
  document.getElementById("analysisResultArea").style.display = "block";

  document.getElementById("kpiSegments").textContent = String(analysis.segments.length);
  document.getElementById("kpiTempo").textContent = `${Math.round(analysis.avg_tempo * 100)}%`;
  document.getElementById("kpiSpread").textContent = `${Math.round(analysis.avg_perimeter_spread * 100)}%`;
  document.getElementById("kpiPaint").textContent = `${Math.round(analysis.avg_paint_density * 100)}%`;
  document.getElementById("resVideoTitle").textContent = `${analysis.team_name} vs ${analysis.opponent_name} — ${analysis.video_filename} (${analysis.width}×${analysis.height}, ${analysis.duration_sec}s)`;

  const videoEl = document.getElementById("analysisVideoPlayer");
  if (analysis.video_url) {
    videoEl.style.display = "block";
    if (!videoEl.src.endsWith(analysis.video_url)) {
      videoEl.src = analysis.video_url;
    }
  } else {
    videoEl.removeAttribute("src");
    videoEl.style.display = "none";
  }

  // Timeline
  const tl = document.getElementById("analysisTimeline");
  tl.innerHTML = "";
  const totalDur = Math.max(analysis.duration_sec, 1);
  analysis.segments.forEach((seg, idx) => {
    const div = document.createElement("div");
    div.className = "timeline-seg";
    div.dataset.segId = seg.segment_id;
    div.style.width = `${Math.max(5, (seg.duration_sec / totalDur) * 100)}%`;
    div.style.background = SEG_COLORS[idx % SEG_COLORS.length];
    div.title = `${formatTime(seg.start_sec)}-${formatTime(seg.end_sec)} ${seg.matched_tactic_name_zh} (${Math.round(seg.confidence * 100)}%)`;
    div.textContent = seg.matched_tactic_code;
    div.addEventListener("click", () => focusSegment(seg));
    tl.appendChild(div);
  });

  // Insights
  document.getElementById("resInsights").innerHTML = (analysis.key_insights || [])
    .map((line) => `<li>${line}</li>`)
    .join("");

  // Segments Table
  const tbody = document.getElementById("segmentsTableBody");
  tbody.innerHTML = "";
  const tacticOptionsHtml = state.tactics
    .map((t) => `<option value="${t.id}">${t.code} - ${t.name_zh}</option>`)
    .join("");

  for (const seg of analysis.segments) {
    const tr = document.createElement("tr");
    tr.dataset.segId = seg.segment_id;
    tr.innerHTML = `
      <td style="white-space:nowrap; font-weight:700;">${formatTime(seg.start_sec)} - ${formatTime(seg.end_sec)}</td>
      <td><span class="badge ${seg.possession_pace === "快攻转换" ? "badge-orange" : "badge-blue"}">${seg.possession_pace}</span></td>
      <td>
        <select class="select seg-tactic-select" style="min-width:190px; padding:4px 6px; font-size:12px;">
          ${tacticOptionsHtml}
        </select>
      </td>
      <td><span class="badge badge-green">${Math.round(seg.confidence * 100)}%</span></td>
      <td>${seg.dominant_zone}</td>
      <td><input class="input seg-note-input" style="padding:4px 7px; font-size:12px;" value="${(seg.analyst_note || "").replace(/"/g, "&quot;")}" placeholder="输入球探批注..." /></td>
      <td><button class="btn btn-sm seg-jump-btn">定位回放</button></td>
    `;
    const sel = tr.querySelector(".seg-tactic-select");
    sel.value = seg.matched_tactic_id;
    sel.addEventListener("change", async () => {
      const updated = await api.updateSegment(analysis.analysis_id, seg.segment_id, { matched_tactic_id: sel.value });
      renderAnalysisResult(updated);
      showToast("已人工复核并更新该回合战术");
    });

    const noteInput = tr.querySelector(".seg-note-input");
    noteInput.addEventListener("change", async () => {
      const updated = await api.updateSegment(analysis.analysis_id, seg.segment_id, { analyst_note: noteInput.value });
      state.currentAnalysis = updated;
      showToast("已保存分析师批注到本地");
    });

    tr.querySelector(".seg-jump-btn").addEventListener("click", () => focusSegment(seg));
    tbody.appendChild(tr);
  }

  // Breakdown bars
  document.getElementById("tacticBreakdownBars").innerHTML = (analysis.tactic_breakdown || [])
    .map(
      (b) => `
      <div class="metric-bar-row">
        <div class="metric-bar-head"><span>${b.name_zh} (${b.code})</span><span>${b.count} 次 · ${Math.round(b.share * 100)}%</span></div>
        <div class="metric-track"><div class="metric-fill" style="width:${Math.round(b.share * 100)}%"></div></div>
      </div>`
    )
    .join("");

  // Zone distribution bars
  document.getElementById("zoneDistributionBars").innerHTML = Object.entries(analysis.zone_distribution || {})
    .sort((a, b) => b[1] - a[1])
    .map(
      ([zone, share]) => `
      <div class="metric-bar-row">
        <div class="metric-bar-head"><span>${zone}</span><span>${Math.round(share * 100)}%</span></div>
        <div class="metric-track"><div class="metric-fill" style="width:${Math.round(share * 100)}%"></div></div>
      </div>`
    )
    .join("");

  document.getElementById("resHeatmapImg").src = `${analysis.heatmap_url}?t=${Date.now()}`;

  if (analysis.segments.length > 0) {
    focusSegment(analysis.segments[0], false);
  }
}

function focusSegment(seg, seekVideo = true) {
  state.activeSegmentId = seg.segment_id;
  document.querySelectorAll(".timeline-seg").forEach((el) => {
    el.classList.toggle("active", el.dataset.segId === seg.segment_id);
  });
  document.querySelectorAll("#segmentsTableBody tr").forEach((tr) => {
    tr.classList.toggle("active-row", tr.dataset.segId === seg.segment_id);
  });

  if (seekVideo) {
    const videoEl = document.getElementById("analysisVideoPlayer");
    if (videoEl && videoEl.src) {
      videoEl.currentTime = seg.start_sec;
      videoEl.play().catch(() => {});
    }
  }

  document.getElementById("syncedTacticBadge").textContent = `${seg.matched_tactic_code} (${Math.round(seg.confidence * 100)}%)`;
  const matched = state.tactics.find((t) => t.id === seg.matched_tactic_id);
  if (matched) {
    syncedRenderer.setTactic(matched, true);
  }
}

function exportAnalysisMarkdown() {
  const a = state.currentAnalysis;
  if (!a) return;
  const lines = [
    `# 篮球视频战术分析报告 — ${a.team_name} vs ${a.opponent_name}`,
    ``,
    `- **视频文件**: ${a.video_filename} (${a.width}×${a.height}, ${a.duration_sec}s)`,
    `- **分析时间**: ${a.created_at}`,
    `- **镜头视角**: ${a.court_view}`,
    `- **节奏指数**: ${Math.round(a.avg_tempo * 100)}% | **空间拉开**: ${Math.round(a.avg_perimeter_spread * 100)}% | **禁区密度**: ${Math.round(a.avg_paint_density * 100)}%`,
    ``,
    `## 核心洞察`,
    ...a.key_insights.map((k) => `- ${k}`),
    ``,
    `## 逐回合技战术识别明细`,
    `| 时间段 | 节奏 | 识别战术 | 置信度 | 主导热区 | 分析师备注 |`,
    `|---|---|---|---|---|---|`,
    ...a.segments.map(
      (s) =>
        `| ${formatTime(s.start_sec)}-${formatTime(s.end_sec)} | ${s.possession_pace} | ${s.matched_tactic_name_zh} | ${Math.round(s.confidence * 100)}% | ${s.dominant_zone} | ${s.analyst_note || "-"} |`
    ),
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `战术分析报告_${a.team_name}_vs_${a.opponent_name}.md`;
  link.click();
  URL.revokeObjectURL(url);
  showToast("已导出本地 Markdown 战报");
}

// ==================== VIEW 3: VISUAL TACTIC EDITOR ====================

function makeBlankDraft() {
  return {
    code: "Custom-Play",
    name_zh: "",
    name_en: "",
    category: "进攻战术",
    court_type: "half",
    difficulty: "中级",
    tags: ["自定义战术"],
    summary: "",
    coaching_points: [],
    counters: [],
    cv_signature: {
      tempo: 0.55,
      paint_density: 0.55,
      perimeter_spread: 0.75,
      screen_convergence: 0.70,
      high_post_activity: 0.50,
      weakside_action: 0.60,
    },
    steps: [
      {
        step_index: 0,
        title: "1. 初始站位",
        description: "设置球员初始落位与持球点。",
        duration_ms: 1400,
        players: [
          { id: "1", team: "offense", x: 50, y: 66, action: "dribble" },
          { id: "2", team: "offense", x: 88, y: 18, action: "stay" },
          { id: "3", team: "offense", x: 12, y: 18, action: "stay" },
          { id: "4", team: "offense", x: 24, y: 46, action: "stay" },
          { id: "5", team: "offense", x: 60, y: 42, action: "screen" },
          { id: "X1", team: "defense", x: 50, y: 56, action: "defend" },
          { id: "X5", team: "defense", x: 58, y: 34, action: "defend" },
        ],
        ball: { holder_id: "1", x: 50, y: 66, action: "dribble" },
      },
      {
        step_index: 1,
        title: "2. 战术执行",
        description: "拖动球员至下一步位置，系统将自动生成平滑动图路线。",
        duration_ms: 1400,
        players: [
          { id: "1", team: "offense", x: 68, y: 44, action: "pass" },
          { id: "2", team: "offense", x: 90, y: 14, action: "shoot" },
          { id: "3", team: "offense", x: 12, y: 18, action: "stay" },
          { id: "4", team: "offense", x: 28, y: 54, action: "cut" },
          { id: "5", team: "offense", x: 50, y: 18, action: "cut" },
          { id: "X1", team: "defense", x: 60, y: 48, action: "defend" },
          { id: "X5", team: "defense", x: 56, y: 26, action: "defend" },
        ],
        ball: { holder_id: "5", x: 50, y: 18, action: "pass" },
      },
    ],
  };
}

function openEditorWithTactic(tactic = null) {
  if (tactic) {
    state.editingTacticId = tactic.id;
    state.draftTactic = JSON.parse(JSON.stringify(tactic));
    document.getElementById("editorHeading").textContent = `编辑战术：${tactic.name_zh}`;
    document.getElementById("btnDeleteInEditor").style.display = "inline-flex";
  } else {
    state.editingTacticId = null;
    state.draftTactic = makeBlankDraft();
    document.getElementById("editorHeading").textContent = "新增自定义战术";
    document.getElementById("btnDeleteInEditor").style.display = "none";
  }
  populateEditorForm();
  editorRenderer.setTactic(state.draftTactic, false);
  renderEditorStepTabs();
  updateEditorStepUI(0);
  updateSelectedEntityUI(null);
  switchView("editor");
}

function populateEditorForm() {
  const d = state.draftTactic;
  document.getElementById("edCode").value = d.code || "";
  document.getElementById("edNameZh").value = d.name_zh || "";
  document.getElementById("edNameEn").value = d.name_en || "";
  document.getElementById("edCategory").value = d.category || "进攻战术";
  document.getElementById("edCourtType").value = d.court_type || "half";
  document.getElementById("edDifficulty").value = d.difficulty || "中级";
  document.getElementById("edTags").value = (d.tags || []).join(", ");
  document.getElementById("edSummary").value = d.summary || "";
  document.getElementById("edPoints").value = (d.coaching_points || []).join("\n");
  document.getElementById("edCounters").value = (d.counters || []).join("\n");

  const sig = d.cv_signature || {};
  const map = [
    ["sigTempo", "valTempo", sig.tempo ?? 0.5],
    ["sigPaint", "valPaint", sig.paint_density ?? 0.5],
    ["sigSpread", "valSpread", sig.perimeter_spread ?? 0.5],
    ["sigScreen", "valScreen", sig.screen_convergence ?? 0.5],
    ["sigHighPost", "valHighPost", sig.high_post_activity ?? 0.5],
    ["sigWeak", "valWeak", sig.weakside_action ?? 0.5],
  ];
  for (const [id, valId, val] of map) {
    document.getElementById(id).value = val;
    document.getElementById(valId).textContent = Number(val).toFixed(2);
  }
}

function renderEditorStepTabs() {
  const container = document.getElementById("editorStepTabs");
  container.innerHTML = "";
  state.draftTactic.steps.forEach((st, idx) => {
    const btn = document.createElement("button");
    btn.className = `btn btn-sm ${idx === editorRenderer.stepIndex ? "btn-primary" : ""}`;
    btn.textContent = `步骤 ${idx + 1}`;
    btn.addEventListener("click", () => {
      editorRenderer.pause();
      editorRenderer.setStep(idx);
      renderEditorStepTabs();
      updateEditorStepUI(idx);
    });
    container.appendChild(btn);
  });
}

function updateEditorStepUI(idx) {
  if (!state.draftTactic) return;
  const st = state.draftTactic.steps[idx];
  if (!st) return;
  document.getElementById("edStepTitle").value = st.title || "";
  document.getElementById("edStepDuration").value = st.duration_ms || 1400;
  document.getElementById("edStepDesc").value = st.description || "";
  renderEditorStepTabs();
}

function updateSelectedEntityUI(ent) {
  const infoEl = document.getElementById("selectedEntityInfo");
  const ctrlEl = document.getElementById("entityActionControls");
  const actSel = document.getElementById("edEntityAction");
  const remBtn = document.getElementById("btnRemoveSelectedPlayer");

  if (!ent || !state.draftTactic) {
    infoEl.textContent = "在球场上点击或拖动任意球员/篮球进行编辑。";
    ctrlEl.style.display = "none";
    remBtn.style.display = "none";
    return;
  }

  const step = state.draftTactic.steps[editorRenderer.stepIndex];
  if (ent.type === "ball") {
    infoEl.textContent = `已选中：篮球 (X:${step.ball.x}, Y:${step.ball.y})`;
    ctrlEl.style.display = "block";
    remBtn.style.display = "none";
    actSel.innerHTML = `
      <option value="hold">持球 (Hold)</option>
      <option value="dribble">运球 (Dribble)</option>
      <option value="pass">传球 (Pass)</option>
      <option value="shoot">投篮 (Shoot)</option>
    `;
    actSel.value = step.ball.action || "hold";
  } else {
    const p = step.players.find((x) => x.id === ent.id);
    if (!p) return;
    infoEl.textContent = `已选中：${p.team === "offense" ? "进攻" : "防守"}球员 ${p.id} (X:${p.x}, Y:${p.y})`;
    ctrlEl.style.display = "block";
    remBtn.style.display = "block";
    actSel.innerHTML = `
      <option value="stay">落位 (Stay)</option>
      <option value="cut">空切跑位 (Cut)</option>
      <option value="dribble">持球突破 (Dribble)</option>
      <option value="screen">设立掩护 (Screen)</option>
      <option value="pass">传球策应 (Pass)</option>
      <option value="shoot">接球投篮 (Shoot)</option>
      <option value="defend">防守站位 (Defend)</option>
    `;
    actSel.value = p.action || "stay";
  }
}

function readDraftPayloadFromForm() {
  const d = state.draftTactic;
  d.code = document.getElementById("edCode").value.trim();
  d.name_zh = document.getElementById("edNameZh").value.trim();
  d.name_en = document.getElementById("edNameEn").value.trim();
  d.category = document.getElementById("edCategory").value;
  d.court_type = document.getElementById("edCourtType").value;
  d.difficulty = document.getElementById("edDifficulty").value;
  d.tags = document
    .getElementById("edTags")
    .value.split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  d.summary = document.getElementById("edSummary").value.trim();
  d.coaching_points = document
    .getElementById("edPoints")
    .value.split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  d.counters = document
    .getElementById("edCounters")
    .value.split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  d.cv_signature = {
    tempo: parseFloat(document.getElementById("sigTempo").value),
    paint_density: parseFloat(document.getElementById("sigPaint").value),
    perimeter_spread: parseFloat(document.getElementById("sigSpread").value),
    screen_convergence: parseFloat(document.getElementById("sigScreen").value),
    high_post_activity: parseFloat(document.getElementById("sigHighPost").value),
    weakside_action: parseFloat(document.getElementById("sigWeak").value),
  };
  d.steps.forEach((st, i) => {
    st.step_index = i;
  });
  return d;
}

// ==================== EVENT BINDINGS ====================

function bindEvents() {
  // Navigation
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.view === "editor" && !state.draftTactic) {
        openEditorWithTactic(null);
      } else {
        switchView(btn.dataset.view);
      }
    });
  });

  // Playbook filters
  document.getElementById("tacticSearch").addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    loadTactics();
  });
  document.querySelectorAll("#categoryPills .pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll("#categoryPills .pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      state.filterCategory = pill.dataset.cat;
      loadTactics();
    });
  });

  // Playback controls
  document.getElementById("btnPlayToggle").addEventListener("click", () => {
    playbookRenderer.togglePlay();
    syncPlayButtonLabel();
  });
  document.getElementById("btnPrevStep").addEventListener("click", () => {
    playbookRenderer.pause();
    playbookRenderer.setStep(playbookRenderer.stepIndex - 1);
    syncPlayButtonLabel();
  });
  document.getElementById("btnNextStep").addEventListener("click", () => {
    playbookRenderer.pause();
    playbookRenderer.setStep(playbookRenderer.stepIndex + 1);
    syncPlayButtonLabel();
  });
  document.getElementById("playSpeed").addEventListener("change", (e) => {
    playbookRenderer.setSpeed(e.target.value);
  });
  document.getElementById("playLoop").addEventListener("change", (e) => {
    playbookRenderer.setLoop(e.target.checked);
  });

  // GIF modal
  document.getElementById("btnPreviewGif").addEventListener("click", () => {
    const tactic = state.tactics.find((t) => t.id === state.selectedTacticId);
    if (!tactic) return;
    const url = api.getTacticGifUrl(tactic.id, false);
    document.getElementById("gifModalTitle").textContent = `${tactic.name_zh} — GIF 动图导出预览`;
    document.getElementById("gifModalImg").src = url;
    const dl = document.getElementById("gifDownloadLink");
    dl.href = url;
    dl.download = `${tactic.code}.gif`;
    document.getElementById("gifModal").classList.add("open");
    setTimeout(refreshStorageBadge, 800);
  });
  document.getElementById("btnCloseGifModal").addEventListener("click", () => {
    document.getElementById("gifModal").classList.remove("open");
  });
  document.getElementById("gifModal").addEventListener("click", (e) => {
    if (e.target.id === "gifModal") e.target.classList.remove("open");
  });

  // Quick CRUD actions from playbook
  document.getElementById("btnNewTacticQuick").addEventListener("click", () => openEditorWithTactic(null));
  document.getElementById("btnEditCurrent").addEventListener("click", () => {
    const t = state.tactics.find((x) => x.id === state.selectedTacticId);
    if (t) openEditorWithTactic(t);
  });
  document.getElementById("btnDeleteCurrent").addEventListener("click", async () => {
    const t = state.tactics.find((x) => x.id === state.selectedTacticId);
    if (!t) return;
    if (!confirm(`确定永久删除战术「${t.name_zh}」吗？`)) return;
    await api.deleteTactic(t.id);
    state.selectedTacticId = null;
    await loadTactics();
    showToast(`已删除战术：${t.name_zh}`);
  });
  document.getElementById("btnResetDefaults").addEventListener("click", async () => {
    if (!confirm("恢复全部15套国际标准默认战术？（您的自定义战术将被保留）")) return;
    await api.resetTactics(true);
    await loadTactics();
    showToast("已恢复默认国际战术库");
  });

  // Video upload dropzone
  const dz = document.getElementById("videoDropzone");
  const fileInput = document.getElementById("videoFileInput");
  dz.addEventListener("click", () => fileInput.click());
  dz.addEventListener("dragover", (e) => {
    e.preventDefault();
    dz.classList.add("dragover");
  });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setSelectedVideoFile(e.dataTransfer.files[0]);
    }
  });
  fileInput.addEventListener("change", () => {
    if (fileInput.files && fileInput.files[0]) {
      setSelectedVideoFile(fileInput.files[0]);
    }
  });

  function setSelectedVideoFile(file) {
    state.selectedFile = file;
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    document.getElementById("selectedFileText").textContent = `已选择本地视频：${file.name} (${sizeMb} MB)`;
    document.getElementById("btnRunAnalysis").disabled = false;
  }

  document.getElementById("btnRunAnalysis").addEventListener("click", async () => {
    if (!state.selectedFile) return;
    const btn = document.getElementById("btnRunAnalysis");
    const prog = document.getElementById("analysisProgress");
    btn.disabled = true;
    prog.style.display = "block";
    try {
      const res = await api.analyzeVideo(
        state.selectedFile,
        document.getElementById("inputTeamName").value.trim(),
        document.getElementById("inputOppName").value.trim(),
        document.getElementById("keepVideoCheck").checked
      );
      await loadAnalyses();
      renderAnalysisResult(res);
      await refreshStorageBadge();
      showToast(`本地分析完成！共识别 ${res.segments.length} 个战术回合`);
    } catch (err) {
      alert(`分析失败：${err.message}`);
    } finally {
      btn.disabled = false;
      prog.style.display = "none";
    }
  });

  document.getElementById("btnExportReport").addEventListener("click", exportAnalysisMarkdown);

  // Editor events
  document.getElementById("btnEditorReset").addEventListener("click", () => openEditorWithTactic(null));
  document.getElementById("edCourtType").addEventListener("change", (e) => {
    if (!state.draftTactic) return;
    state.draftTactic.court_type = e.target.value;
    editorRenderer.draw();
  });

  const sliderPairs = [
    ["sigTempo", "valTempo"],
    ["sigPaint", "valPaint"],
    ["sigSpread", "valSpread"],
    ["sigScreen", "valScreen"],
    ["sigHighPost", "valHighPost"],
    ["sigWeak", "valWeak"],
  ];
  for (const [sid, vid] of sliderPairs) {
    document.getElementById(sid).addEventListener("input", (e) => {
      document.getElementById(vid).textContent = Number(e.target.value).toFixed(2);
    });
  }

  document.getElementById("edStepTitle").addEventListener("input", (e) => {
    if (state.draftTactic) state.draftTactic.steps[editorRenderer.stepIndex].title = e.target.value;
  });
  document.getElementById("edStepDuration").addEventListener("input", (e) => {
    if (state.draftTactic) state.draftTactic.steps[editorRenderer.stepIndex].duration_ms = Math.max(400, Number(e.target.value) || 1400);
  });
  document.getElementById("edStepDesc").addEventListener("input", (e) => {
    if (state.draftTactic) state.draftTactic.steps[editorRenderer.stepIndex].description = e.target.value;
  });

  document.getElementById("edEntityAction").addEventListener("change", (e) => {
    const ent = editorRenderer.selectedEntity;
    if (!ent || !state.draftTactic) return;
    const step = state.draftTactic.steps[editorRenderer.stepIndex];
    if (ent.type === "ball") {
      step.ball.action = e.target.value;
    } else {
      const p = step.players.find((x) => x.id === ent.id);
      if (p) p.action = e.target.value;
    }
    editorRenderer.draw();
  });

  document.getElementById("btnAddStep").addEventListener("click", () => {
    if (!state.draftTactic) return;
    editorRenderer.pause();
    const curr = state.draftTactic.steps[editorRenderer.stepIndex];
    const cloned = JSON.parse(JSON.stringify(curr));
    const newIdx = state.draftTactic.steps.length;
    cloned.step_index = newIdx;
    cloned.title = `${newIdx + 1}. 新动作步骤`;
    state.draftTactic.steps.push(cloned);
    editorRenderer.setStep(newIdx);
    renderEditorStepTabs();
    updateEditorStepUI(newIdx);
    showToast(`已新增步骤 ${newIdx + 1}，请拖动球员设置目标位置`);
  });

  document.getElementById("btnDelStep").addEventListener("click", () => {
    if (!state.draftTactic || state.draftTactic.steps.length <= 1) {
      showToast("战术至少需要保留 1 个步骤");
      return;
    }
    editorRenderer.pause();
    state.draftTactic.steps.splice(editorRenderer.stepIndex, 1);
    const nextIdx = Math.max(0, editorRenderer.stepIndex - 1);
    editorRenderer.setStep(nextIdx);
    renderEditorStepTabs();
    updateEditorStepUI(nextIdx);
  });

  document.getElementById("btnAddOffPlayer").addEventListener("click", () => addPlayerToAllSteps("offense"));
  document.getElementById("btnAddDefPlayer").addEventListener("click", () => addPlayerToAllSteps("defense"));

  function addPlayerToAllSteps(team) {
    if (!state.draftTactic) return;
    const existingIds = new Set(state.draftTactic.steps[0].players.map((p) => p.id));
    let newId = null;
    for (let n = 1; n <= 9; n++) {
      const cand = team === "offense" ? `${n}` : `X${n}`;
      if (!existingIds.has(cand)) {
        newId = cand;
        break;
      }
    }
    if (!newId) return;
    for (const st of state.draftTactic.steps) {
      st.players.push({
        id: newId,
        team,
        x: team === "offense" ? 50 : 42,
        y: team === "offense" ? 50 : 35,
        action: team === "offense" ? "stay" : "defend",
      });
    }
    editorRenderer.draw();
    showToast(`已添加球员 ${newId}`);
  }

  document.getElementById("btnRemoveSelectedPlayer").addEventListener("click", () => {
    const ent = editorRenderer.selectedEntity;
    if (!ent || ent.type !== "player" || !state.draftTactic) return;
    for (const st of state.draftTactic.steps) {
      st.players = st.players.filter((p) => p.id !== ent.id);
    }
    editorRenderer.selectedEntity = null;
    updateSelectedEntityUI(null);
    editorRenderer.draw();
    showToast(`已移除球员 ${ent.id}`);
  });

  document.getElementById("btnEditorPreview").addEventListener("click", () => {
    const playing = editorRenderer.togglePlay();
    document.getElementById("btnEditorPreview").textContent = playing ? "⏸ 停止试播" : "▶ 试播动图";
  });

  document.getElementById("btnSaveTactic").addEventListener("click", async () => {
    editorRenderer.pause();
    const payload = readDraftPayloadFromForm();
    if (!payload.code || !payload.name_zh || !payload.name_en) {
      alert("请完整填写战术代号、中文名称和英文标准名。");
      return;
    }
    try {
      let saved;
      if (state.editingTacticId) {
        saved = await api.updateTactic(state.editingTacticId, payload);
        showToast(`已更新战术：${saved.name_zh}`);
      } else {
        saved = await api.createTactic(payload);
        showToast(`已新增自定义战术：${saved.name_zh}`);
      }
      state.selectedTacticId = saved.id;
      await loadTactics();
      switchView("playbook");
      selectTactic(saved.id, true);
    } catch (err) {
      alert(`保存失败：${err.message}`);
    }
  });

  document.getElementById("btnDeleteInEditor").addEventListener("click", async () => {
    if (!state.editingTacticId) return;
    if (!confirm("确定永久删除此战术吗？")) return;
    await api.deleteTactic(state.editingTacticId);
    state.editingTacticId = null;
    state.draftTactic = null;
    state.selectedTacticId = null;
    await loadTactics();
    switchView("playbook");
    showToast("战术已删除");
  });
}

// ==================== INIT ====================

async function init() {
  bindEvents();
  await Promise.all([loadTactics(), loadAnalyses(), refreshStorageBadge()]);
}

init();
