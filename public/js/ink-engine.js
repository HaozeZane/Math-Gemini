/*
 * Low-latency dual-layer ink engine for Math-Gemini stage (1920x1080 logical space).
 * - Static Canvas (#ink-static): committed historical strokes
 * - Active Canvas (#ink-active): live incremental stroke preview (with optional desynchronized 2D)
 * - Explicit state machine: IDLE -> PEN_PENDING -> DRAWING / ERASING -> IDLE
 * - Short-stroke protection, pointerup tail completion, 200ms long-press eraser,
 *   midpoint quadratic Bezier smoothing, adaptive EMA pressure filter,
 *   bbox-accelerated erasing, and transaction-based undo/redo.
 */

const LOGICAL_W = 1920;
const LOGICAL_H = 1080;
const TAU = Math.PI * 2;

export const INK_CONFIG = {
  ERASER_RADIUS: 15,            // 30px diameter in 1920x1080 logical coords
  ERASER_SAMPLE_STEP: 5.25,     // Math.max(4, ERASER_RADIUS * 0.35)
  PEN_COLOR: '#15171C',
  MOUSE_WIDTH: 4.0,             // stable default width when no real stylus pressure
  MIN_PEN_WIDTH: 2.2,           // min logical pen width
  MAX_PEN_WIDTH: 5.5,           // max logical pen width
  DEFAULT_PRESSURE: 0.5,
  PRESSURE_EMA_TAU_MS: 18,      // time-constant for pressure EMA
  PRESSURE_EMA_FALLBACK: 0.35,  // fallback alpha when dt <= 0
  MAX_WIDTH_DELTA: 0.55,        // max width jump per segment
  MIN_POINT_DIST: 0.25,         // min logical px between recorded points
  HOLD_MS: 200,                 // stationary stylus hold to activate temporary eraser
  HOLD_JIT: 10,                 // max logical px displacement from origin during hold
  HOLD_PATH: 16,                // max accumulated logical path length during hold
  HOLD_STEP_NOISE: 0.45,        // ignore tiny sensor micro-jitter in hold path
  TAP_MS: 280,                  // multi-finger tap max duration
  TAP_MOVE: 24,                 // multi-finger tap max movement (CSS px)
  MAX_DPR: 2,                   // cap backing store DPR to avoid excessive GPU fill cost
  USE_DESYNCHRONIZED: false,     // request low-latency active canvas context when supported
  PALM_REJECT_WINDOW_MS: 600000 // stylus priority window (10 min)
};

const STATE_IDLE = 0;
const STATE_PEN_PENDING = 1;
const STATE_DRAWING = 2;
const STATE_ERASING = 3;

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function d2Seg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  if (!l2) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const u = clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
  const ex = px - (ax + u * dx);
  const ey = py - (ay + u * dy);
  return ex * ex + ey * ey;
}

function createContext(canvas, desynchronized) {
  if (desynchronized) {
    try {
      const ctx = canvas.getContext('2d', { desynchronized: true, alpha: true });
      if (ctx) return ctx;
    } catch (_) {
      // Fall back to standard 2D context
    }
  }
  return canvas.getContext('2d');
}

