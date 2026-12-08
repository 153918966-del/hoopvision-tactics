// Local API Client — zero cloud requests, all traffic stays on 127.0.0.1

async function request(url, options = {}) {
  const res = await fetch(url, options);
  if (!res.ok) {
    let msg = `请求失败 (${res.status})`;
    try {
      const err = await res.json();
      if (err.detail) msg = typeof err.detail === "string" ? err.detail : JSON.stringify(err.detail);
    } catch (_) {}
    throw new Error(msg);
  }
  return res.json();
}

export const api = {
  getStorage: () => request("/api/storage"),

  listTactics: (category = "", q = "") => {
    const params = new URLSearchParams();
    if (category && category !== "全部") params.set("category", category);
    if (q) params.set("q", q);
    const qs = params.toString();
    return request(`/api/tactics${qs ? "?" + qs : ""}`);
  },

  createTactic: (payload) =>
    request("/api/tactics", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  updateTactic: (id, payload) =>
    request(`/api/tactics/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  deleteTactic: (id) =>
    request(`/api/tactics/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  resetTactics: (keepCustom = true) =>
    request(`/api/tactics/reset?keep_custom=${keepCustom}`, {
      method: "POST",
    }),

  getTacticGifUrl: (id, refresh = false) =>
    `/api/tactics/${encodeURIComponent(id)}/gif${refresh ? "?refresh=true&t=" + Date.now() : "?t=" + Date.now()}`,

  analyzeVideo: (file, teamName, opponentName, keepVideoLocally) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("team_name", teamName || "主队");
    fd.append("opponent_name", opponentName || "客队");
    fd.append("keep_video_locally", keepVideoLocally ? "true" : "false");
    return request("/api/analyze", {
      method: "POST",
      body: fd,
    });
  },

  listAnalyses: () => request("/api/analyses"),

  updateSegment: (analysisId, segmentId, payload) =>
    request(`/api/analyses/${encodeURIComponent(analysisId)}/segments/${encodeURIComponent(segmentId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  deleteAnalysis: (analysisId) =>
    request(`/api/analyses/${encodeURIComponent(analysisId)}`, {
      method: "DELETE",
    }),
};
