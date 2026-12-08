/* HoopVision 本地持久化存储桥接
 * - 在 macOS 原生桌面软件内：通过 WKScriptMessageHandler 直接写入 ~/Library/Application Support/HoopVision/
 * - 零云端请求、零云存储占用；支持导出 GIF / Markdown / JSON 备份到用户本地硬盘
 */
(function () {
  const HV = (window.HV = window.HV || {});
  const LS_KEY = "hoopvision_desktop_state_v3";

  function hasNativeBridge() {
    return Boolean(
      (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.saveAppData) ||
      (window.HoopVisionAndroid && typeof window.HoopVisionAndroid.saveAppData === "function")
    );
  }

  function mergeBuiltins(saved) {
    const builtIns = HV.BUILTIN_TACTICS.map((t) => Object.assign({ is_builtin: true, exemplars: [] }, t));
    if (!saved || !Array.isArray(saved.tactics)) {
      return {
        version: HV.BUILTIN_VERSION,
        tactics: builtIns,
        analyses: [],
      };
    }
    const deletedIds = new Set(saved.deletedBuiltinIds || []);
    const existingById = new Map();
    saved.tactics.forEach((t) => existingById.set(t.id, t));

    const merged = [];
    // Keep user custom tactics first
    saved.tactics.forEach((t) => {
      if (!t.is_builtin) merged.push(t);
    });
    // Merge built-in tactics (preserving user edits/exemplars, adding any newly introduced built-ins)
    builtIns.forEach((bt) => {
      if (deletedIds.has(bt.id)) return;
      const ex = existingById.get(bt.id);
      if (ex && saved.version === HV.BUILTIN_VERSION) {
        merged.push(ex);
      } else if (ex) {
        merged.push(Object.assign({}, bt, { exemplars: ex.exemplars || [] }));
      } else {
        merged.push(bt);
      }
    });
    return {
      version: HV.BUILTIN_VERSION,
      deletedBuiltinIds: Array.from(deletedIds),
      tactics: merged,
      analyses: Array.isArray(saved.analyses) ? saved.analyses : [],
    };
  }

  HV.storage = {
    isNative: hasNativeBridge,

    load() {
      let raw = null;
      if (window.__HOOPVISION_INITIAL_DATA__) {
        raw = window.__HOOPVISION_INITIAL_DATA__;
      } else {
        try {
          const s = localStorage.getItem(LS_KEY);
          if (s) raw = JSON.parse(s);
        } catch (_) {}
      }
      return mergeBuiltins(raw);
    },

    save(stateObj) {
      const json = JSON.stringify(stateObj);
      try {
        localStorage.setItem(LS_KEY, json);
      } catch (_) {}
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.saveAppData) {
        window.webkit.messageHandlers.saveAppData.postMessage(json);
      } else if (window.HoopVisionAndroid && typeof window.HoopVisionAndroid.saveAppData === "function") {
        window.HoopVisionAndroid.saveAppData(json);
      }
    },

    saveFile(filename, contentBase64OrText, isBase64 = false, mime = "application/octet-stream") {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.saveExportFile) {
        window.webkit.messageHandlers.saveExportFile.postMessage(
          JSON.stringify({ filename, data: contentBase64OrText, isBase64, mime })
        );
        return;
      }
      if (window.HoopVisionAndroid && typeof window.HoopVisionAndroid.saveExportFile === "function") {
        window.HoopVisionAndroid.saveExportFile(filename, contentBase64OrText, Boolean(isBase64), mime);
        return;
      }
      // Browser fallback
      let blob;
      if (isBase64) {
        const bin = atob(contentBase64OrText);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        blob = new Blob([bytes], { type: mime });
      } else {
        blob = new Blob([contentBase64OrText], { type: mime });
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },

    bytesToBase64(uint8) {
      let bin = "";
      const chunk = 0x8000;
      for (let i = 0; i < uint8.length; i += chunk) {
        bin += String.fromCharCode.apply(null, uint8.subarray(i, i + chunk));
      }
      return btoa(bin);
    },

    estimateSizeKB(stateObj) {
      try {
        return Math.round((new Blob([JSON.stringify(stateObj)]).size / 1024) * 10) / 10;
      } catch (_) {
        return 0;
      }
    },
  };
})();