export class InkEngine {
  constructor({ staticCanvas, activeCanvas, eraserIndicator, sceneCount = 5, config = {} }) {
    this.cfg = Object.assign({}, INK_CONFIG, config);
    this.staticCv = staticCanvas;
    this.activeCv = activeCanvas;
    this.eri = eraserIndicator;

    this.staticCtx = createContext(this.staticCv, false);
    this.activeCtx = createContext(this.activeCv, this.cfg.USE_DESYNCHRONIZED);

    this.eri.style.width = this.eri.style.height = (this.cfg.ERASER_RADIUS * 2) + 'px';

    /* Per-scene stroke & transaction history */
    this.scenes = Array.from({ length: sceneCount }, () => ({
      strokes: [],
      undoStack: [],
      redoStack: []
    }));
    this.sceneIndex = 0;
    this.nextStrokeId = 1;

    /* Viewport / logical coordinate transform */
    this.ox = 0;
    this.oy = 0;
    this.scale = 1;
    this.K = 1;
    this.backingW = 0;
    this.backingH = 0;

    /* Input state machine */
    this.state = STATE_IDLE;
    this.pid = null;
    this.penPid = null;
    this.penLastSeenAt = 0;
    this.cur = null;

    /* Pressure filtering state for active stroke */
    this.smoothP = this.cfg.DEFAULT_PRESSURE;
    this.lastW = this.cfg.MOUSE_WIDTH;
    this.lastEventTs = 0;
    this.hasRealPressure = false;

    /* Long-press eraser tracking */
    this.holdTm = null;
    this.holdP0 = null;
    this.holdLastP = null;
    this.holdPath = 0;
    this.holdPid = null;

    /* Active erase transaction */
    this.erLast = null;
    this.erRemoved = [];

    /* Multi-touch gesture tracking (2-finger undo, 3-finger redo) */
    this.touches = new Map();
    this.gStart = 0;
    this.gMax = 0;
    this.gBad = false;

    /* rAF-batched static redraw flag */
    this.staticRedrawRaf = 0;

    this._bindEvents();
  }

  _scene() {
    return this.scenes[this.sceneIndex];
  }

  /* ---------- Coordinate & pressure helpers ---------- */
  _toLogical(e) {
    return [
      (e.clientX - this.ox) / this.scale,
      (e.clientY - this.oy) / this.scale
    ];
  }

  _initPressure(e) {
    const isPen = e.pointerType === 'pen';
    this.lastEventTs = e.timeStamp || performance.now();
    if (!isPen) {
      this.hasRealPressure = false;
      this.smoothP = this.cfg.DEFAULT_PRESSURE;
      this.lastW = this.cfg.MOUSE_WIDTH;
      return this.lastW;
    }
    const raw = typeof e.pressure === 'number' && e.pressure > 0 ? e.pressure : this.cfg.DEFAULT_PRESSURE;
    this.hasRealPressure = typeof e.pressure === 'number' && e.pressure > 0;
    this.smoothP = clamp(raw, 0, 1);
    this.lastW = this.cfg.MIN_PEN_WIDTH + (this.cfg.MAX_PEN_WIDTH - this.cfg.MIN_PEN_WIDTH) * this.smoothP;
    return this.lastW;
  }

  _nextWidth(e, isPen) {
    if (!isPen) return this.cfg.MOUSE_WIDTH;
    const ts = e.timeStamp || performance.now();
    const dt = Math.max(0, ts - this.lastEventTs);
    this.lastEventTs = ts;

    if (typeof e.pressure === 'number' && e.pressure > 0) {
      this.hasRealPressure = true;
      const alpha = dt > 0
        ? clamp(1 - Math.exp(-dt / this.cfg.PRESSURE_EMA_TAU_MS), 0.18, 0.55)
        : this.cfg.PRESSURE_EMA_FALLBACK;
      this.smoothP += (clamp(e.pressure, 0, 1) - this.smoothP) * alpha;
    } else if (!this.hasRealPressure) {
      return this.lastW;
    }

    const targetW = this.cfg.MIN_PEN_WIDTH + (this.cfg.MAX_PEN_WIDTH - this.cfg.MIN_PEN_WIDTH) * this.smoothP;
    const maxDelta = this.cfg.MAX_WIDTH_DELTA;
    const clampedW = clamp(targetW, this.lastW - maxDelta, this.lastW + maxDelta);
    this.lastW = clampedW;
    return clampedW;
  }

  /* ---------- Canvas sizing & DPR management ---------- */
  resize(ox, oy, scale) {
    this.ox = ox;
    this.oy = oy;
    this.scale = scale;

    const dpr = Math.min(window.devicePixelRatio || 1, this.cfg.MAX_DPR);
    const nextK = scale * dpr;
    const nextW = Math.max(1, Math.round(LOGICAL_W * nextK));
    const nextH = Math.max(1, Math.round(LOGICAL_H * nextK));

    if (nextW === this.backingW && nextH === this.backingH) {
      return;
    }

    this.K = nextK;
    this.backingW = nextW;
    this.backingH = nextH;

    this.staticCv.width = nextW;
    this.staticCv.height = nextH;
    this.activeCv.width = nextW;
    this.activeCv.height = nextH;

    this._setupCtx(this.staticCtx);
    this._setupCtx(this.activeCtx);

    this.renderStaticImmediate();
    if (this.cur && this.cur.p.length > 0) {
      this._renderStrokeToCtx(this.activeCtx, this.cur);
    }
  }

