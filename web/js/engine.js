/* HoopVision 战术引擎：
 *  - 解析战术步骤（点位名 / 坐标，未移动球员沿用上一步位置）
 *  - 按防守体系自动生成 5 名防守球员每一步的站位与轮转（人盯人 / 换防 / 联防 / 紧逼 / 挡拆防守策略）
 *  - 推断动作（运球、空切、掩护、传球、投篮）
 *  - 由跑位自动计算视频识别特征向量，供视频分析匹配
 */
(function () {
  const HV = (window.HV = window.HV || {});

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const lerpP = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const unit = (a, b) => {
    const d = dist(a, b);
    if (d < 1e-6) return [0, -1];
    return [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
  };
  const add = (a, v, s) => [a[0] + v[0] * s, a[1] + v[1] * s];
  const rot = (v, deg) => {
    const r = (deg * Math.PI) / 180;
    return [v[0] * Math.cos(r) - v[1] * Math.sin(r), v[0] * Math.sin(r) + v[1] * Math.cos(r)];
  };
  const clampPos = (p) => [clamp(p[0], -1, 101), clamp(p[1], -1, 101)];
  const round1 = (p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];

  HV.util = { clamp, dist, lerpP, unit, add, rot };

  HV.DEFENSE_SCHEMES = {
    man: "人盯人",
    switch: "人盯人·全换防",
    packline: "包夹线 Pack Line",
    deny: "压迫阻绝人盯人",
    retreat: "转换退防",
    zone23: "2-3 区域联防",
    zone32: "3-2 区域联防",
    zone131: "1-3-1 区域联防",
    box1: "盒子加一",
    tri2: "三角加二",
    press1211: "1-2-1-1 全场紧逼",
    press221: "2-2-1 全场紧逼",
  };
  HV.COVERAGES = {
    drop: "沉退 Drop",
    hedge: "上提 Hedge",
    blitz: "包夹 Blitz",
    switch: "换防 Switch",
    ice: "逼底线 ICE",
    none: "无（联防/紧逼）",
  };

  function rimOf(court) {
    return court === "full" ? [50, 5.6] : [50, 11.3];
  }
  HV.rimOf = rimOf;

  function resolve(v) {
    if (Array.isArray(v)) return [Number(v[0]), Number(v[1])];
    const s = HV.SPOTS[v];
    if (!s) throw new Error("未知点位: " + v);
    return [s[0], s[1]];
  }

  /* ---------------- 防守算法 ---------------- */
  const ZONES = {
    zone23: {
      ids: ["X1", "X2", "X3", "X4", "X5"],
      base: [[38, 46], [62, 46], [24, 20], [76, 20], [50, 15]],
      k: [[0.42, 0.16], [0.42, 0.16], [0.3, 0.1], [0.3, 0.1], [0.22, 0.04]],
    },
    zone32: {
      ids: ["X1", "X2", "X3", "X4", "X5"],
      base: [[50, 55], [27, 44], [73, 44], [37, 18], [63, 18]],
      k: [[0.4, 0.15], [0.35, 0.14], [0.35, 0.14], [0.3, 0.08], [0.3, 0.08]],
    },
    zone131: {
      ids: ["X1", "X2", "X3", "X4", "X5"],
      base: [[50, 60], [20, 42], [80, 42], [50, 34], [50, 13]],
      k: [[0.45, 0.15], [0.3, 0.12], [0.3, 0.12], [0.3, 0.1], [0.85, 0.03]],
      trap: true,
    },
    box1: {
      ids: ["X1", "X3", "X4", "X5"],
      chasers: { X2: "2" },
      base: [[37, 42], [63, 42], [37, 16], [63, 16]],
      k: [[0.35, 0.12], [0.35, 0.12], [0.25, 0.06], [0.25, 0.06]],
    },
    tri2: {
      ids: ["X3", "X4", "X5"],
      chasers: { X1: "1", X2: "2" },
      base: [[50, 38], [35, 16], [65, 16]],
      k: [[0.35, 0.12], [0.25, 0.06], [0.25, 0.06]],
    },
  };
  HV.ZONES = ZONES;

  function onBallSpot(ball, rim, d = 5.5) {
    if (ball[1] < 0) return [ball[0] + (50 - ball[0]) * 0.1, 4];
    if (ball[0] > 100) return [94, ball[1]];
    if (ball[0] < 0) return [6, ball[1]];
    if (dist(ball, rim) < d + 1) return add(ball, [0, 1], 4);
    return add(ball, unit(ball, rim), d);
  }

  function manPositions(off, holder, rim, assign, helpScale, denyMode) {
    const pos = {};
    const ball = off[holder] || [50, 60];
    const helpPt = lerpP(ball, rim, 0.62);
    Object.keys(assign).forEach((d) => {
      const man = assign[d];
      const p = off[man];
      if (!p) return;
      if (man === holder) {
        pos[d] = onBallSpot(p, rim, 5.5);
        return;
      }
      const base = dist(p, rim) < 6 ? add(p, unit(p, ball), 3.5) : add(p, unit(p, rim), 4.8);
      const dBall = dist(p, ball);
      if (denyMode && dBall < 36) {
        pos[d] = add(lerpP(base, ball, 0.2), unit(p, rim), 1);
        return;
      }
      const h = clamp((dBall - 14) / 42, 0, 1) * helpScale;
      pos[d] = lerpP(base, helpPt, h);
    });
    return pos;
  }

  function defOf(assign, offId) {
    return Object.keys(assign).find((k) => assign[k] === offId);
  }

  function zonePositions(zone, off, holder, rim, scheme) {
    const pos = {};
    const ball = off[holder] || [50, 60];
    const bx = clamp(ball[0], 0, 100);
    const by = clamp(ball[1], 0, 100);
    zone.ids.forEach((d, i) => {
      const b = zone.base[i];
      const k = zone.k[i];
      pos[d] = clampPos([b[0] + (bx - 50) * k[0], b[1] + (by - 40) * k[1]]);
    });
    const chasers = zone.chasers || {};
    Object.keys(chasers).forEach((d) => {
      const man = chasers[d];
      const p = off[man];
      if (!p) return;
      pos[d] = man === holder ? onBallSpot(p, rim, 5) : add(lerpP(p, ball, 0.15), unit(p, rim), 3);
    });
    const chasedHolder = Object.values(chasers).includes(holder);
    if (!chasedHolder) {
      let best = null;
      let bestD = 1e9;
      zone.ids.forEach((d) => {
        const dd = dist(pos[d], ball);
        if (dd < bestD) {
          bestD = dd;
          best = d;
        }
      });
      if (best) {
        pos[best] = onBallSpot(ball, rim, 5);
        // 1-3-1 翼位包夹：第二近的防守人一起夹击
        if (zone.trap && ball[1] > 28 && Math.abs(ball[0] - 50) > 22) {
          let second = null;
          let sd = 1e9;
          zone.ids.forEach((d) => {
            if (d === best) return;
            const dd = dist(pos[d], ball);
            if (dd < sd) {
              sd = dd;
              second = d;
            }
          });
          if (second) {
            const v = unit(ball, rim);
            pos[best] = add(ball, rot(v, 38), 5.5);
            pos[second] = add(ball, rot(v, -48), 5.5);
          }
        }
      }
    }
    return pos;
  }

  function pressPositions(type, off, holder) {
    const ball = off[holder] || [50, 90];
    const ids = ["X1", "X2", "X3", "X4", "X5"];
    const base =
      type === "press1211"
        ? [[50, 92], [28, 79], [72, 79], [50, 62], [50, 26]]
        : [[38, 84], [62, 84], [27, 60], [73, 60], [50, 26]];
    const pos = {};
    ids.forEach((d, i) => {
      pos[d] = [base[i][0] + (clamp(ball[0], 0, 100) - 50) * 0.28, base[i][1] + (clamp(ball[1], 0, 100) - 85) * 0.25];
    });
    const sideline = ball[1] > 52 && ball[1] <= 100 && (ball[0] < 26 || ball[0] > 74);
    const nearestTo = (pt, pool) => {
      let best = pool[0];
      pool.forEach((d) => {
        if (dist(pos[d], pt) < dist(pos[best], pt)) best = d;
      });
      return best;
    };
    if (sideline) {
      const dir = ball[0] < 50 ? 1 : -1;
      const pool = ids.slice();
      const t1 = nearestTo(ball, pool);
      pool.splice(pool.indexOf(t1), 1);
      const t2 = nearestTo(ball, pool);
      pool.splice(pool.indexOf(t2), 1);
      pos[t1] = [ball[0] + dir * 5, ball[1] + 2];
      pos[t2] = [ball[0] + dir * 1.5, ball[1] - 5.5];
      const intercept = [ball[0] + dir * 6, ball[1] - 20];
      const i1 = nearestTo(intercept, pool);
      pool.splice(pool.indexOf(i1), 1);
      pos[i1] = intercept;
      const mid = [50 + dir * 4, ball[1] - 12];
      const i2 = nearestTo(mid, pool);
      pool.splice(pool.indexOf(i2), 1);
      pos[i2] = mid;
      pos[pool[0]] = [50 - dir * 8, 24];
    } else {
      const onBall = nearestTo(ball, ids);
      pos[onBall] = ball[1] > 100 ? [ball[0], 95] : add(ball, [0, -1], 5);
    }
    Object.keys(pos).forEach((k) => (pos[k] = clampPos(pos[k])));
    return pos;
  }

  function computeDefenseForSteps(raw, steps, rim) {
    const scheme = raw.def || "man";
    const cov = raw.cov || (scheme === "switch" ? "switch" : "drop");
    const offIds = Object.keys(steps[0].off);
    let assign = {};
    offIds.forEach((id) => (assign["X" + id] = id));
    let prevScreen = null;

    steps.forEach((s, i) => {
      const off = s.off;
      const holder = s.holder;
      let pos;
      if (ZONES[scheme]) {
        pos = zonePositions(ZONES[scheme], off, holder, rim, scheme);
        prevScreen = null;
      } else if (scheme === "press1211" || scheme === "press221") {
        const ball = off[holder] || [50, 50];
        if (ball[1] > 50) pos = pressPositions(scheme, off, holder);
        else pos = manPositions(off, holder, rim, assign, 0.55, false);
        prevScreen = null;
      } else {
        const helpScale = scheme === "packline" ? 0.95 : scheme === "deny" ? 0.15 : scheme === "retreat" ? 0.7 : 0.55;
        pos = manPositions(off, holder, rim, assign, helpScale, scheme === "deny");
        if (scheme === "retreat") {
          Object.keys(pos).forEach((d) => {
            const man = assign[d];
            if (man !== holder && off[man]) pos[d] = lerpP(pos[d], rim, 0.22);
          });
        }

        // ---- 掩护识别与挡拆防守策略 ----
        let screenNow = null;
        const hp = off[holder];
        (s.screens || []).forEach((sid) => {
          if (sid === holder || !off[sid] || !hp) return;
          if (dist(off[sid], hp) < 14 && !screenNow) screenNow = { sid, holder };
        });

        // 无球掩护换防
        if (cov === "switch" || scheme === "switch") {
          (s.screens || []).forEach((sid) => {
            if (!off[sid] || (screenNow && screenNow.sid === sid)) return;
            let mate = null;
            let md = 13;
            Object.keys(off).forEach((oid) => {
              if (oid === sid || oid === holder) return;
              const dd = dist(off[oid], off[sid]);
              if (dd < md) {
                md = dd;
                mate = oid;
              }
            });
            if (mate) {
              const a = defOf(assign, sid);
              const b = defOf(assign, mate);
              if (a && b) {
                assign[a] = mate;
                assign[b] = sid;
              }
            }
          });
          pos = manPositions(off, holder, rim, assign, helpScale, scheme === "deny");
        }

        if (screenNow && cov !== "none") {
          const sp = off[screenNow.sid];
          let Xh = defOf(assign, holder);
          let Xs = defOf(assign, screenNow.sid);
          const toRim = unit(hp, rim);
          if (cov === "drop") {
            pos[Xs] = lerpP(hp, rim, 0.45);
          } else if (cov === "hedge") {
            pos[Xs] = add(lerpP(hp, sp, 0.55), unit(rim, hp), 3.5);
            pos[Xh] = add(hp, rot(toRim, sp[0] > hp[0] ? -55 : 55), 5);
          } else if (cov === "blitz") {
            pos[Xh] = add(hp, rot(toRim, 42), 5);
            pos[Xs] = add(hp, rot(toRim, -42), 5);
          } else if (cov === "ice") {
            pos[Xh] = add(hp, unit(hp, sp), 4.5);
            pos[Xs] = [hp[0] + (hp[0] > 50 ? -1 : 1), Math.max(4, hp[1] - 9)];
          } else if (cov === "switch") {
            assign[Xh] = screenNow.sid;
            assign[Xs] = holder;
            pos[Xs] = onBallSpot(hp, rim, 5);
            pos[Xh] = add(sp, unit(sp, rim), 4);
          }
          prevScreen = { sid: screenNow.sid, holder, cov };
        } else if (prevScreen && prevScreen.holder === holder && off[prevScreen.sid] && hp) {
          const sp = off[prevScreen.sid];
          const Xs = defOf(assign, prevScreen.sid);
          const Xh = defOf(assign, holder);
          const c = prevScreen.cov;
          if (c === "drop") pos[Xs] = lerpP(lerpP(hp, sp, 0.5), rim, 0.3);
          else if (c === "hedge") pos[Xs] = add(lerpP(sp, hp, 0.25), unit(sp, rim), 3);
          else if (c === "blitz") {
            const toRim = unit(hp, rim);
            pos[Xh] = add(hp, rot(toRim, 42), 5);
            pos[Xs] = add(hp, rot(toRim, -42), 5);
          } else if (c === "ice") {
            pos[Xs] = [hp[0] + (50 - hp[0]) * 0.08, Math.max(3, hp[1] - 6.5)];
            pos[Xh] = add(hp, [hp[0] > 50 ? -1 : 1, 0.6], 4.5);
          }
          prevScreen = c === "blitz" ? prevScreen : null;
        } else {
          prevScreen = null;
        }
      }
      // 防守人对应关系（显示用）
      s.assign = Object.assign({}, assign);
      Object.keys(pos).forEach((k) => (pos[k] = round1(clampPos(pos[k]))));
      // 手动覆盖
      Object.keys(s.dv || {}).forEach((k) => {
        try {
          pos[k] = resolve(s.dv[k]);
        } catch (e) {}
      });
      s.def = pos;
    });
  }

  /* ---------------- 标准化 ---------------- */
  HV.normalizeTactic = function (raw) {
    const court = raw.court || "half";
    const rim = rimOf(court);
    const steps = [];
    let cur = {};
    let holder = "1";
    (raw.steps || []).forEach((rs, i) => {
      Object.keys(rs.p || {}).forEach((k) => {
        cur[String(k)] = resolve(rs.p[k]);
      });
      if (rs.b !== undefined && rs.b !== null && rs.b !== "") holder = String(rs.b);
      const off = {};
      Object.keys(cur).forEach((k) => (off[k] = cur[k].slice()));
      steps.push({
        title: rs.t || "步骤 " + (i + 1),
        desc: rs.d || "",
        dur: Number(rs.dur) || 1500,
        off,
        holder,
        screens: (rs.s || []).map(String),
        shooter: rs.sh !== undefined && rs.sh !== null && rs.sh !== "" ? String(rs.sh) : null,
        dv: rs.dv || {},
      });
    });
    if (!steps.length) {
      return Object.assign({}, raw, { court, rim, nsteps: [] });
    }
    computeDefenseForSteps(raw, steps, rim);

    steps.forEach((s, i) => {
      const nx = steps[i + 1];
      s.actions = {};
      Object.keys(s.off).forEach((id) => {
        const moved = nx && nx.off[id] && dist(s.off[id], nx.off[id]) > 3.5;
        let a;
        if (s.screens.includes(id)) a = "screen";
        else if (s.shooter === id) a = "shoot";
        else if (moved) a = id === s.holder && nx.holder === id ? "dribble" : "cut";
        else a = id === s.holder ? "hold" : "stay";
        s.actions[id] = a;
      });
      if (s.shooter && s.shooter === s.holder) s.ballAction = "shoot";
      else if (nx && nx.holder !== s.holder) s.ballAction = "pass";
      else if (nx && nx.off[s.holder] && dist(s.off[s.holder], nx.off[s.holder]) > 3.5) s.ballAction = "dribble";
      else s.ballAction = "hold";
      s.passTo = nx && nx.holder !== s.holder ? nx.holder : null;
    });

    const norm = Object.assign({}, raw, { court, rim, nsteps: steps });
    norm.signature = HV.computeSignature(norm);
    return norm;
  };

  /* 把“只写移动球员”的紧凑格式展开成每步完整坐标（编辑器使用） */
  HV.expandRaw = function (raw) {
    const out = JSON.parse(JSON.stringify(raw));
    let cur = {};
    let holder = "1";
    out.steps = (raw.steps || []).map((rs) => {
      Object.keys(rs.p || {}).forEach((k) => (cur[String(k)] = resolve(rs.p[k])));
      if (rs.b !== undefined && rs.b !== null && rs.b !== "") holder = String(rs.b);
      const p = {};
      Object.keys(cur).forEach((k) => (p[k] = round1(cur[k])));
      const dv = {};
      Object.keys(rs.dv || {}).forEach((k) => (dv[k] = resolve(rs.dv[k])));
      return {
        t: rs.t || "",
        d: rs.d || "",
        dur: rs.dur || 1500,
        p,
        b: holder,
        s: (rs.s || []).map(String),
        sh: rs.sh !== undefined && rs.sh !== null ? String(rs.sh) : null,
        dv,
      };
    });
    return out;
  };

  /* ---------------- 特征签名 ---------------- */
  HV.FEATURE_KEYS = ["tempo", "paint", "spread", "screen", "highpost", "weak", "ballmove"];
  HV.FEATURE_LABELS = {
    tempo: "节奏速度",
    paint: "禁区密度",
    spread: "外线空间",
    screen: "掩护/聚集",
    highpost: "高位活动",
    weak: "弱侧联动",
    ballmove: "球的转移",
  };

  function inPaint(p, court) {
    const fy = court === "full" ? 21 : 41;
    return p[0] > 33 && p[0] < 67 && p[1] < fy && p[1] > -1;
  }
  function inHighPost(p, court) {
    if (court === "full") return p[0] > 30 && p[0] < 70 && p[1] > 14 && p[1] < 26;
    return p[0] > 28 && p[0] < 72 && p[1] > 28 && p[1] < 50;
  }
  function stdX(pts) {
    if (!pts.length) return 0;
    const m = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    return Math.sqrt(pts.reduce((a, p) => a + (p[0] - m) ** 2, 0) / pts.length);
  }

  HV.computeSignature = function (norm) {
    const steps = norm.nsteps || [];
    const court = norm.court;
    const n = steps.length;
    if (!n) return { tempo: 0.5, paint: 0.5, spread: 0.5, screen: 0.5, highpost: 0.5, weak: 0.5, ballmove: 0.5 };
    const isDef = norm.category === "防守战术";
    const pick = (s) => (isDef ? s.def : s.off);
    let disp = 0, dispN = 0, weakDisp = 0, weakN = 0, paint = 0, spread = 0, hp = 0, screens = 0, passes = 0, traps = 0;
    steps.forEach((s, i) => {
      const pts = Object.values(pick(s));
      paint += pts.filter((p) => inPaint(p, court)).length / Math.max(pts.length, 1);
      spread += stdX(pts);
      hp += pts.filter((p) => inHighPost(p, court)).length / Math.max(pts.length, 1);
      screens += (s.screens || []).length;
      const ball = s.off[s.holder];
      if (ball) {
        const near = Object.values(s.def).filter((p) => dist(p, ball) < 7).length;
        if (near >= 2) traps += 1;
      }
      const nx = steps[i + 1];
      if (nx) {
        if (nx.holder !== s.holder) passes += 1;
        const cur = pick(s);
        const nxt = pick(nx);
        Object.keys(cur).forEach((id) => {
          if (!nxt[id]) return;
          const d = dist(cur[id], nxt[id]);
          disp += d;
          dispN += 1;
          if (ball && (cur[id][0] - 50) * (ball[0] - 50) < 0) {
            weakDisp += d;
            weakN += 1;
          }
        });
      }
    });
    const avgDisp = dispN ? disp / dispN : 0;
    const sig = {
      tempo: clamp(avgDisp / 18 + (court === "full" ? 0.32 : 0), 0, 1),
      paint: clamp(((paint / n) * 2.0), 0, 1),
      spread: clamp(spread / n / 30, 0, 1),
      screen: clamp(isDef ? traps / n * 1.4 + screens / n * 0.3 : screens / n / 0.9, 0, 1),
      highpost: clamp((hp / n) * 2.6, 0, 1),
      weak: clamp((weakN ? weakDisp / weakN : 0) / 14, 0, 1),
      ballmove: clamp(passes / Math.max(n - 1, 1) * 1.1, 0, 1),
    };
    Object.keys(sig).forEach((k) => (sig[k] = Math.round(sig[k] * 1000) / 1000));
    return sig;
  };

  const WEIGHTS = { tempo: 1.3, paint: 1.0, spread: 1.0, screen: 0.9, highpost: 0.9, weak: 0.7, ballmove: 0.8 };
  function featDist(a, b) {
    let s = 0, w = 0;
    HV.FEATURE_KEYS.forEach((k) => {
      s += WEIGHTS[k] * ((a[k] || 0) - (b[k] || 0)) ** 2;
      w += WEIGHTS[k];
    });
    return Math.sqrt(s / w);
  }
  HV.featDist = featDist;

  /* 视频特征与战术库匹配：签名相似度 + 分析师纠正过的样本（exemplars）相似度 */
  HV.matchTactics = function (features, normTactics, filterFn) {
    const results = [];
    normTactics.forEach((t) => {
      if (filterFn && !filterFn(t)) return;
      const dSig = featDist(features, t.signature);
      let score = clamp(1 - dSig / 0.55, 0, 1);
      let fromExemplar = false;
      (t.exemplars || []).forEach((ex) => {
        const sc = clamp(1 - featDist(features, ex) / 0.35, 0, 1) * 1.05;
        if (sc > score) {
          score = Math.min(sc, 1);
          fromExemplar = true;
        }
      });
      results.push({ id: t.id, code: t.code, name_zh: t.name_zh, category: t.category, score: Math.round(score * 1000) / 1000, fromExemplar });
    });
    results.sort((a, b) => b.score - a.score);
    return results;
  };
})();
