// High-DPI FIBA Court Renderer + Smooth 60fps Tactical Animator + Interactive Drag Editor

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function easeInOut(t) {
  const c = Math.max(0, Math.min(1, t));
  return 0.5 - 0.5 * Math.cos(Math.PI * c);
}

export class CourtRenderer {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.tactic = null;
    this.isPlaying = false;
    this.loop = true;
    this.speed = 1.0;
    this.stepIndex = 0;
    this.stepProgress = 0;
    this.lastTime = 0;
    this.rafId = null;

    // Interactive editor state
    this.editable = Boolean(options.editable);
    this.selectedEntity = null; // { type: 'player'|'ball', id?: string }
    this.dragging = null;
    this.onStepChange = options.onStepChange || (() => {});
    this.onSelectEntity = options.onSelectEntity || (() => {});
    this.onPositionChange = options.onPositionChange || (() => {});

    this.pad = 18;
    if (this.editable) {
      this._bindPointerEvents();
    }
  }

  setTactic(tactic, autoPlay = false) {
    this.tactic = tactic;
    this.stepIndex = 0;
    this.stepProgress = 0;
    this.selectedEntity = null;
    this.onStepChange(0);
    if (autoPlay) {
      this.play();
    } else {
      this.pause();
      this.draw();
    }
  }

  setStep(idx) {
    if (!this.tactic || !this.tactic.steps.length) return;
    this.stepIndex = Math.max(0, Math.min(idx, this.tactic.steps.length - 1));
    this.stepProgress = 0;
    this.onStepChange(this.stepIndex);
    this.draw();
  }

  setSpeed(speed) {
    this.speed = Number(speed) || 1.0;
  }

  setLoop(loop) {
    this.loop = Boolean(loop);
  }

  play() {
    if (!this.tactic || this.tactic.steps.length < 1) return;
    if (this.isPlaying) return;
    this.isPlaying = true;
    this.lastTime = performance.now();
    const tick = (now) => {
      if (!this.isPlaying) return;
      const dt = Math.min(80, now - this.lastTime) * this.speed;
      this.lastTime = now;
      this._advance(dt);
      this.draw();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  pause() {
    this.isPlaying = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  togglePlay() {
    if (this.isPlaying) this.pause();
    else this.play();
    return this.isPlaying;
  }

  _advance(dt) {
    const steps = this.tactic.steps;
    if (steps.length <= 1) return;
    const curr = steps[this.stepIndex];
    const dur = curr.duration_ms || 1400;
    this.stepProgress += dt / dur;

    if (this.stepProgress >= 1.0) {
      this.stepProgress = 0;
      if (this.stepIndex < steps.length - 2) {
        this.stepIndex += 1;
        this.onStepChange(this.stepIndex);
      } else if (this.stepIndex === steps.length - 2) {
        // Hold final step briefly
        this.stepIndex = steps.length - 1;
        this.onStepChange(this.stepIndex);
      } else {
        if (this.loop) {
          this.stepIndex = 0;
          this.onStepChange(0);
        } else {
          this.pause();
        }
      }
    }
  }

  _courtRect() {
    const w = this.canvas.width;
    const h = this.canvas.height;
    return {
      x0: this.pad,
      y0: this.pad,
      cw: w - this.pad * 2,
      ch: h - this.pad * 2,
    };
  }

  _toPx(nx, ny) {
    const { x0, y0, cw, ch } = this._courtRect();
    return [x0 + (nx / 100) * cw, y0 + (ny / 100) * ch];
  }

  _toNorm(px, py) {
    const { x0, y0, cw, ch } = this._courtRect();
    const nx = Math.max(2, Math.min(98, ((px - x0) / cw) * 100));
    const ny = Math.max(2, Math.min(98, ((py - y0) / ch) * 100));
    return [Math.round(nx * 10) / 10, Math.round(ny * 10) / 10];
  }

  draw() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    const courtType = this.tactic ? this.tactic.court_type : "half";
    this._drawCourt(ctx, courtType);

    if (!this.tactic || !this.tactic.steps || !this.tactic.steps.length) return;

    const steps = this.tactic.steps;
    const currStep = steps[this.stepIndex] || steps[0];
    const nextStep = this.stepIndex + 1 < steps.length ? steps[this.stepIndex + 1] : null;
    const t = nextStep && this.isPlaying ? easeInOut(this.stepProgress) : 0;

    const nextMap = {};
    if (nextStep) {
      for (const p of nextStep.players) nextMap[p.id] = p;
    }

    // 1. Draw tactical vectors (cuts, dribbles, screens, passes)
    if (nextStep) {
      for (const p0 of currStep.players) {
        const p1 = nextMap[p0.id] || p0;
        const [x0, y0] = this._toPx(p0.x, p0.y);
        const [x1, y1] = this._toPx(p1.x, p1.y);
        const dist = Math.hypot(x1 - x0, y1 - y0);

        if (dist > 12) {
          if (p0.action === "dribble") {
            this._drawWavyArrow(ctx, x0, y0, x1, y1, "#facc15");
          } else if (p0.team === "offense") {
            this._drawArrow(ctx, x0, y0, x1, y1, "#38bdf8", false, 2.5);
          } else {
            this._drawArrow(ctx, x0, y0, x1, y1, "rgba(147, 197, 253, 0.55)", true, 1.8);
          }
        }
      }

      // Pass line if ball moves to new position
      const b0 = currStep.ball;
      const b1 = nextStep.ball;
      if (b0 && b1 && (b0.action === "pass" || b1.action === "pass")) {
        const [bx0, by0] = this._toPx(b0.x, b0.y);
        const [bx1, by1] = this._toPx(b1.x, b1.y);
        if (Math.hypot(bx1 - bx0, by1 - by0) > 15) {
          this._drawArrow(ctx, bx0, by0, bx1, by1, "#fb923c", true, 2.5);
        }
      }
    }

    // 2. Draw players
    for (const p0 of currStep.players) {
      const p1 = nextStep ? nextMap[p0.id] || p0 : p0;
      const nx = lerp(p0.x, p1.x, t);
      const ny = lerp(p0.y, p1.y, t);
      const [px, py] = this._toPx(nx, ny);

      // Screen T-bar symbol
      if (p0.action === "screen") {
        ctx.save();
        ctx.strokeStyle = "#facc15";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(px - 15, py - 18);
        ctx.lineTo(px + 15, py - 18);
        ctx.stroke();
        ctx.restore();
      }

      // Shoot pulse ring
      if (p0.action === "shoot") {
        ctx.save();
        ctx.strokeStyle = "rgba(34, 197, 94, 0.9)";
        ctx.lineWidth = 2.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(px, py, 21, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Selection ring in editor mode
      const isSelected = this.selectedEntity && this.selectedEntity.type === "player" && this.selectedEntity.id === p0.id;
      if (isSelected) {
        ctx.save();
        ctx.strokeStyle = "#facc15";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(px, py, 21, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Player circle
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(px, py, 15, 0, Math.PI * 2);
      ctx.fillStyle = p0.team === "offense" ? "#ea580c" : "#2563eb";
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.restore();

      // Player label
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 12px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(p0.id, px, py + 0.5);
    }

    // 3. Draw basketball
    const b0 = currStep.ball;
    const b1 = nextStep ? nextStep.ball : b0;
    if (b0 && b1) {
      const bnx = lerp(b0.x, b1.x, t);
      const bny = lerp(b0.y, b1.y, t);
      let [bx, by] = this._toPx(bnx, bny);
      // Slight arc during pass
      if ((b0.action === "pass" || b1.action === "pass") && this.isPlaying) {
        by -= Math.sin(t * Math.PI) * 14;
      }

      const isBallSelected = this.selectedEntity && this.selectedEntity.type === "ball";
      if (isBallSelected) {
        ctx.save();
        ctx.strokeStyle = "#facc15";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(bx, by, 13, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.beginPath();
      ctx.arc(bx, by, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = "#f97316";
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = "#1e1b18";
      ctx.stroke();
      // Basketball seams
      ctx.beginPath();
      ctx.moveTo(bx - 8, by);
      ctx.lineTo(bx + 8, by);
      ctx.moveTo(bx, by - 8);
      ctx.lineTo(bx, by + 8);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawCourt(ctx, courtType) {
    const { x0, y0, cw, ch } = this._courtRect();
    const x1 = x0 + cw;
    const y1 = y0 + ch;

    // Background apron
    ctx.fillStyle = "#0e1726";
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    // Hardwood gradient
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, "#d4a36a");
    grad.addColorStop(0.5, "#c99457");
    grad.addColorStop(1, "#be874b");
    ctx.fillStyle = grad;
    ctx.fillRect(x0, y0, cw, ch);

    // Wood plank lines
    ctx.strokeStyle = "rgba(120, 72, 24, 0.16)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 16; i++) {
      const py = y0 + (ch * i) / 16;
      ctx.beginPath();
      ctx.moveTo(x0, py);
      ctx.lineTo(x1, py);
      ctx.stroke();
    }

    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 2.4;
    ctx.strokeRect(x0, y0, cw, ch);

    const midX = x0 + cw / 2;

    if (courtType === "half") {
      // Paint (FIBA blue)
      const pw = cw * 0.32;
      const ph = ch * 0.39;
      ctx.fillStyle = "rgba(29, 78, 137, 0.85)";
      ctx.fillRect(midX - pw / 2, y0, pw, ph);
      ctx.strokeStyle = "#f8fafc";
      ctx.lineWidth = 2;
      ctx.strokeRect(midX - pw / 2, y0, pw, ph);

      // Free throw circle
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

      // 3-point line
      const cornerX = cw * 0.07;
      const cornerLen = ch * 0.23;
      const rimY = y0 + ch * 0.105;
      const arcR = cw * 0.43;
      ctx.beginPath();
      ctx.moveTo(x0 + cornerX, y0);
      ctx.lineTo(x0 + cornerX, y0 + cornerLen);
      ctx.moveTo(x1 - cornerX, y0);
      ctx.lineTo(x1 - cornerX, y0 + cornerLen);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(midX, rimY, arcR, 0.11 * Math.PI, 0.89 * Math.PI, false);
      ctx.stroke();

      // Restricted area arc
      ctx.beginPath();
      ctx.arc(midX, rimY, cw * 0.085, 0, Math.PI, false);
      ctx.stroke();

      // Backboard & rim
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(midX - 24, y0 + ch * 0.072);
      ctx.lineTo(midX + 24, y0 + ch * 0.072);
      ctx.stroke();

      ctx.strokeStyle = "#ea580c";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(midX, rimY, 7, 0, Math.PI * 2);
      ctx.stroke();

      // Half-court center circle
      ctx.strokeStyle = "#f8fafc";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(midX, y1, cw * 0.12, Math.PI, Math.PI * 2, false);
      ctx.stroke();
    } else {
      // Full court (vertical)
      const midY = y0 + ch / 2;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x0, midY);
      ctx.lineTo(x1, midY);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(midX, midY, cw * 0.11, 0, Math.PI * 2);
      ctx.stroke();

      const pw = cw * 0.32;
      const ph = ch * 0.19;
      ctx.fillStyle = "rgba(29, 78, 137, 0.85)";
      ctx.fillRect(midX - pw / 2, y0, pw, ph);
      ctx.strokeRect(midX - pw / 2, y0, pw, ph);
      ctx.fillRect(midX - pw / 2, y1 - ph, pw, ph);
      ctx.strokeRect(midX - pw / 2, y1 - ph, pw, ph);

      // Rims
      ctx.strokeStyle = "#ea580c";
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(midX, y0 + ch * 0.06, 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(midX, y1 - ch * 0.06, 6, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  _drawArrow(ctx, x0, y0, x1, y1, color, dashed = false, width = 2.2) {
    const ang = Math.atan2(y1 - y0, x1 - x0);
    const head = 9;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = width;
    if (dashed) ctx.setLineDash([6, 5]);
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
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const amp = i === 0 || i === segs ? 0 : Math.sin(u * Math.PI * segs * 0.65) * 4;
      const px = x0 + dx * u + nx * amp;
      const py = y0 + dy * u + ny * amp;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    const head = 9;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - head * Math.cos(ang - 0.45), y1 - head * Math.sin(ang - 0.45));
    ctx.lineTo(x1 - head * Math.cos(ang + 0.45), y1 - head * Math.sin(ang + 0.45));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _pointerPos(evt) {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = this.canvas.width / rect.width;
    const scaleY = this.canvas.height / rect.height;
    return [(evt.clientX - rect.left) * scaleX, (evt.clientY - rect.top) * scaleY];
  }

  _bindPointerEvents() {
    this.canvas.style.cursor = "grab";

    this.canvas.addEventListener("pointerdown", (e) => {
      if (!this.tactic || this.isPlaying) return;
      const step = this.tactic.steps[this.stepIndex];
      if (!step) return;
      const [px, py] = this._pointerPos(e);

      // Check ball first
      if (step.ball) {
        const [bx, by] = this._toPx(step.ball.x, step.ball.y);
        if (Math.hypot(px - bx, py - by) <= 14) {
          this.selectedEntity = { type: "ball" };
          this.dragging = this.selectedEntity;
          this.onSelectEntity(this.selectedEntity);
          this.draw();
          return;
        }
      }

      // Check players
      for (const p of step.players) {
        const [x, y] = this._toPx(p.x, p.y);
        if (Math.hypot(px - x, py - y) <= 18) {
          this.selectedEntity = { type: "player", id: p.id };
          this.dragging = this.selectedEntity;
          this.onSelectEntity(this.selectedEntity);
          this.draw();
          return;
        }
      }
    });

    window.addEventListener("pointermove", (e) => {
      if (!this.dragging || !this.tactic) return;
      const step = this.tactic.steps[this.stepIndex];
      if (!step) return;
      const [px, py] = this._pointerPos(e);
      const [nx, ny] = this._toNorm(px, py);

      if (this.dragging.type === "ball") {
        step.ball.x = nx;
        step.ball.y = ny;
      } else {
        const target = step.players.find((p) => p.id === this.dragging.id);
        if (target) {
          target.x = nx;
          target.y = ny;
        }
      }
      this.onPositionChange();
      this.draw();
    });

    window.addEventListener("pointerup", () => {
      this.dragging = null;
    });
  }
}
