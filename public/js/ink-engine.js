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

function d2Quad(px, py, x0, y0, cx, cy, x1, y1, r) {
  // Fast bounding-box reject using the quadratic Bezier's convex hull (control triangle)
  const minX = (x0 < cx ? (x0 < x1 ? x0 : x1) : (cx < x1 ? cx : x1)) - r;
  if (px < minX) return Infinity;
  const maxX = (x0 > cx ? (x0 > x1 ? x0 : x1) : (cx > x1 ? cx : x1)) + r;
  if (px > maxX) return Infinity;
  const minY = (y0 < cy ? (y0 < y1 ? y0 : y1) : (cy < y1 ? cy : y1)) - r;
  if (py < minY) return Infinity;
  const maxY = (y0 > cy ? (y0 > y1 ? y0 : y1) : (cy > y1 ? cy : y1)) + r;
  if (py > maxY) return Infinity;

  // Approximate the quadratic Bezier with 4 chords (sub-pixel sagitta error for ink segments)
  let best = Infinity;
  let ax = x0;
  let ay = y0;
  for (let s = 1; s <= 4; s++) {
    const u = s * 0.25;
    const inv = 1 - u;
    const bx = inv * inv * x0 + 2 * inv * u * cx + u * u * x1;
    const by = inv * inv * y0 + 2 * inv * u * cy + u * u * y1;
    const d2 = d2Seg(px, py, ax, ay, bx, by);
    if (d2 < best) best = d2;
    ax = bx;
    ay = by;
  }
  return best;
}

function createContext(canvas, desynchronized) {
  if (!canvas || typeof canvas.getContext !== 'function') return null;
  if (desynchronized) {
    try {
      const ctx = canvas.getContext('2d', { desynchronized: true, alpha: true });
      if (ctx) return ctx;
    } catch (_) {
      // Fall back to standard transparent 2D context
    }
  }
  try {
    return canvas.getContext('2d', { alpha: true }) || canvas.getContext('2d');
  } catch (_) {
    return canvas.getContext('2d');
  }
}

export class InkEngine {
  constructor({ staticCanvas, activeCanvas, eraserIndicator, sceneCount = 5, config = {} }) {
    this.cfg = Object.assign({}, INK_CONFIG, config);
    this.staticCv = staticCanvas;
    this.activeCv = activeCanvas;
    this.eri = eraserIndicator;

    this.staticCtx = createContext(this.staticCv, false);
    this.activeCtx = createContext(this.activeCv, this.cfg.USE_DESYNCHRONIZED);
    this.contextLost = !this.staticCtx || !this.activeCtx;
    if (!this.contextLost) {
      this._setupCtx(this.staticCtx);
      this._setupCtx(this.activeCtx);
    }

    if (this.eri) {
      this.eri.style.width = this.eri.style.height = (this.cfg.ERASER_RADIUS * 2) + 'px';
    }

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
    this.activePointerType = null;
    this.penLastSeenAt = 0;
    this.cur = null;
    this.curStableCount = 0;
    this.activeDirtyRect = null;

    /* Pressure filtering state for active stroke */
    this.smoothP = this.cfg.DEFAULT_PRESSURE;
    this.lastW = this.cfg.MOUSE_WIDTH;
    this.lastEventTs = 0;
    this.hasRealPressure = false;

    /* Long-press eraser tracking */
    this.holdTm = null;
    this.holdSeq = 0;
    this.holdStartTime = 0;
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

    if (this.contextLost || !this.staticCtx || !this.activeCtx) {
      return;
    }

    this._setupCtx(this.staticCtx);
    this._setupCtx(this.activeCtx);

    this.curStableCount = 0;
    this.activeDirtyRect = null;
    this.renderStaticImmediate();
    if (this.cur && this.cur.p.length > 0) {
      this._drawLiveStrokeUpdate();
    }
  }

