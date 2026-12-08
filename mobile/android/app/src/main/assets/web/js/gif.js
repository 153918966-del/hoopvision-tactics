/* 纯本地客户端 GIF89a 动图编码器（无外部依赖、零网络、桌面离线可用）
 * 直接将 5v5 球场渲染帧编码为标准循环播放的 .gif 二进制数据
 */
(function () {
  const HV = (window.HV = window.HV || {});

  // 216-color web-safe + 40 custom court/UI tones = 256-color global palette
  function buildPalette() {
    const pal = new Uint8Array(256 * 3);
    let idx = 0;
    for (let r = 0; r < 6; r++) {
      for (let g = 0; g < 6; g++) {
        for (let b = 0; b < 6; b++) {
          pal[idx++] = Math.round((r * 255) / 5);
          pal[idx++] = Math.round((g * 255) / 5);
          pal[idx++] = Math.round((b * 255) / 5);
        }
      }
    }
    const extras = [
      [14, 23, 38], [212, 163, 106], [200, 146, 86], [187, 132, 72],
      [29, 78, 137], [234, 88, 12], [37, 99, 235], [249, 115, 22],
      [250, 204, 21], [56, 189, 248], [34, 197, 94], [248, 250, 252],
      [203, 213, 225], [100, 116, 139], [15, 23, 42], [22, 32, 50],
    ];
    for (let i = 0; i < 40; i++) {
      const c = extras[i % extras.length];
      pal[idx++] = c[0];
      pal[idx++] = c[1];
      pal[idx++] = c[2];
    }
    return pal;
  }

  const GLOBAL_PAL = buildPalette();

  function quantizeRGBA(rgba, w, h) {
    const out = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      // Fast 6x6x6 cube quantization
      const ri = Math.round((r * 5) / 255);
      const gi = Math.round((g * 5) / 255);
      const bi = Math.round((b * 5) / 255);
      out[i] = ri * 36 + gi * 6 + bi;
    }
    return out;
  }

  function lzwEncode(indices, minCodeSize) {
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;
    let codeSize = minCodeSize + 1;
    let nextCode = eoiCode + 1;

    const bytes = [];
    let bitBuf = 0;
    let bitCnt = 0;

    function emit(code) {
      bitBuf |= code << bitCnt;
      bitCnt += codeSize;
      while (bitCnt >= 8) {
        bytes.push(bitBuf & 0xff);
        bitBuf >>= 8;
        bitCnt -= 8;
      }
    }

    let dict = new Int32Array(4096 * 256);
    dict.fill(-1);
    emit(clearCode);

    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const found = dict[key];
      if (found !== -1) {
        prefix = found;
      } else {
        emit(prefix);
        if (nextCode < 4096) {
          dict[key] = nextCode++;
          if (nextCode > 1 << codeSize && codeSize < 12) codeSize++;
        } else {
          emit(clearCode);
          dict.fill(-1);
          codeSize = minCodeSize + 1;
          nextCode = eoiCode + 1;
        }
        prefix = k;
      }
    }
    emit(prefix);
    emit(eoiCode);
    if (bitCnt > 0) bytes.push(bitBuf & 0xff);
    return bytes;
  }

  function writeSubBlocks(out, data) {
    let i = 0;
    while (i < data.length) {
      const len = Math.min(255, data.length - i);
      out.push(len);
      for (let j = 0; j < len; j++) out.push(data[i + j]);
      i += len;
    }
    out.push(0);
  }

  HV.renderTacticGifBytes = function (normTactic) {
    const w = 480;
    const h = 520;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");

    // Offscreen court canvas
    const courtCanvas = document.createElement("canvas");
    courtCanvas.width = 480;
    courtCanvas.height = 420;
    const player = new HV.CourtPlayer(courtCanvas, { pad: 18 });
    player.setTactic(normTactic, false);

    const out = [];
    const pushStr = (s) => {
      for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    };
    const pushU16 = (v) => {
      out.push(v & 0xff, (v >> 8) & 0xff);
    };

    // GIF89a Header
    pushStr("GIF89a");
    pushU16(w);
    pushU16(h);
    out.push(0xf7, 0, 0); // Global color table, 256 colors (2^(7+1))
    for (let i = 0; i < GLOBAL_PAL.length; i++) out.push(GLOBAL_PAL[i]);

    // Netscape 2.0 loop forever extension
    out.push(0x21, 0xff, 0x0b);
    pushStr("NETSCAPE2.0");
    out.push(0x03, 0x01, 0x00, 0x00, 0x00);

    const steps = normTactic.nsteps;
    const subFrames = 8;

    for (let sIdx = 0; sIdx < steps.length; sIdx++) {
      const step = steps[sIdx];
      const hasNext = sIdx + 1 < steps.length;
      const count = hasNext ? subFrames : 3;
      const delayCs = Math.max(8, Math.round((step.dur || 1400) / (count * 10)));

      for (let f = 0; f < count; f++) {
        const t = hasNext ? f / count : 0;
        player.draw(sIdx, t);

        // Compose full frame with header & caption
        ctx.fillStyle = "#0e1726";
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#f8fafc";
        ctx.font = "700 16px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillText(`${normTactic.code}  ${normTactic.name_zh}`.slice(0, 32), 18, 26);
        ctx.fillStyle = "#fb923c";
        ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillText(`步骤 ${sIdx + 1}/${steps.length}：${step.title}`, 18, 46);

        ctx.drawImage(courtCanvas, 0, 54);

        ctx.fillStyle = "#cbd5e1";
        ctx.font = "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
        const desc = (step.desc || "").slice(0, 36);
        ctx.fillText(desc, 18, h - 22);
        ctx.fillStyle = "#64748b";
        ctx.font = "600 11px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillText("HoopVision 5v5", w - 108, h - 8);

        const imgData = ctx.getImageData(0, 0, w, h).data;
        const idxBuf = quantizeRGBA(imgData, w, h);

        // Graphics Control Extension
        const frameDelay = !hasNext && f === count - 1 ? 90 : delayCs;
        out.push(0x21, 0xf9, 0x04, 0x00);
        pushU16(frameDelay);
        out.push(0x00, 0x00);

        // Image Descriptor
        out.push(0x2c);
        pushU16(0);
        pushU16(0);
        pushU16(w);
        pushU16(h);
        out.push(0x00);

        // LZW Image Data
        out.push(8); // LZW min code size
        const lzw = lzwEncode(idxBuf, 8);
        writeSubBlocks(out, lzw);
      }
    }

    out.push(0x3b); // Trailer
    return new Uint8Array(out);
  };
})();
