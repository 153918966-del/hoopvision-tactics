/* HoopVision 5v5 球场渲染器与 60fps 动画引擎
 * 支持：
 *  - 5v5 攻防完整渲染（进攻 1-5 橙色，防守 X1-X5 蓝色）
 *  - 多步骤平滑插值、传球弧线、运球波浪线、空切箭头、掩护 T 型符号、防守轮转虚线、投篮环
 *  - 编辑器拖拽模式（可拖动任意进攻/防守球员，自动记录手动位置）
 */
(function () {
  const HV = (window.HV = window.HV || {});

  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = (t) => {
    const c = Math.max(0, Math.min(1, t));
    return 0.5 - 0.5 * Math.cos(Math.PI * c);
  };

  class CourtPlayer {
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.tactic = null; // normalized tactic from HV.normalizeTactic
      this.stepIndex = 0;
      this.progress = 0;
      this.playing = false;
      this.loop = true;
      this.speed = 1.0;
      this.showDefTrails = true;
      this.showOffTrails = true;
      this.lastTs = 0;
      this.rafId = null;
      this.pad = opts.pad || 20;

      // Interactive edit mode
      this.editable = Boolean(opts.editable);
      this.selected = null; // { team: 'off'|'def', id: '1'|'X1' }
      this.dragging = null;
      this.onStepChange = opts.onStepChange || (() => {});
      this.onSelect = opts.onSelect || (() => {});
      this.onDrag = opts.onDrag || (() => {});

      if (this.editable) this._bindPointer();
    }

    setTactic(normTactic, autoPlay = false) {
      this.tactic = normTactic;
      this.stepIndex = 0;
      this.progress = 0;
      this.selected = null;
      this.onStepChange(0);
      if (autoPlay) this.play();
      else {
        this.pause();
        this.draw();
      }
    }

    updateNormalized(normTactic, keepStep = true) {
      this.tactic = normTactic;
      if (!keepStep || this.stepIndex >= normTactic.nsteps.length) {
        this.stepIndex = Math.max(0, Math.min(this.stepIndex, normTactic.nsteps.length - 1));
      }
      this.progress = 0;
      this.draw();
    }

    setStep(idx) {
      if (!this.tactic || !this.tactic.nsteps.length) return;
      this.stepIndex = Math.max(0, Math.min(idx, this.tactic.nsteps.length - 1));
      this.progress = 0;
      this.onStepChange(this.stepIndex);
      this.draw();
    }

    setSpeed(v) {
      this.speed = Number(v) || 1.0;
    }

    setLoop(v) {
      this.loop = Boolean(v);
    }

    play() {
      if (!this.tactic || this.tactic.nsteps.length < 1) return;
      if (this.playing) return;
      this.playing = true;
      this.lastTs = performance.now();
      const tick = (now) => {
        if (!this.playing) return;
        const dt = Math.min(80, now - this.lastTs) * this.speed;
        this.lastTs = now;
        this._advance(dt);
        this.draw();
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    pause() {
      this.playing = false;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    togglePlay() {
      if (this.playing) this.pause();
      else this.play();
      return this.playing;
    }

    _advance(dt) {
      const steps = this.tactic.nsteps;
      if (steps.length <= 1) return;
      const cur = steps[this.stepIndex];
      const dur = cur.dur || 1500;
      this.progress += dt / dur;
      if (this.progress >= 1.0) {
        this.progress = 0;
        if (this.stepIndex < steps.length - 1) {
          this.stepIndex += 1;
          this.onStepChange(this.stepIndex);
        } else if (this.loop) {
          this.stepIndex = 0;
          this.onStepChange(0);
        } else {
          this.pause();
        }
      }
    }

    _rect() {
      return {
        x0: this.pad,
        y0: this.pad,
        cw: this.canvas.width - this.pad * 2,
        ch: this.canvas.height - this.pad * 2,
      };
    }

    toPx(nx, ny) {
      const { x0, y0, cw, ch } = this._rect();
      return [x0 + (nx / 100) * cw, y0 + (ny / 100) * ch];
    }

    toNorm(px, py) {
      const { x0, y0, cw, ch } = this._rect();
      const nx = Math.max(-2, Math.min(102, ((px - x0) / cw) * 100));
      const ny = Math.max(-3, Math.min(103, ((py - y0) / ch) * 100));
      return [Math.round(nx * 10) / 10, Math.round(ny * 10) / 10];
    }

    draw(overrideStepIdx = null, overrideT = null) {
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      ctx.clearRect(0, 0, w, h);

      const court = this.tactic ? this.tactic.court : "half";
      this._drawCourt(ctx, court);
      if (!this.tactic || !this.tactic.nsteps || !this.tactic.nsteps.length) return;

      const steps = this.tactic.nsteps;
      const sIdx = overrideStepIdx !== null ? overrideStepIdx : this.stepIndex;
      const cur = steps[sIdx] || steps[0];
      const nxt = sIdx + 1 < steps.length ? steps[sIdx + 1] : null;
      const t = overrideT !== null ? ease(overrideT) : nxt && this.playing ? ease(this.progress) : 0;

      // 1. Movement & rotation arrows (current step -> next step)
      if (nxt) {
        if (this.showDefTrails) {
          Object.keys(cur.def).forEach((did) => {
            const p0 = cur.def[did];
            const p1 = nxt.def[did] || p0;
            const [x0, y0] = this.toPx(p0[0], p0[1]);
            const [x1, y1] = this.toPx(p1[0], p1[1]);
            if (Math.hypot(x1 - x0, y1 - y0) > 10) {
              this._drawArrow(ctx, x0, y0, x1, y1, "rgba(96, 165, 250, 0.55)", true, 1.8);
            }
          });
        }
        if (this.showOffTrails) {
          Object.keys(cur.off).forEach((oid) => {
            const p0 = cur.off[oid];
            const p1 = nxt.off[oid] || p0;
            const [x0, y0] = this.toPx(p0[0], p0[1]);
            const [x1, y1] = this.toPx(p1[0], p1[1]);
            if (Math.hypot(x1 - x0, y1 - y0) > 10) {
              if (cur.actions[oid] === "dribble") {
                this._drawWavyArrow(ctx, x0, y0, x1, y1, "#facc15");
              } else {
                this._drawArrow(ctx, x0, y0, x1, y1, "#38bdf8", false, 2.4);
              }
            }
          });
        }
        // Pass arrow
        if (cur.ballAction === "pass" && cur.passTo && cur.off[cur.holder] && nxt.off[cur.passTo]) {
          const b0 = cur.off[cur.holder];
          const b1 = nxt.off[cur.passTo];
          const [bx0, by0] = this.toPx(b0[0], b0[1]);
          const [bx1, by1] = this.toPx(b1[0], b1[1]);
          if (Math.hypot(bx1 - bx0, by1 - by0) > 14) {
            this._drawArrow(ctx, bx0, by0, bx1, by1, "#fb923c", true, 2.6);
          }
        }
      }

      // 2. Draw all 5 defenders (X1..X5)
      Object.keys(cur.def).forEach((did) => {
        const p0 = cur.def[did];
        const p1 = nxt && nxt.def[did] ? nxt.def[did] : p0;
        const [px, py] = this.toPx(lerp(p0[0], p1[0], t), lerp(p0[1], p1[1], t));
        const isSel = this.selected && this.selected.team === "def" && this.selected.id === did;
        this._drawPlayer(ctx, px, py, did, "def", false, false, isSel);
      });

      // 3. Draw all 5 offensive players (1..5)
      Object.keys(cur.off).forEach((oid) => {
        const p0 = cur.off[oid];
        const p1 = nxt && nxt.off[oid] ? nxt.off[oid] : p0;
        const [px, py] = this.toPx(lerp(p0[0], p1[0], t), lerp(p0[1], p1[1], t));
        const isScreen = (cur.screens || []).includes(oid);
        const isShoot = cur.shooter === oid;
        const isSel = this.selected && this.selected.team === "off" && this.selected.id === oid;
        this._drawPlayer(ctx, px, py, oid, "off", isScreen, isShoot, isSel);
      });

      // 4. Draw basketball (follows holder, arcs on pass, flies to rim on shoot)
      const h0 = cur.off[cur.holder];
      if (h0) {
        let bx, by;
        if (cur.ballAction === "pass" && nxt && cur.passTo && nxt.off[cur.passTo]) {
          const h1 = nxt.off[cur.passTo];
          const [x0, y0] = this.toPx(h0[0], h0[1]);
          const [x1, y1] = this.toPx(h1[0], h1[1]);
          bx = lerp(x0, x1, t);
          by = lerp(y0, y1, t) - Math.sin(t * Math.PI) * 18;
        } else if (cur.ballAction === "shoot") {
          const [x0, y0] = this.toPx(h0[0], h0[1]);
          const [rx, ry] = this.toPx(this.tactic.rim[0], this.tactic.rim[1]);
          const st = Math.min(1, t * 1.15);
          bx = lerp(x0, rx, st);
          by = lerp(y0, ry, st) - Math.sin(st * Math.PI) * 26;
        } else {
          const h1 = nxt && nxt.off[cur.holder] ? nxt.off[cur.holder] : h0;
          const [px, py] = this.toPx(lerp(h0[0], h1[0], t), lerp(h0[1], h1[1], t));
          const bounce = cur.ballAction === "dribble" && (this.playing || overrideT !== null) ? Math.abs(Math.sin(t * Math.PI * 4)) * 4 : 0;
          bx = px + 13;
          by = py - 9 - bounce;
        }
        this._drawBall(ctx, bx, by);
      }
    }

    _drawPlayer(ctx, px, py, label, team, isScreen, isShoot, isSelected) {
      if (isScreen) {
        ctx.save();
        ctx.strokeStyle = "#facc15";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(px - 15, py - 19);
        ctx.lineTo(px + 15, py - 19);
        ctx.moveTo(px, py - 19);
        ctx.lineTo(px, py - 13);
        ctx.stroke();
        ctx.restore();
      }
      if (isShoot) {
        ctx.save();
        ctx.strokeStyle = "rgba(34, 197, 94, 0.95)";
        ctx.lineWidth = 2.6;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(px, py, 21, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      if (isSelected) {
        ctx.save();
        ctx.strokeStyle = "#facc15";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(px, py, 20, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 5;
      ctx.beginPath();
      ctx.arc(px, py, 14, 0, Math.PI * 2);
      ctx.fillStyle = team === "off" ? "#ea580c" : "#2563eb";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = "#ffffff";
      ctx.font = "700 11.5px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, px, py + 0.5);
    }

    _drawBall(ctx, bx, by) {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.5)";
      ctx.shadowBlur = 4;
      ctx.beginPath();
      ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = "#fb923c";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#1c1917";
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(bx - 7, by);
      ctx.lineTo(bx + 7, by);
      ctx.moveTo(bx, by - 7);
      ctx.lineTo(bx, by + 7);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    _drawCourt(ctx, courtType) {
      const { x0, y0, cw, ch } = this._rect();
      const x1 = x0 + cw;
      const y1 = y0 + ch;
      const midX = x0 + cw / 2;

      ctx.fillStyle = "#0e1726";
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

      const grad = ctx.createLinearGradient(x0, y0, x1, y1);
      grad.addColorStop(0, "#d4a36a");
      grad.addColorStop(0.5, "#c89256");
      grad.addColorStop(1, "#bb8448");
      ctx.fillStyle = grad;
      ctx.fillRect(x0, y0, cw, ch);

      ctx.strokeStyle = "rgba(110, 64, 20, 0.14)";
      ctx.lineWidth = 1;
      for (let i = 1; i < 16; i++) {
        const py = y0 + (ch * i) / 16;
        ctx.beginPath();
        ctx.moveTo(x0, py);
        ctx.lineTo(x1, py);
        ctx.stroke();
      }

      ctx.strokeStyle = "#f8fafc";
      ctx.lineWidth = 2.2;
      ctx.strokeRect(x0, y0, cw, ch);

      if (courtType === "half") {
        const pw = cw * 0.32;
        const ph = ch * 0.41;
        ctx.fillStyle = "rgba(29, 78, 137, 0.85)";
        ctx.fillRect(midX - pw / 2, y0, pw, ph);
        ctx.strokeRect(midX - pw / 2, y0, pw, ph);

        const ftR = cw * 0.12;
        ctx.beginPath();
        ctx.arc(midX, y0 + ph, ftR, 0, Math.PI, false);
        ctx.stroke();
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.arc(midX, y0 + ph, ftR, Math.PI, Math.PI * 2, false);
        ctx.stroke();
        ctx.restore();

        const rimY = y0 + ch * 0.113;
        const cornerX = cw * 0.065;
        const cornerLen = ch * 0.22;
        const arcR = cw * 0.435;
        ctx.beginPath();
        ctx.moveTo(x0 + cornerX, y0);
        ctx.lineTo(x0 + cornerX, y0 + cornerLen);
        ctx.moveTo(x1 - cornerX, y0);
        ctx.lineTo(x1 - cornerX, y0 + cornerLen);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(midX, rimY, arcR, 0.1 * Math.PI, 0.9 * Math.PI, false);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(midX, rimY, cw * 0.082, 0, Math.PI, false);
        ctx.stroke();

        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(midX - 22, y0 + ch * 0.078);
        ctx.lineTo(midX + 22, y0 + ch * 0.078);
        ctx.stroke();

        ctx.strokeStyle = "#ea580c";
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.arc(midX, rimY, 6.5, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = "#f8fafc";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(midX, y1, cw * 0.12, Math.PI, Math.PI * 2, false);
        ctx.stroke();
      } else {
        const midY = y0 + ch / 2;
        ctx.beginPath();
        ctx.moveTo(x0, midY);
        ctx.lineTo(x1, midY);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(midX, midY, cw * 0.11, 0, Math.PI * 2);
        ctx.stroke();

        const pw = cw * 0.32;
        const ph = ch * 0.2;
        ctx.fillStyle = "rgba(29, 78, 137, 0.85)";
        ctx.fillRect(midX - pw / 2, y0, pw, ph);
        ctx.strokeRect(midX - pw / 2, y0, pw, ph);
        ctx.fillRect(midX - pw / 2, y1 - ph, pw, ph);
        ctx.strokeRect(midX - pw / 2, y1 - ph, pw, ph);

        ctx.strokeStyle = "#ea580c";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(midX, y0 + ch * 0.056, 5.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(midX, y1 - ch * 0.056, 5.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    _drawArrow(ctx, x0, y0, x1, y1, color, dashed, width) {
      const ang = Math.atan2(y1 - y0, x1 - x0);
      const head = 8.5;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = width;
      if (dashed) ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - head * Math.cos(ang - 0.45), y1 - head * Math.sin(ang - 0.45));
      ctx.lineTo(x1 - head * Math.cos(ang + 0.45), y1 - head * Math.sin(ang + 0.45));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    _drawWavyArrow(ctx, x0, y0, x1, y1, color) {
      const dx = x1 - x0;
      const dy = y1 - y0;
      const dist = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const nx = -Math.sin(ang);
      const ny = Math.cos(ang);
      const segs = Math.max(8, Math.floor(dist / 7));
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 2.3;
      ctx.beginPath();
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const amp = i === 0 || i === segs ? 0 : Math.sin(u * Math.PI * segs * 0.65) * 3.6;
        const px = x0 + dx * u + nx * amp;
        const py = y0 + dy * u + ny * amp;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      const head = 8.5;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - head * Math.cos(ang - 0.45), y1 - head * Math.sin(ang - 0.45));
      ctx.lineTo(x1 - head * Math.cos(ang + 0.45), y1 - head * Math.sin(ang + 0.45));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    _pointerPos(e) {
      const r = this.canvas.getBoundingClientRect();
      return [(e.clientX - r.left) * (this.canvas.width / r.width), (e.clientY - r.top) * (this.canvas.height / r.height)];
    }

    _bindPointer() {
      this.canvas.style.cursor = "grab";
      this.canvas.addEventListener("pointerdown", (e) => {
        if (!this.tactic || this.playing) return;
        const cur = this.tactic.nsteps[this.stepIndex];
        if (!cur) return;
        const [px, py] = this._pointerPos(e);
        // Check offense first
        for (const oid of Object.keys(cur.off)) {
          const [x, y] = this.toPx(cur.off[oid][0], cur.off[oid][1]);
          if (Math.hypot(px - x, py - y) <= 17) {
            this.selected = { team: "off", id: oid };
            this.dragging = this.selected;
            this.onSelect(this.selected);
            this.draw();
            return;
          }
        }
        // Check defense
        for (const did of Object.keys(cur.def)) {
          const [x, y] = this.toPx(cur.def[did][0], cur.def[did][1]);
          if (Math.hypot(px - x, py - y) <= 17) {
            this.selected = { team: "def", id: did };
            this.dragging = this.selected;
            this.onSelect(this.selected);
            this.draw();
            return;
          }
        }
      });

      window.addEventListener("pointermove", (e) => {
        if (!this.dragging || !this.tactic) return;
        const [px, py] = this._pointerPos(e);
        const [nx, ny] = this.toNorm(px, py);
        this.onDrag(this.dragging, [nx, ny]);
      });

      window.addEventListener("pointerup", () => {
        this.dragging = null;
      });
    }
  }

  HV.CourtPlayer = CourtPlayer;
})();