  _setupCtx(ctx) {
    if (!ctx) return;
    ctx.setTransform(this.K, 0, 0, this.K, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  _clearActive() {
    this.activeDirtyRect = null;
    if (this.contextLost || !this.activeCtx) return;
    this.activeCtx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);
  }

  _clearActiveDirty() {
    if (this.contextLost || !this.activeCtx) {
      this.activeDirtyRect = null;
      return;
    }
    const r = this.activeDirtyRect;
    if (!r) {
      this.activeCtx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);
      return;
    }
    this.activeCtx.clearRect(r.x, r.y, r.w, r.h);
    this.activeDirtyRect = null;
  }

  _setDirtyRectFromSegment(x0, y0, x1, y1, w) {
    const pad = w * 0.5 + 4;
    const minX = Math.max(0, Math.floor((x0 < x1 ? x0 : x1) - pad));
    const minY = Math.max(0, Math.floor((y0 < y1 ? y0 : y1) - pad));
    const maxX = Math.min(LOGICAL_W, Math.ceil((x0 > x1 ? x0 : x1) + pad));
    const maxY = Math.min(LOGICAL_H, Math.ceil((y0 > y1 ? y0 : y1) + pad));
    this.activeDirtyRect = { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
  }

  _setDirtyRectFromBBox(bbox) {
    const pad = 4;
    const minX = Math.max(0, Math.floor(bbox.minX - pad));
    const minY = Math.max(0, Math.floor(bbox.minY - pad));
    const maxX = Math.min(LOGICAL_W, Math.ceil(bbox.maxX + pad));
    const maxY = Math.min(LOGICAL_H, Math.ceil(bbox.maxY + pad));
    this.activeDirtyRect = { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
  }

  /* ---------- Low-latency unified stroke drawing ---------- */
  _drawDot(ctx, color, x, y, w) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.75, w * 0.5), 0, TAU);
    ctx.fill();
  }

  _drawLine(ctx, x0, y0, x1, y1, w) {
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }

  _drawQuad(ctx, x0, y0, cx, cy, x1, y1, w) {
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();
  }

  _canFlushToStatic() {
    if (this.contextLost || !this.staticCtx) return false;
    if (this.state !== STATE_DRAWING) return false;
    if (!this.cur || this.cur.p.length < 3) return false;
    if (this.activePointerType === 'touch' && performance.now() - this.gStart <= 180) {
      return false;
    }
    return true;
  }

  /*
   * Unified live renderer:
   * - Before flushing (<=2 pts, PEN_PENDING, or touch multi-finger window): renders the tiny
   *   active stroke on #ink-active using the exact same _renderStrokeToCtx geometry so #ink-static
   *   stays untouched (zero static redraw on 200ms long-press eraser or 2-finger gesture abort).
   * - Once confirmed writing (len >= 3): incrementally commits each stable segment (p0->m1 and
   *   interior midpoint quads) once onto #ink-static, and draws ONLY the single replaceable tail
   *   segment (m_last->p_last) on #ink-active with tight dirty-rect clearing.
   *   This guarantees bit-for-bit identical geometry between live preview and committed replay,
   *   zero tail lag, zero vertex overdraw, and O(1) cost per point and per pointerup.
   */
  _drawLiveStrokeUpdate() {
    if (!this.cur || this.contextLost || !this.activeCtx) return;
    const stroke = this.cur;
    const pts = stroke.p;
    const len = pts.length;
    if (!len) return;

    if (!this._canFlushToStatic()) {
      this._clearActiveDirty();
      this._renderStrokeToCtx(this.activeCtx, stroke);
      this._setDirtyRectFromBBox(stroke.bbox);
      return;
    }

    // Ensure no pending rAF static redraw will clobber incremental stable segments
    if (this.staticRedrawRaf) {
      this.renderStaticImmediate();
    }

    const sctx = this.staticCtx;
    sctx.strokeStyle = stroke.c;

    if (this.curStableCount < 2) {
      const p0 = pts[0];
      const p1 = pts[1];
      const m1x = (p0[0] + p1[0]) * 0.5;
      const m1y = (p0[1] + p1[1]) * 0.5;
      this._drawLine(sctx, p0[0], p0[1], m1x, m1y, (p0[2] + p1[2]) * 0.5);
      this.curStableCount = 2;
    }

    for (let i = this.curStableCount; i < len; i++) {
      const p0 = pts[i - 2];
      const p1 = pts[i - 1];
      const p2 = pts[i];
      const m1x = (p0[0] + p1[0]) * 0.5;
      const m1y = (p0[1] + p1[1]) * 0.5;
      const m2x = (p1[0] + p2[0]) * 0.5;
      const m2y = (p1[1] + p2[1]) * 0.5;
      this._drawQuad(sctx, m1x, m1y, p1[0], p1[1], m2x, m2y, p1[2]);
      this.curStableCount = i + 1;
    }

    // Replace only the local tail preview on #ink-active
    this._clearActiveDirty();
    const prev = pts[len - 2];
    const last = pts[len - 1];
    const mx = (prev[0] + last[0]) * 0.5;
    const my = (prev[1] + last[1]) * 0.5;
    const tailW = (prev[2] + last[2]) * 0.5;
    this.activeCtx.strokeStyle = stroke.c;
    this._drawLine(this.activeCtx, mx, my, last[0], last[1], tailW);
    this._setDirtyRectFromSegment(mx, my, last[0], last[1], tailW);
  }

  /*
   * Renders a single completed stroke onto `ctx` (used for short commits,
   * full static replay on undo/redo/erase/scene switch, and context recovery).
   */
  _renderStrokeToCtx(ctx, stroke) {
    if (!ctx) return;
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
      this._drawLine(ctx, p0[0], p0[1], p1[0], p1[1], (p0[2] + p1[2]) * 0.5);
      return;
    }

    // First half-segment: p0 -> mid(p0, p1)
    let m1x = (p0[0] + p1[0]) * 0.5;
    let m1y = (p0[1] + p1[1]) * 0.5;
    this._drawLine(ctx, p0[0], p0[1], m1x, m1y, (p0[2] + p1[2]) * 0.5);

    // Interior midpoint quadratic curves
    for (let i = 2; i < len; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const m2x = (prev[0] + curr[0]) * 0.5;
      const m2y = (prev[1] + curr[1]) * 0.5;
      this._drawQuad(ctx, m1x, m1y, prev[0], prev[1], m2x, m2y, prev[2]);
      m1x = m2x;
      m1y = m2y;
    }

    // Final half-segment: last mid -> last point
    const last = pts[len - 1];
    const prevLast = pts[len - 2];
    this._drawLine(ctx, m1x, m1y, last[0], last[1], (prevLast[2] + last[2]) * 0.5);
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
    if (this.contextLost || !this.staticCtx) return;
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
    if (!this.eri) return;
    this.eri.style.display = 'block';
    this.eri.style.left = x + 'px';
    this.eri.style.top = y + 'px';
  }

  _hideEri() {
    if (!this.eri) return;
    this.eri.style.display = 'none';
  }

  _clearHold() {
    this.holdSeq++;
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
    const p0 = pts[0];
    const p1 = pts[1];
    if (len === 2) {
      const r = erR + (p0[2] + p1[2]) * 0.25;
      return d2Seg(px, py, p0[0], p0[1], p1[0], p1[1]) <= r * r;
    }

    // Match the exact rendered midpoint quadratic Bezier geometry
    let m1x = (p0[0] + p1[0]) * 0.5;
    let m1y = (p0[1] + p1[1]) * 0.5;
    const r0 = erR + (p0[2] + p1[2]) * 0.25;
    if (d2Seg(px, py, p0[0], p0[1], m1x, m1y) <= r0 * r0) return true;

    for (let i = 2; i < len; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const m2x = (prev[0] + curr[0]) * 0.5;
      const m2y = (prev[1] + curr[1]) * 0.5;
      const rq = erR + prev[2] * 0.5;
      if (d2Quad(px, py, m1x, m1y, prev[0], prev[1], m2x, m2y, rq) <= rq * rq) {
        return true;
      }
      m1x = m2x;
      m1y = m2y;
    }

    const last = pts[len - 1];
    const prevLast = pts[len - 2];
    const rLast = erR + (prevLast[2] + last[2]) * 0.25;
    return d2Seg(px, py, m1x, m1y, last[0], last[1]) <= rLast * rLast;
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
    const stableCount = this.curStableCount;
    this.cur = null;
    this.curStableCount = 0;

    if (!stroke || !stroke.p.length) {
      this._clearActiveDirty();
      return;
    }
    const scObj = this._scene();
    scObj.strokes.push(stroke);
    scObj.undoStack.push({ type: 'add', stroke });
    scObj.redoStack.length = 0;

    if (this.contextLost || !this.staticCtx) {
      this.activeDirtyRect = null;
      return;
    }

    if (this.staticRedrawRaf) {
      // Pending full redraw already covers the newly pushed stroke
      this.renderStaticImmediate();
      this._clearActive();
      return;
    }

    const pts = stroke.p;
    const len = pts.length;
    if (stableCount === 0 || len < 3) {
      this._renderStrokeToCtx(this.staticCtx, stroke);
    } else {
      // Flush any remaining interior quads plus the single final tail segment (O(1) on pointerup)
      const sctx = this.staticCtx;
      sctx.strokeStyle = stroke.c;
      for (let i = stableCount; i < len; i++) {
        const p0 = pts[i - 2];
        const p1 = pts[i - 1];
        const p2 = pts[i];
        const m1x = (p0[0] + p1[0]) * 0.5;
        const m1y = (p0[1] + p1[1]) * 0.5;
        const m2x = (p1[0] + p2[0]) * 0.5;
        const m2y = (p1[1] + p2[1]) * 0.5;
        this._drawQuad(sctx, m1x, m1y, p1[0], p1[1], m2x, m2y, p1[2]);
      }
      const prevLast = pts[len - 2];
      const last = pts[len - 1];
      const mx = (prevLast[0] + last[0]) * 0.5;
      const my = (prevLast[1] + last[1]) * 0.5;
      this._drawLine(sctx, mx, my, last[0], last[1], (prevLast[2] + last[2]) * 0.5);
    }
    this._clearActiveDirty();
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
    this.activePointerType = null;
    this.cur = null;
    this.curStableCount = 0;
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
      if (!this.contextLost && this.staticCtx) {
        if (this.staticRedrawRaf) {
          this.renderStaticImmediate();
        } else {
          this._renderStrokeToCtx(this.staticCtx, tx.stroke);
        }
      }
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
      const hadStaticInk = this.curStableCount > 0;
      this.cur = null;
      this.curStableCount = 0;
      this._clearActive();
      if (hadStaticInk) this.renderStaticImmediate();
    }
    this.state = STATE_IDLE;
    this.pid = null;
    this.activePointerType = null;
  }

  _startHoldTimer(pointerId) {
    this._clearHold();
    const seq = ++this.holdSeq;
    this.holdPid = pointerId;
    this.holdStartTime = performance.now();
    this.holdTm = setTimeout(() => {
      this.holdTm = null;
      if (
        seq !== this.holdSeq ||
        this.state !== STATE_PEN_PENDING ||
        this.pid !== pointerId ||
        this.penPid !== pointerId ||
        document.hidden
      ) {
        return;
      }
      // Double-check elapsed time and movement thresholds to guard against timer/event race
      if (performance.now() - this.holdStartTime < this.cfg.HOLD_MS - 4) {
        return;
      }
      const disp = Math.hypot(this.holdLastP[0] - this.holdP0[0], this.holdLastP[1] - this.holdP0[1]);
      if (disp > this.cfg.HOLD_JIT || this.holdPath > this.cfg.HOLD_PATH) {
        this.state = STATE_DRAWING;
        this._drawLiveStrokeUpdate();
        return;
      }
      // Transition PEN_PENDING -> ERASING: discard ONLY active temporary stroke (no static redraw!)
      this.cur = null;
      this.curStableCount = 0;
      this._clearActiveDirty();
      this.state = STATE_ERASING;
      this.erRemoved = [];
      this.erLast = this.holdLastP;
      this._ersMove(this.holdLastP[0], this.holdLastP[1]);
    }, this.cfg.HOLD_MS);
  }

  _appendStrokePoint(x, y, w, drawLive = true) {
    const stroke = this.cur;
    const pts = stroke.p;
    const prev = pts[pts.length - 1];
    const d = Math.hypot(x - prev[0], y - prev[1]);
    if (d < this.cfg.MIN_POINT_DIST) return false;
    pts.push([x, y, w]);
    this._updateBBox(stroke.bbox, x, y, w);
    if (drawLive) this._drawLiveStrokeUpdate();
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
        if (this.pid !== null && this.activePointerType === 'touch') {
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
        if (this.activePointerType === 'touch') {
          this._abortTemporaryTouchStroke();
        } else {
          this.finalizeActiveInk();
        }
      }
      this.penPid = e.pointerId;
    } else if (this.pid !== null) {
      return;
    }

    this.pid = e.pointerId;
    this.activePointerType = e.pointerType;
    const [x, y] = this._toLogical(e);
    const hwEraser = e.pointerType === 'pen' && (e.buttons & 32) > 0;
    this._clearHold();

    if (hwEraser) {
      this.state = STATE_ERASING;
      this.cur = null;
      this.curStableCount = 0;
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
    this.curStableCount = 0;

    // Immediate visible circular ink dot on Active Canvas (never waits for rAF or 2nd sample)
    if (!this.contextLost && this.activeCtx) {
      this._drawDot(this.activeCtx, this.cur.c, x, y, w0);
      this._setDirtyRectFromBBox(this.cur.bbox);
    }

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
        const appended = this._appendStrokePoint(x, y, w);
        if (!appended && this.state === STATE_DRAWING && this.curStableCount === 0 && this._canFlushToStatic()) {
          this._drawLiveStrokeUpdate();
        }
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
    this.activePointerType = null;

    if (prevState === STATE_ERASING) {
      this._commitEraseTransaction();
    } else if (prevState === STATE_DRAWING || prevState === STATE_PEN_PENDING) {
      if (canceled && e.pointerType === 'touch') {
        const hadStaticInk = this.curStableCount > 0;
        this.cur = null;
        this.curStableCount = 0;
        this._clearActive();
        if (hadStaticInk) this.renderStaticImmediate();
      } else if (this.cur) {
        // Tail completion on pointerup: check if pointerup carries an unprocessed final position,
        // preserving lastValidW (NEVER overwrite with pointerup's zero pressure!)
        if (!canceled && typeof e.clientX === 'number' && typeof e.clientY === 'number') {
          const [ux, uy] = this._toLogical(e);
          this._appendStrokePoint(ux, uy, this.lastW, false);
        }
        this._commitActiveStroke();
      }
    }
    this._hideEri();
  }

  _handleContextLost = e => {
    e.preventDefault();
    this.contextLost = true;
    this.finalizeActiveInk();
  };

  _handleContextRestored = () => {
    this.staticCtx = createContext(this.staticCv, false);
    this.activeCtx = createContext(this.activeCv, this.cfg.USE_DESYNCHRONIZED);
    this.contextLost = !this.staticCtx || !this.activeCtx;
    if (!this.contextLost) {
      this._setupCtx(this.staticCtx);
      this._setupCtx(this.activeCtx);
    }
    if (this.contextLost) return;
    this._setupCtx(this.staticCtx);
    this._setupCtx(this.activeCtx);
    this.renderStaticImmediate();
    this._clearActive();
  };

  _bindEvents() {
    this._onGlobalPenMove = e => {
      if (e.pointerType === 'pen') this.penLastSeenAt = Date.now();
    };
    addEventListener('pointermove', this._onGlobalPenMove, true);

    this.staticCv.addEventListener('contextlost', this._handleContextLost);
    this.staticCv.addEventListener('contextrestored', this._handleContextRestored);
    this.activeCv.addEventListener('contextlost', this._handleContextLost);
    this.activeCv.addEventListener('contextrestored', this._handleContextRestored);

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