  _setupCtx(ctx) {
    ctx.setTransform(this.K, 0, 0, this.K, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  _clearActive() {
    this.activeCtx.setTransform(this.K, 0, 0, this.K, 0, 0);
    this.activeCtx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);
  }

  /* ---------- Low-latency incremental stroke drawing ---------- */
  _drawDot(ctx, color, x, y, w) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.75, w * 0.5), 0, TAU);
    ctx.fill();
  }

  _drawLine(ctx, color, x0, y0, x1, y1, w) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }

  _drawQuad(ctx, color, x0, y0, cx, cy, x1, y1, w) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();
  }

  /*
   * Incremental live draw on Active Canvas for the newly appended point at index `idx`.
   * Never clears the active canvas and never redraws previous segments.
   * Always extends ink all the way to the latest real pen tip (zero tail lag).
   */
  _drawIncrementalPoint(ctx, stroke, idx) {
    const pts = stroke.p;
    const p = pts[idx];
    if (idx === 0) {
      this._drawDot(ctx, stroke.c, p[0], p[1], p[2]);
      return;
    }
    if (idx === 1) {
      const p0 = pts[0];
      this._drawLine(ctx, stroke.c, p0[0], p0[1], p[0], p[1], (p0[2] + p[2]) * 0.5);
      return;
    }
    const p0 = pts[idx - 2];
    const p1 = pts[idx - 1];
    const m1x = (p0[0] + p1[0]) * 0.5;
    const m1y = (p0[1] + p1[1]) * 0.5;
    const m2x = (p1[0] + p[0]) * 0.5;
    const m2y = (p1[1] + p[1]) * 0.5;
    this._drawQuad(ctx, stroke.c, m1x, m1y, p1[0], p1[1], m2x, m2y, p1[2]);
    this._drawLine(ctx, stroke.c, m2x, m2y, p[0], p[1], (p1[2] + p[2]) * 0.5);
  }

  /*
   * Renders a single completed stroke onto `ctx` (used for incremental commit to Static Canvas
   * and full static replay on undo/redo/erase/scene switch).
   */
  _renderStrokeToCtx(ctx, stroke) {
    const pts = stroke.p;
    const len = pts.length;
    if (!len) return;
    const color = stroke.c;

    if (len === 1) {
      this._drawDot(ctx, color, pts[0][0], pts[0][1], pts[0][2]);
      return;
    }

    ctx.strokeStyle = color;
    const p0 = pts[0];
    const p1 = pts[1];

    if (len === 2) {
      this._drawLine(ctx, color, p0[0], p0[1], p1[0], p1[1], (p0[2] + p1[2]) * 0.5);
      return;
    }

    // First half-segment: p0 -> mid(p0, p1)
    let m1x = (p0[0] + p1[0]) * 0.5;
    let m1y = (p0[1] + p1[1]) * 0.5;
    this._drawLine(ctx, color, p0[0], p0[1], m1x, m1y, (p0[2] + p1[2]) * 0.5);

    // Interior midpoint quadratic curves
    for (let i = 2; i < len; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const m2x = (prev[0] + curr[0]) * 0.5;
      const m2y = (prev[1] + curr[1]) * 0.5;
      this._drawQuad(ctx, color, m1x, m1y, prev[0], prev[1], m2x, m2y, prev[2]);
      m1x = m2x;
      m1y = m2y;
    }

    // Final half-segment: last mid -> last point
    const last = pts[len - 1];
    const prevLast = pts[len - 2];
    this._drawLine(ctx, color, m1x, m1y, last[0], last[1], (prevLast[2] + last[2]) * 0.5);
  }

  _updateBBox(bbox, x, y, w) {
    const r = w * 0.5;
    if (x - r < bbox.minX) bbox.minX = x - r;
    if (y - r < bbox.minY) bbox.minY = y - r;
    if (x + r > bbox.maxX) bbox.maxX = x + r;
    if (y + r > bbox.maxY) bbox.maxY = y + r;
  }

  /* ---------- Static Canvas rendering ---------- */
  renderStaticImmediate() {
    if (this.staticRedrawRaf) {
      cancelAnimationFrame(this.staticRedrawRaf);
      this.staticRedrawRaf = 0;
    }
    const ctx = this.staticCtx;
    this._setupCtx(ctx);
    ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);
    const strokes = this._scene().strokes;
    for (let i = 0; i < strokes.length; i++) {
      this._renderStrokeToCtx(ctx, strokes[i]);
    }
  }

  scheduleStaticRedraw() {
    if (this.staticRedrawRaf) return;
    this.staticRedrawRaf = requestAnimationFrame(() => {
      this.staticRedrawRaf = 0;
      this.renderStaticImmediate();
    });
  }

  /* ---------- Eraser indicator & collision ---------- */
  _showEri(x, y) {
    this.eri.style.display = 'block';
    this.eri.style.left = x + 'px';
    this.eri.style.top = y + 'px';
  }

  _hideEri() {
    this.eri.style.display = 'none';
  }

  _clearHold() {
    if (this.holdTm) {
      clearTimeout(this.holdTm);
      this.holdTm = null;
    }
    this.holdPid = null;
  }

  _hitStroke(s, px, py) {
    const erR = this.cfg.ERASER_RADIUS;
    const bb = s.bbox;
    if (px < bb.minX - erR || px > bb.maxX + erR || py < bb.minY - erR || py > bb.maxY + erR) {
      return false;
    }
    const pts = s.p;
    const len = pts.length;
    if (!len) return false;
    if (len === 1) {
      const r = erR + pts[0][2] * 0.5;
      const dx = px - pts[0][0];
      const dy = py - pts[0][1];
      return dx * dx + dy * dy <= r * r;
    }
    for (let i = 1; i < len; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const r = erR + b[2] * 0.5;
      if (d2Seg(px, py, a[0], a[1], b[0], b[1]) <= r * r) return true;
    }
    return false;
  }

  _ersMove(x, y) {
    this._showEri(x, y);
    const scObj = this._scene();
    if (!scObj.strokes.length) {
      this.erLast = [x, y];
      return;
    }
    const a = this.erLast || [x, y];
    const dx = x - a[0];
    const dy = y - a[1];
    const d = Math.hypot(dx, dy);
    const n = Math.max(1, Math.ceil(d / this.cfg.ERASER_SAMPLE_STEP));
    let changed = false;

    for (let k = 1; k <= n; k++) {
      const u = k / n;
      const qx = a[0] + dx * u;
      const qy = a[1] + dy * u;
      const strokes = scObj.strokes;
      for (let i = strokes.length - 1; i >= 0; i--) {
        if (this._hitStroke(strokes[i], qx, qy)) {
          this.erRemoved.push({ stroke: strokes[i], index: i });
          strokes.splice(i, 1);
          changed = true;
        }
      }
      if (!strokes.length) break;
    }

    this.erLast = [x, y];
    if (changed) {
      this.scheduleStaticRedraw();
    }
  }

  /* ---------- Stroke & transaction commits ---------- */
  _commitActiveStroke() {
    const stroke = this.cur;
    this.cur = null;
    if (!stroke || !stroke.p.length) {
      this._clearActive();
      return;
    }
    const scObj = this._scene();
    scObj.strokes.push(stroke);
    scObj.undoStack.push({ type: 'add', stroke });
    scObj.redoStack.length = 0;

    // Incremental commit onto Static Canvas (no full history redraw!), then clear Active Canvas
    this._setupCtx(this.staticCtx);
    this._renderStrokeToCtx(this.staticCtx, stroke);
    this._clearActive();
  }

  _commitEraseTransaction() {
    if (this.erRemoved.length > 0) {
      const scObj = this._scene();
      scObj.undoStack.push({ type: 'remove', items: this.erRemoved });
      scObj.redoStack.length = 0;
    }
    this.erRemoved = [];
    this.erLast = null;
    this._hideEri();
  }

  /* ---------- Public API ---------- */
  setScene(idx) {
    if (idx === this.sceneIndex) return;
    this.finalizeActiveInk();
    this.sceneIndex = idx;
    this.renderStaticImmediate();
  }

  finalizeActiveInk() {
    this._clearHold();
    this._hideEri();
    if (this.state === STATE_ERASING) {
      this._commitEraseTransaction();
    } else if (this.state === STATE_DRAWING || this.state === STATE_PEN_PENDING) {
      this._commitActiveStroke();
    } else {
      this._clearActive();
    }
    this.state = STATE_IDLE;
    this.pid = null;
    this.penPid = null;
    this.cur = null;
    this.erLast = null;
    this.erRemoved = [];
    this.touches.clear();
    this.gMax = 0;
    this.gBad = false;
  }

  clearScene() {
    this.finalizeActiveInk();
    const scObj = this._scene();
    if (!scObj.strokes.length) return;
    scObj.undoStack.push({ type: 'clear', strokes: scObj.strokes });
    scObj.strokes = [];
    scObj.redoStack.length = 0;
    this.renderStaticImmediate();
  }

  undo() {
    const scObj = this._scene();
    if (!scObj.undoStack.length) return;
    const tx = scObj.undoStack.pop();
    scObj.redoStack.push(tx);

    if (tx.type === 'add') {
      const idx = scObj.strokes.lastIndexOf(tx.stroke);
      if (idx >= 0) scObj.strokes.splice(idx, 1);
      this.renderStaticImmediate();
    } else if (tx.type === 'remove') {
      // Re-insert in reverse removal order so indices match original positions
      for (let i = tx.items.length - 1; i >= 0; i--) {
        const { stroke, index } = tx.items[i];
        const pos = clamp(index, 0, scObj.strokes.length);
        scObj.strokes.splice(pos, 0, stroke);
      }
      this.renderStaticImmediate();
    } else if (tx.type === 'clear') {
      scObj.strokes = tx.strokes;
      this.renderStaticImmediate();
    }
  }

  redo() {
    const scObj = this._scene();
    if (!scObj.redoStack.length) return;
    const tx = scObj.redoStack.pop();
    scObj.undoStack.push(tx);

    if (tx.type === 'add') {
      scObj.strokes.push(tx.stroke);
      // Incremental draw for redo of a single added stroke
      this._setupCtx(this.staticCtx);
      this._renderStrokeToCtx(this.staticCtx, tx.stroke);
    } else if (tx.type === 'remove') {
      const removeIds = new Set(tx.items.map(it => it.stroke.id));
      scObj.strokes = scObj.strokes.filter(s => !removeIds.has(s.id));
      this.renderStaticImmediate();
    } else if (tx.type === 'clear') {
      scObj.strokes = [];
      this.renderStaticImmediate();
    }
  }

  /* ---------- Pointer & gesture event handling ---------- */
  _abortTemporaryTouchStroke() {
    this._clearHold();
    this._hideEri();
    if (this.state === STATE_ERASING) {
      // Restore strokes erased during an aborted touch
      const scObj = this._scene();
      for (let i = this.erRemoved.length - 1; i >= 0; i--) {
        const { stroke, index } = this.erRemoved[i];
        scObj.strokes.splice(clamp(index, 0, scObj.strokes.length), 0, stroke);
      }
      this.erRemoved = [];
      this.erLast = null;
      this.renderStaticImmediate();
    } else if (this.cur) {
      this.cur = null;
      this._clearActive();
    }
    this.state = STATE_IDLE;
    this.pid = null;
  }

  _startHoldTimer(pointerId) {
    this._clearHold();
    this.holdPid = pointerId;
    this.holdTm = setTimeout(() => {
      this.holdTm = null;
      if (this.state !== STATE_PEN_PENDING || this.pid !== pointerId || this.penPid !== pointerId) {
        return;
      }
      // Double-check movement thresholds to guard against timer/event race
      const disp = Math.hypot(this.holdLastP[0] - this.holdP0[0], this.holdLastP[1] - this.holdP0[1]);
      if (disp > this.cfg.HOLD_JIT || this.holdPath > this.cfg.HOLD_PATH) {
        this.state = STATE_DRAWING;
        return;
      }
      // Transition PEN_PENDING -> ERASING: discard ONLY active temporary stroke (no static redraw!)
      this.cur = null;
      this._clearActive();
      this.state = STATE_ERASING;
      this.erRemoved = [];
      this.erLast = this.holdLastP;
      this._ersMove(this.holdLastP[0], this.holdLastP[1]);
    }, this.cfg.HOLD_MS);
  }

  _appendStrokePoint(x, y, w) {
    const stroke = this.cur;
    const pts = stroke.p;
    const prev = pts[pts.length - 1];
    const d = Math.hypot(x - prev[0], y - prev[1]);
    if (d < this.cfg.MIN_POINT_DIST) return false;
    pts.push([x, y, w]);
    this._updateBBox(stroke.bbox, x, y, w);
    this._drawIncrementalPoint(this.activeCtx, stroke, pts.length - 1);
    return true;
  }

  _onPointerDown = e => {
    if (e.button > 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    const now = performance.now();
    try { this.activeCv.setPointerCapture(e.pointerId); } catch (_) { }

    if (e.pointerType === 'touch') {
      for (const [id, v] of this.touches) {
        if (now - v.t0 > 2000) this.touches.delete(id);
      }
      // Stylus is active -> ignore palm/finger touch without disrupting pen stroke
      if (this.penPid !== null) {
        this.gBad = true;
        return;
      }
      if (this.touches.size === 0) {
        this.gStart = now;
        this.gMax = 0;
        this.gBad = false;
      }
      this.touches.set(e.pointerId, { x0: e.clientX, y0: e.clientY, t0: now });
      this.gMax = Math.max(this.gMax, this.touches.size);
      if (this.touches.size > 3 || (this.touches.size >= 2 && now - this.gStart > 180)) {
        this.gBad = true;
      }
      if (this.touches.size >= 2) {
        if (this.pid !== null && this.penPid === null) {
          this._abortTemporaryTouchStroke();
        }
        return;
      }
      if (Date.now() - this.penLastSeenAt < this.cfg.PALM_REJECT_WINDOW_MS || this.pid !== null) {
        return;
      }
    } else if (e.pointerType === 'pen') {
      this.penLastSeenAt = Date.now();
      if (this.touches.size > 0) {
        this.touches.clear();
        this.gBad = true;
        this.gMax = 0;
      }
      if (this.pid !== null && this.pid !== e.pointerId) {
        this._abortTemporaryTouchStroke();
      }
      this.penPid = e.pointerId;
    } else if (this.pid !== null) {
      return;
    }

    this.pid = e.pointerId;
    const [x, y] = this._toLogical(e);
    const hwEraser = e.pointerType === 'pen' && (e.buttons & 32) > 0;
    this._clearHold();

    if (hwEraser) {
      this.state = STATE_ERASING;
      this.cur = null;
      this.erRemoved = [];
      this.erLast = [x, y];
      this._ersMove(x, y);
      return;
    }

    const isPen = e.pointerType === 'pen';
    const w0 = this._initPressure(e);
    const r0 = w0 * 0.5;
    this.cur = {
      id: this.nextStrokeId++,
      c: this.cfg.PEN_COLOR,
      pen: isPen,
      p: [[x, y, w0]],
      bbox: { minX: x - r0, minY: y - r0, maxX: x + r0, maxY: y + r0 }
    };

    // Immediate visible circular ink dot on Active Canvas (never waits for rAF or 2nd sample)
    this._setupCtx(this.activeCtx);
    this._drawDot(this.activeCtx, this.cur.c, x, y, w0);

    if (isPen) {
      this.state = STATE_PEN_PENDING;
      this.holdP0 = [x, y];
      this.holdLastP = [x, y];
      this.holdPath = 0;
      this._startHoldTimer(e.pointerId);
    } else {
      this.state = STATE_DRAWING;
    }
  };

  _onPointerMove = e => {
    if (e.pointerType === 'touch') {
      const rec = this.touches.get(e.pointerId);
      if (rec && (Math.hypot(e.clientX - rec.x0, e.clientY - rec.y0) > this.cfg.TAP_MOVE || performance.now() - this.gStart > this.cfg.TAP_MS)) {
        this.gBad = true;
      }
      if (e.pointerId !== this.pid) return;
    }
    if (e.pointerId !== this.pid) return;

    const ce = e.getCoalescedEvents && e.getCoalescedEvents();
    const evs = ce && ce.length ? ce : [e];

    for (let i = 0; i < evs.length; i++) {
      const ev = evs[i];
      const [x, y] = this._toLogical(ev);

      if (this.state === STATE_ERASING) {
        this._ersMove(x, y);
        continue;
      }

      if ((this.state === STATE_PEN_PENDING || this.state === STATE_DRAWING) && this.cur) {
        if (this.state === STATE_PEN_PENDING) {
          const stepD = Math.hypot(x - this.holdLastP[0], y - this.holdLastP[1]);
          if (stepD > this.cfg.HOLD_STEP_NOISE) {
            this.holdPath += stepD;
          }
          this.holdLastP = [x, y];
          const disp = Math.hypot(x - this.holdP0[0], y - this.holdP0[1]);
          if (disp > this.cfg.HOLD_JIT || this.holdPath > this.cfg.HOLD_PATH) {
            this._clearHold();
            this.state = STATE_DRAWING;
          }
        }

        const w = this._nextWidth(ev, this.cur.pen);
        this._appendStrokePoint(x, y, w);
      }
    }
  };

  _endPointer(e, canceled) {
    if (e.pointerType === 'touch') {
      const rec = this.touches.get(e.pointerId);
      if (rec) {
        if (canceled || Math.hypot(e.clientX - rec.x0, e.clientY - rec.y0) > this.cfg.TAP_MOVE) {
          this.gBad = true;
        }
        this.touches.delete(e.pointerId);
      }
      if (this.touches.size === 0 && this.gMax >= 2) {
        const ok = !canceled && !this.gBad && this.penPid === null && performance.now() - this.gStart <= this.cfg.TAP_MS;
        const m = this.gMax;
        this.gMax = 0;
        this.gBad = false;
        if (ok) {
          if (m === 2) this.undo();
          else if (m === 3) this.redo();
        }
      } else if (this.touches.size === 0) {
        this.gMax = 0;
        this.gBad = false;
      }
    }

    if (e.pointerId === this.penPid) {
      this.penPid = null;
    }

    if (e.pointerId !== this.pid || this.state === STATE_IDLE) {
      return;
    }

    const prevState = this.state;
    this._clearHold();
    this.state = STATE_IDLE;
    this.pid = null;

    if (prevState === STATE_ERASING) {
      this._commitEraseTransaction();
    } else if (prevState === STATE_DRAWING || prevState === STATE_PEN_PENDING) {
      if (canceled && e.pointerType === 'touch') {
        this.cur = null;
        this._clearActive();
      } else if (this.cur) {
        // Tail completion on pointerup: check if pointerup carries an unprocessed final position,
        // preserving lastValidW (NEVER overwrite with pointerup's zero pressure!)
        if (!canceled && typeof e.clientX === 'number' && typeof e.clientY === 'number') {
          const [ux, uy] = this._toLogical(e);
          this._appendStrokePoint(ux, uy, this.lastW);
        }
        this._commitActiveStroke();
      }
    }
    this._hideEri();
  }

  _bindEvents() {
    this._onGlobalPenMove = e => {
      if (e.pointerType === 'pen') this.penLastSeenAt = Date.now();
    };
    addEventListener('pointermove', this._onGlobalPenMove, true);

    this.activeCv.addEventListener('pointerdown', this._onPointerDown);
    this.activeCv.addEventListener('pointermove', this._onPointerMove);
    this.activeCv.addEventListener('pointerup', e => this._endPointer(e, false));
    this.activeCv.addEventListener('pointercancel', e => this._endPointer(e, true));
    this.activeCv.addEventListener('lostpointercapture', e => {
      if (e.pointerId === this.pid || this.touches.has(e.pointerId)) {
        this._endPointer(e, true);
      }
    });
    this.activeCv.addEventListener('pointerleave', () => {
      if (this.pid === null) this._hideEri();
    });

    addEventListener('blur', () => this.finalizeActiveInk());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.finalizeActiveInk();
    });
  }
}
