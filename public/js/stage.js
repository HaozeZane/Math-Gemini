import {
  PI, VX, VY0, V0, TL, T5, Y5,
  posX, posY, velY,
  SCENE_COUNT, MAX_SCENE, MAX, TITLES,
  clamp as cl,
  isMotionEnabled, getTimeMax, getPlaybackRate, getJumpTime, getActiveJumpIndex,
  formatSigned, getStepLabel, getStageActLabel, isPrevDisabled, isNextDisabled
} from '/js/shared-state.js';
import { SyncClient } from '/js/sync-client.js';
import { InkEngine, INK_CONFIG } from '/js/ink-engine.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const lerp = (a, b, k) => a + (b - a) * k;
const NS = 'http://www.w3.org/2000/svg';
const stage = $('#stage');

/* ---------- Configurable handwriting & sync parameters ---------- */
export const ERASER_RADIUS = INK_CONFIG.ERASER_RADIUS;
const MOTION_SYNC_MS = 120;

/* ---------- Authoritative presentation state ---------- */
let sc = 0, st = 0, t = 0, playing = false;
let ox = 0, oy = 0, scale = 1;
let startedAt = null;
let stateVersion = 0;
let lastMotionSyncAt = 0;

function ensureStarted() {
  if (!startedAt) startedAt = Date.now();
}

function buildStateSnapshot(bumpVersion = true) {
  if (bumpVersion) stateVersion++;
  const motionEnabled = isMotionEnabled(sc, st);
  return {
    sc,
    st,
    t: +cl(t, 0, getTimeMax(sc)).toFixed(6),
    playing: motionEnabled ? playing : false,
    motionEnabled,
    nextLabel: getStepLabel(sc, st),
    prevDisabled: isPrevDisabled(sc, st),
    nextDisabled: isNextDisabled(sc, st),
    startedAt,
    elapsedMs: startedAt ? Math.max(0, Date.now() - startedAt) : 0,
    version: stateVersion
  };
}

/* ---------- Camera & parameter targets ---------- */
const CAM = {
  cliff: { s: 64, cx: 1250, cy: 900 },
  full: { s: 6.8, cx: 740, cy: 830 },
  t1: { s: 84, cx: 1130, cy: 840 },
  t2: { s: 56, cx: 1240, cy: 840 },
  concl: { s: 6.1, cx: 810, cy: 855 }
};

const D = {
  s: 64, cx: 1250, cy: 900,
  wd: 0, dim: 0, ax: 0, r0: 0, so: 0,
  vv: 0, vc: 0, ga: 0, kv: 2.8,
  pf: 0, trl: 0,
  tg: 0, tgl: 0, gd: 0, aim: 0, cmp: 0, cmpl: 0,
  vax: 0, ta: 1200, tb: 880, tk: 5, tw: 1,
  th: 0, tv: 0, tsl: 0, tre: 0,
  lH: 0, lV: 0, la: 0, lb: 0, lc: 0,
  arc: 0, tdeg: 0
};

const LIN = { pf: 0.45, ax: 0.8, arc: 1.6, gd: 1.1, cmpl: 1.5 };
const P_KEYS = Object.keys(D);
const P = Object.assign({}, D, CAM.cliff);

let cachedGoalKey = '';
let cachedGoal = null;
function goal() {
  const key = `${sc}|${st}`;
  if (key === cachedGoalKey && cachedGoal) return cachedGoal;
  cachedGoalKey = key;
  const g = Object.assign({}, D, CAM.cliff);
  const a = sc, b = st, B = x => (x ? 1 : 0);

  if (a === 0) {
    Object.assign(g, {
      wd: 1, dim: 1, so: 1, tw: 1, tk: 5,
      tre: B(b >= 2), la: B(b >= 2), arc: B(b >= 2),
      tg: B(b >= 3), tgl: B(b >= 3)
    });
  } else if (a === 1) {
    Object.assign(g, {
      tw: 0, tk: 16, vax: 1,
      th: B(b >= 1), lH: B(b >= 1),
      tv: B(b >= 2), lV: B(b >= 2),
      tsl: B(b >= 3), tre: B(b >= 3),
      lb: B(b === 3), lc: B(b >= 4)
    });
  } else if (a === 2) {
    const c = b >= 2;
    Object.assign(g, {
      wd: B(c), dim: B(c), so: B(c), tw: B(c), tk: c ? 5 : 16,
      vax: B(!c), th: 1, tv: 1, tsl: 1, tre: 1,
      lH: B(!c), lV: B(!c), lc: B(!c), la: B(c),
      arc: B(b >= 1), tdeg: B(b >= 1)
    });
  } else if (a === 3) {
    const mo = b >= 5;
    Object.assign(g, mo ? CAM.full : {}, {
      wd: 1, dim: 1, so: 1, tw: 1, tk: 5,
      ax: B(b >= 1), r0: B(b >= 1 && b < 5),
      th: B(b < 5), tv: B(b < 5), tsl: B(b < 5), tre: B(b < 5), la: B(b < 5),
      pf: B(mo), vv: B(b >= 6), vc: B(b >= 6), ga: B(b >= 6), trl: 1
    });
  } else if (a === 4) {
    Object.assign(g, b < 2 ? CAM.t1 : CAM.t2, {
      wd: 1, dim: 1, so: 1, tw: 1, ax: 1,
      tg: B(b >= 1), tgl: B(b >= 1), gd: B(b >= 1), aim: B(b >= 1),
      trl: B(b >= 2), vv: B(b >= 2), pf: B(b >= 4),
      cmp: B(b >= 3), cmpl: B(b >= 3), kv: 3.2
    });
  } else {
    const m = b >= 1 && b < 4;
    Object.assign(g, CAM.concl, {
      wd: 1, dim: 1, so: 1, tw: 1, tk: 3.2, ax: 1, pf: 1, trl: 1,
      th: B(m), tv: B(m), tsl: B(m), tre: B(m),
      lc: B(b === 1), arc: B(b >= 2 && b < 4), tdeg: B(b >= 2),
      tg: B(b >= 4), cmpl: B(b === 4)
    });
  }

  cachedGoal = g;
  return g;
}

function stepParams(dt) {
  const g = goal();
  const kk = 1 - Math.exp(-dt * 6);
  const kc = 1 - Math.exp(-dt * 3.2);
  let moved = false;

  const ls = Math.log(P.s), lg = Math.log(g.s);
  const ns = Math.abs(lg - ls) < 0.0015 ? g.s : Math.exp(ls + (lg - ls) * kc);
  if (ns !== P.s) { P.s = ns; moved = true; }

  for (const k of ['cx', 'cy']) {
    const d = g[k] - P[k];
    const nv = Math.abs(d) < 0.3 ? g[k] : P[k] + d * kc;
    if (nv !== P[k]) { P[k] = nv; moved = true; }
  }

  for (let i = 0; i < P_KEYS.length; i++) {
    const k = P_KEYS[i];
    if (k === 's' || k === 'cx' || k === 'cy') continue;
    const d = g[k] - P[k];
    if (d === 0) continue;
    let nv;
    if (LIN[k]) {
      const step = LIN[k] * dt;
      nv = Math.abs(d) <= step ? g[k] : P[k] + Math.sign(d) * step;
    } else {
      nv = Math.abs(d) < 0.002 * Math.max(1, Math.abs(g[k])) ? g[k] : P[k] + d * kk;
    }
    if (nv !== P[k]) { P[k] = nv; moved = true; }
  }
  return moved;
}

function isConverged() {
  const g = goal();
  for (let i = 0; i < P_KEYS.length; i++) {
    const k = P_KEYS[i];
    if (P[k] !== g[k]) return false;
  }
  return true;
}

/* ---------- Math SVG ---------- */
const svg = $('#g');
function E(n, a, p) {
  const e = document.createElementNS(NS, n);
  for (const k in a) e.setAttribute(k, a[k]);
  (p || svg).appendChild(e);
  return e;
}

const MF = 'STIX Two Text,Cambria Math,Georgia,serif';
const iv = c => `<tspan font-style="italic">${c}</tspan>`;
const T = (p, c, s, o) => E('text', Object.assign({
  fill: c, 'font-size': s, 'font-family': MF,
  'paint-order': 'stroke', stroke: '#FCFCFB', 'stroke-width': 10,
  'stroke-linejoin': 'round', 'pointer-events': 'none'
}, o || {}), p);

const LYR = ['w', 'p', 'gd', 'tri', 'st', 'lb'].reduce((o, k) => (o[k] = E('g', {}), o), {});
const BL = '#1B4DDB', OR = '#F0650E', INK = '#15171C', GR = '#8A909A';

function mkArrow(p, col, w) {
  const l = E('path', { fill: 'none', stroke: col, 'stroke-width': w, 'stroke-linecap': 'round' }, p);
  const h = E('path', { fill: col, stroke: col, 'stroke-width': 1, 'stroke-linejoin': 'round' }, p);
  let lastKey = '';
  let lastOp = -1;
  return {
    set(x1, y1, x2, y2, opVal, hl) {
      const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy);
      if (L < 2 || opVal < 0.01) {
        if (lastOp !== 0) {
          l.style.opacity = h.style.opacity = 0;
          lastOp = 0;
        }
        return;
      }
      hl = Math.min(hl || 24, L * 0.6);
      const key = `${x1.toFixed(1)},${y1.toFixed(1)},${x2.toFixed(1)},${y2.toFixed(1)},${hl.toFixed(1)}`;
      if (key !== lastKey) {
        lastKey = key;
        const ux = dx / L, uy = dy / L;
        const bx = x2 - ux * hl, by = y2 - uy * hl;
        const nx = -uy * hl * 0.4, ny = ux * hl * 0.4;
        l.setAttribute('d', `M${x1} ${y1}L${bx} ${by}`);
        h.setAttribute('d', `M${x2} ${y2}L${bx + nx} ${by + ny}L${bx - nx} ${by - ny}Z`);
      }
      if (opVal !== lastOp) {
        lastOp = opVal;
        l.style.opacity = h.style.opacity = opVal;
      }
    }
  };
}

const op = (e, v) => {
  if (e._op !== v) {
    e._op = v;
    e.style.opacity = v;
  }
};

/* World */
const cliffF = E('polygon', { fill: 'url(#hatch)' }, LYR.w);
const cliffE = E('path', { fill: 'none', stroke: '#6B717B', 'stroke-width': 4, 'stroke-linejoin': 'round' }, LYR.w);
const ground = E('path', { fill: 'none', stroke: '#9BA1AB', 'stroke-width': 4 }, LYR.w);
const dimP = E('path', { fill: 'none', stroke: INK, 'stroke-width': 2.5 }, LYR.w);
const dimL = T(LYR.w, INK, 38, { 'text-anchor': 'end' });
dimL.textContent = '3.0 m';

const axX = mkArrow(LYR.w, GR, 2.5);
const axY = mkArrow(LYR.w, GR, 2.5);
const tickP = E('path', { fill: 'none', stroke: GR, 'stroke-width': 2.5 }, LYR.w);
const axXL = T(LYR.w, GR, 32, { 'text-anchor': 'end' });
const axYL = T(LYR.w, GR, 32);
const orgL = T(LYR.w, GR, 32, { 'text-anchor': 'end' });
axXL.innerHTML = iv('x') + ' (m)';
axYL.innerHTML = iv('y') + ' (m)';
orgL.innerHTML = iv('O');

const TKX = [], TKY = [];
for (let i = 0; i < 8; i++) {
  const a = T(LYR.w, GR, 24, { 'text-anchor': 'middle' });
  const b = T(LYR.w, GR, 24, { 'text-anchor': 'end' });
  a.textContent = (i + 1) * 25;
  b.textContent = (i + 1) * 20;
  TKX.push(a);
  TKY.push(b);
}
const r0L = T(LYR.w, INK, 40);
r0L.innerHTML = iv('r') + '(0) = ⟨0, 3⟩ m';

/* Paths */
const pathF = E('path', { fill: 'none', stroke: BL, 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-dasharray': '0.1 13', 'stroke-linejoin': 'round' }, LYR.p);
const trail = E('path', { fill: 'none', stroke: BL, 'stroke-width': 7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, LYR.p);

/* Guides + Target */
const aimL = E('path', { fill: 'none', stroke: GR, 'stroke-width': 3, 'stroke-dasharray': '10 10' }, LYR.gd);
const gdx = E('path', { fill: 'none', stroke: BL, 'stroke-width': 4, 'stroke-dasharray': '12 9' }, LYR.gd);
const gdy = E('path', { fill: 'none', stroke: OR, 'stroke-width': 4, 'stroke-dasharray': '12 9' }, LYR.gd);
const gxL = T(LYR.gd, BL, 40, { 'text-anchor': 'middle' });
const gyL = T(LYR.gd, OR, 40);
gxL.innerHTML = 'Δ' + iv('x') + ' = 5 m';
gyL.innerHTML = 'Δ' + iv('y') + ' = 3 m';

const cmpP = E('path', { fill: 'none', stroke: OR, 'stroke-width': 6, 'stroke-linecap': 'round' }, LYR.gd);
const tgR = E('circle', { fill: '#FCFCFB', 'fill-opacity': 0.85, stroke: OR, 'stroke-width': 5 }, LYR.gd);
const tgC = E('path', { stroke: OR, 'stroke-width': 4, 'stroke-linecap': 'round' }, LYR.gd);
const tgD = E('circle', { r: 4.5, fill: OR }, LYR.gd);
const tgL1 = T(LYR.gd, OR, 40);
const tgL2 = T(LYR.gd, OR, 38);
const stL = T(LYR.gd, BL, 38, { 'text-anchor': 'end' });
const gapL = T(LYR.gd, OR, 46, { 'font-weight': 700 });
tgL1.textContent = 'Target';
tgL2.textContent = '(5, 6)';
stL.textContent = '(5, 11.38)';
gapL.textContent = '≈ 5.38 m';

/* Velocity triangle */
const vaxP = E('path', { fill: 'none', stroke: GR, 'stroke-width': 2 }, LYR.tri);
const refL = E('path', { fill: 'none', stroke: GR, 'stroke-width': 3, 'stroke-dasharray': '9 9' }, LYR.tri);
const arcP = E('path', { fill: 'none', stroke: INK, 'stroke-width': 4, 'stroke-linecap': 'round' }, LYR.tri);
const aH = mkArrow(LYR.tri, BL, 6);
const aV = mkArrow(LYR.tri, OR, 6);
const aR = mkArrow(LYR.tri, INK, 7);
const raP = E('path', { fill: 'none', stroke: GR, 'stroke-width': 3 }, LYR.tri);
const lH = T(LYR.tri, BL, 44, { 'text-anchor': 'middle' });
const lV = E('g', { 'pointer-events': 'none' }, LYR.tri);
const lVRadHalo = E('path', {
  fill: 'none', stroke: '#FCFCFB', 'stroke-width': 10, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
}, lV);
const lV21 = T(lV, OR, 44, { x: 0, y: 0 });
lV21.textContent = '21';
const lV3 = T(lV, OR, 44, { x: 74, y: 0 });
lV3.textContent = '3';
const lVUnit = T(lV, OR, 44, { x: 112, y: 0 });
lVUnit.textContent = 'm/s';
// Painted AFTER text halos so lV3's white stroke can never clip the radical bar
const lVRad = E('path', {
  fill: 'none', stroke: OR, 'stroke-width': 2.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
}, lV);

function layoutLV() {
  let w21 = 46;
  let w3 = 24;
  try {
    const m21 = lV21.getComputedTextLength();
    const m3 = lV3.getComputedTextLength();
    if (m21 > 20) w21 = m21;
    if (m3 > 10) w3 = m3;
  } catch (_) {}
  const rx = w21 + 4;
  const barX0 = rx + 22;
  const x3 = barX0 + 5;
  const barX1 = x3 + w3 + 5;
  const d = `M${rx.toFixed(1)} -13 L${(rx + 5).toFixed(1)} -16 L${(rx + 12).toFixed(1)} 0 L${barX0.toFixed(1)} -37 L${barX1.toFixed(1)} -37`;
  lVRadHalo.setAttribute('d', d);
  lVRad.setAttribute('d', d);
  lV3.setAttribute('x', x3.toFixed(1));
  lVUnit.setAttribute('x', (barX1 + 10).toFixed(1));
}
layoutLV();
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(layoutLV).catch(() => {});
}
const lA = T(LYR.tri, INK, 44, { 'text-anchor': 'end' });
const lB = T(LYR.tri, INK, 44, { 'text-anchor': 'end' });
const lC = T(LYR.tri, INK, 44, { 'text-anchor': 'end' });
const thA = T(LYR.tri, INK, 46, { 'text-anchor': 'middle' });
const thB = T(LYR.tri, INK, 46);
lH.textContent = '21 m/s';
lA.innerHTML = iv('v') + '(0)';
lB.innerHTML = '|' + iv('v') + '(0)| = ?';
lC.innerHTML = '|' + iv('v') + '(0)| = 42 m/s';
thA.innerHTML = iv('θ');
thB.innerHTML = iv('θ') + ' = 60°';

/* Stone + live vectors */
const aVV = mkArrow(LYR.st, INK, 6);
const aVX = mkArrow(LYR.st, BL, 5);
const aVY = mkArrow(LYR.st, OR, 5);
const aG = mkArrow(LYR.st, GR, 4);
const vcl = E('path', { fill: 'none', stroke: GR, 'stroke-width': 2, 'stroke-dasharray': '6 7' }, LYR.st);
const gL = T(LYR.st, GR, 32, { 'text-anchor': 'end' });
gL.innerHTML = iv('a');
const stone = E('circle', { fill: BL, stroke: '#fff', 'stroke-width': 4 }, LYR.st);

let lastPfKey = '';
let lastTrailKey = '';

function draw() {
  const s = P.s, cx = P.cx, cy = P.cy;
  const wx = x => cx + s * x;
  const wy = y => cy - s * y;
  const yG = wy(0), x0 = wx(-3.5), x1 = wx(0), yT = wy(3);

  /* Cliff + ground */
  cliffF.setAttribute('points', `${x0},${yT} ${x1},${yT} ${x1},${yG} ${x0},${yG}`);
  cliffE.setAttribute('d', `M${x0} ${yG}V${yT}H${x1}V${yG}`);
  ground.setAttribute('d', `M${x0} ${yG}H1980`);
  op(cliffF, P.wd);
  op(cliffE, P.wd);
  op(ground, P.wd);

  const dO = P.wd * P.dim * cl((s - 30) / 20, 0, 1);
  const dx_ = wx(-0.7);
  dimP.setAttribute('d', `M${dx_} ${yG}V${yT}M${dx_ - 9} ${yG}H${dx_ + 9}M${dx_ - 9} ${yT}H${dx_ + 9}`);
  op(dimP, dO);
  dimL.setAttribute('x', dx_ - 16);
  dimL.setAttribute('y', (yG + yT) / 2 + 13);
  op(dimL, dO);

  /* Axes (in Scene 06 Conclusion, cap y-axis top at y=360 so closing line sits cleanly above) */
  const yTop = sc === 5 ? 360 : 170;
  const xe = (1860 - cx) / s;
  const ye = (cy - yTop) / s;
  const A = P.ax;
  axX.set(wx(0), yG, wx(xe * A), yG, A > 0.02 ? P.wd : 0, 20);
  axY.set(wx(0), yG, wx(0), wy(ye * A), A > 0.02 ? P.wd : 0, 20);
  const axLabOp = P.wd * cl(A * 3 - 2, 0, 1);
  axXL.setAttribute('x', 1884);
  axXL.setAttribute('y', yG - 18);
  op(axXL, axLabOp);
  axYL.setAttribute('x', wx(0) + 18);
  axYL.setAttribute('y', yTop - 10);
  op(axYL, axLabOp);
  orgL.setAttribute('x', wx(0) - 18);
  orgL.setAttribute('y', yG + 36);
  op(orgL, axLabOp);

  const to = cl((22 - s) / 8, 0, 1) * cl(A * 3 - 2, 0, 1) * P.wd;
  let td = '';
  const yTickMin = sc === 5 ? 390 : 200;
  for (let i = 0; i < 8; i++) {
    const tx_ = wx((i + 1) * 25);
    const ty_ = wy((i + 1) * 20);
    if (to > 0.01 && tx_ < 1830) {
      td += `M${tx_} ${yG - 7}V${yG + 7}`;
      TKX[i].setAttribute('x', tx_);
      TKX[i].setAttribute('y', yG + 38);
      op(TKX[i], to);
    } else {
      op(TKX[i], 0);
    }
    if (to > 0.01 && ty_ > yTickMin) {
      td += `M${wx(0) - 7} ${ty_}H${wx(0) + 7}`;
      TKY[i].setAttribute('x', wx(0) - 16);
      TKY[i].setAttribute('y', ty_ + 8);
      op(TKY[i], to);
    } else {
      op(TKY[i], 0);
    }
  }
  tickP.setAttribute('d', td);
  op(tickP, to);

  r0L.setAttribute('x', wx(0) + 28);
  r0L.setAttribute('y', wy(3) + 66);
  op(r0L, P.r0 * cl((s - 30) / 20, 0, 1));

  /* Full parabola + live trail */
  if (P.pf > 0.001) {
    const pfKey = `${s.toFixed(3)}|${cx.toFixed(1)}|${cy.toFixed(1)}|${P.pf.toFixed(4)}`;
    if (pfKey !== lastPfKey) {
      lastPfKey = pfKey;
      const n = Math.max(2, Math.ceil(P.pf * TL * 40));
      let d = '';
      for (let i = 0; i <= n; i++) {
        const q = P.pf * TL * i / n;
        d += (i ? 'L' : 'M') + wx(posX(q)).toFixed(1) + ' ' + wy(posY(q)).toFixed(1);
      }
      pathF.setAttribute('d', d);
    }
    op(pathF, 0.6);
  } else {
    op(pathF, 0);
  }

  if (P.trl > 0.01 && t > 0.001) {
    const trKey = `${s.toFixed(3)}|${cx.toFixed(1)}|${cy.toFixed(1)}|${t.toFixed(5)}`;
    if (trKey !== lastTrailKey) {
      lastTrailKey = trKey;
      const n = Math.max(2, Math.ceil(t * 120));
      let d = '';
      for (let i = 0; i <= n; i++) {
        const q = t * i / n;
        d += (i ? 'L' : 'M') + wx(posX(q)).toFixed(1) + ' ' + wy(posY(q)).toFixed(1);
      }
      trail.setAttribute('d', d);
    }
    op(trail, P.trl);
  } else {
    op(trail, 0);
  }

  /* Target + guides */
  const tx = wx(5), ty = wy(6);
  const compact = s < 20;
  const rr = compact ? 5.5 : cl(7 + s * 0.14, 9, 18);
  const armOut = compact ? 4 : 9;
  const armIn = compact ? 2 : 6;
  tgR.setAttribute('cx', tx);
  tgR.setAttribute('cy', ty);
  tgR.setAttribute('r', rr);
  tgR.setAttribute('stroke-width', compact ? 2.6 : 5);
  tgD.setAttribute('cx', tx);
  tgD.setAttribute('cy', ty);
  tgD.setAttribute('r', compact ? 2 : 4.5);
  tgC.setAttribute('stroke-width', compact ? 2.2 : 4);
  tgC.setAttribute('d', `M${tx - rr - armOut} ${ty}H${tx - rr + armIn}M${tx + rr - armIn} ${ty}H${tx + rr + armOut}M${tx} ${ty - rr - armOut}V${ty - rr + armIn}M${tx} ${ty + rr - armIn}V${ty + rr + armOut}`);
  op(tgR, P.tg);
  op(tgD, P.tg);
  op(tgC, P.tg);

  const lo = cl((s - 30) / 20, 0, 1);
  tgL1.setAttribute('x', tx + rr + 18);
  tgL1.setAttribute('y', ty + 4);
  tgL2.setAttribute('x', tx + rr + 18);
  tgL2.setAttribute('y', ty + 46);
  op(tgL1, P.tg * P.tgl * lo);
  op(tgL2, P.tg * P.cmp * lo);

  const lx = wx(0), ly = wy(3);
  const gx = cl(P.gd * 2, 0, 1), gy = cl(P.gd * 2 - 1, 0, 1);
  aimL.setAttribute('d', `M${lx} ${ly}L${lerp(lx, tx, P.aim)} ${lerp(ly, ty, P.aim)}`);
  op(aimL, 0.7 * P.aim);
  gdx.setAttribute('d', `M${lx} ${ly}H${lerp(lx, tx, gx)}`);
  op(gdx, gx > 0.01 ? 1 : 0);
  gdy.setAttribute('d', `M${tx} ${ly}V${lerp(ly, ty, gy)}`);
  op(gdy, gy > 0.01 ? 1 : 0);
  gxL.setAttribute('x', (lx + tx) / 2);
  gxL.setAttribute('y', ly + 50);
  op(gxL, cl(P.gd * 3 - 0.5, 0, 1));
  gyL.setAttribute('x', tx + 22);
  gyL.setAttribute('y', (ly + ty) / 2 + 13);
  op(gyL, cl(P.gd * 3 - 1.7, 0, 1));

  /* Stone */
  const sx = wx(posX(t)), sy = wy(posY(t)), R = s < 20 ? 11 : 14;
  stone.setAttribute('cx', sx);
  stone.setAttribute('cy', sy);
  stone.setAttribute('r', R);
  op(stone, P.so);

  /* Comparison */
  const by = wy(Y5), cy1 = ty - (ty - by) * P.cmpl;
  const capW = compact ? 5.5 : 16;
  cmpP.setAttribute('stroke-width', compact ? 2.6 : 6);
  cmpP.setAttribute('d', `M${tx} ${ty - rr}V${Math.min(ty - rr, cy1)}M${tx - capW} ${by}H${tx + capW}`);
  op(cmpP, P.cmpl > 0.01 && (Math.abs(t - T5) < 1e-4 || sc === 5) ? 1 : 0);
  stL.setAttribute('x', tx - R - 16);
  stL.setAttribute('y', by + 12);
  op(stL, P.cmp * (Math.abs(t - T5) < 1e-4 ? 1 : 0) * cl(P.cmpl * 3 - 1, 0, 1));
  gapL.setAttribute('x', tx + 26);
  gapL.setAttribute('y', (ty + by) / 2 + 16);
  op(gapL, cl(P.cmpl * 3 - 1.6, 0, 1) * P.cmp);

  /* Live velocity vectors */
  const vyv = velY(t), kv = P.kv;
  aVV.set(sx, sy, sx + VX * kv, sy - vyv * kv, P.vv, 22);
  aVX.set(sx, sy, sx + VX * kv, sy, P.vc, 18);
  aVY.set(sx, sy, sx, sy - vyv * kv, P.vc, 18);
  vcl.setAttribute('d', `M${sx + VX * kv} ${sy}V${sy - vyv * kv}H${sx}`);
  op(vcl, P.vc * 0.8);
  aG.set(sx - 40, sy, sx - 40, sy + 10 * kv, P.ga, 16);
  gL.setAttribute('x', sx - 52);
  gL.setAttribute('y', sy + 10 * kv * 0.6 + 10);
  op(gL, P.ga);

  /* Velocity triangle */
  const k = P.tk;
  const Ax = lerp(P.ta, wx(0), P.tw);
  const Ay = lerp(P.tb, wy(3), P.tw);
  const hx = VX * k, hy = VY0 * k;
  const hl = cl(k * 1.6 + 8, 14, 30);

  vaxP.setAttribute('d', `M${Ax - 34} ${Ay}H${Ax + hx + 150}M${Ax} ${Ay + 34}V${Ay - hy - 70}`);
  op(vaxP, P.vax);
  aH.set(Ax, Ay, Ax + hx * P.th, Ay, 1, hl);
  aV.set(Ax + P.tsl * hx, Ay, Ax + P.tsl * hx, Ay - hy * P.tv, 1, hl);
  aR.set(Ax, Ay, Ax + hx * P.tre, Ay - hy * P.tre, 1, hl + 4);

  const ra = cl(k * 9.24, 28, 160);
  const m = cl(k * 1.4, 12, 26);
  const ra_ = P.th * P.tv * P.tsl;
  raP.setAttribute('d', `M${Ax + hx - m} ${Ay}V${Ay - m}H${Ax + hx}`);
  op(raP, ra_ > 0.95 ? 1 : ra_ * ra_ * ra_);

  refL.setAttribute('d', `M${Ax} ${Ay}H${Ax + V0 * k * 0.72}`);
  op(refL, P.arc * (1 - P.th));

  const sw = P.arc * 60 * PI / 180;
  let ad = '';
  if (sw > 0.01) {
    const n = Math.ceil(sw / 0.05) + 1;
    for (let i = 0; i <= n; i++) {
      const q = sw * i / n;
      ad += (i ? 'L' : 'M') + (Ax + ra * Math.cos(q)).toFixed(1) + ' ' + (Ay - ra * Math.sin(q)).toFixed(1);
    }
  }
  arcP.setAttribute('d', ad);
  op(arcP, cl(P.arc * 4, 0, 1));

  const big = cl((k - 5) / 11, 0, 1);
  const mid = PI / 6;
  lH.setAttribute('x', Ax + hx / 2);
  lH.setAttribute('y', Ay + 54);
  op(lH, P.th * P.lH);
  lV.setAttribute('transform', `translate(${(Ax + P.tsl * hx + 26).toFixed(1)},${(Ay - hy * P.tv / 2 + 14).toFixed(1)})`);
  op(lV, cl(P.tv * 2 - 1, 0, 1) * P.lV);

  const mx = Ax + hx * P.tre / 2, my = Ay - hy * P.tre / 2;
  const nxl = -hy / V0, nyl = -hx / V0, off = 34;
  for (const L of [lA, lB]) {
    L.setAttribute('x', mx + nxl * off);
    L.setAttribute('y', my + nyl * off + 10);
  }
  if (sc === 5) {
    lC.setAttribute('text-anchor', 'start');
    lC.setAttribute('font-size', 34);
    lC.setAttribute('x', Ax + hx + 20);
    lC.setAttribute('y', Ay - hy * 0.52);
  } else {
    lC.setAttribute('text-anchor', 'end');
    lC.setAttribute('font-size', 44);
    lC.setAttribute('x', mx + nxl * off);
    lC.setAttribute('y', my + nyl * off + 10);
  }
  const re = cl(P.tre * 2 - 1, 0, 1);
  op(lA, re * P.la);
  op(lB, re * P.lb);
  op(lC, re * P.lc);

  thA.setAttribute('x', Ax + (ra + 26) * Math.cos(mid));
  thA.setAttribute('y', Ay - (ra + 26) * Math.sin(mid) + 14);
  op(thA, cl(P.arc * 3 - 1.4, 0, 1) * (1 - P.tdeg));

  if (sc === 5) {
    thB.setAttribute('font-size', 36);
    thB.setAttribute('x', Ax + hx + 20);
    thB.setAttribute('y', Ay - hy * 0.22);
  } else {
    thB.setAttribute('font-size', 46);
    thB.setAttribute('x', lerp(Ax + 16, Ax + (ra + 18) * Math.cos(mid), big));
    thB.setAttribute('y', lerp(Ay + 56, Ay - (ra + 18) * Math.sin(mid) + 14, big));
  }
  op(thB, cl(P.arc * 3 - 1.4, 0, 1) * P.tdeg);
}

/* ---------- Cached DOM refs & HUD readout ---------- */
const elTitle = $('#title');
const elEqs = $('#eqs');
const elQs = $('#qs');
const elRd = $('#rd');
const elAct = $('#act');
const elPrev = $('[data-k=prev]');
const elNext = $('[data-k=next]');
const elPl = $('#pl');
const elCtl = $('#ctl');
const elChips = $('#chips');
const elSl = $('#sl');
const dotEls = $$('#dots i');
const chipBtns = $$('#chips button');
const vis = $$('[data-v]').map(e => [
  e,
  e.dataset.v.split(';').map(x => {
    const [a, r] = x.split(':');
    const [lo, hi] = r.split('-');
    return [+a, +lo, +hi];
  })
]);

let lastRd = '';
let lastSliderT = -1;
let lastSliderMax = -1;
let drag = false;

function hud() {
  let h = '';
  if (sc === 3) {
    h = `<div><em>t</em> = ${formatSigned(t, 2)} s</div>`
      + `<div><em>r</em> = ⟨<span class="b">${formatSigned(posX(t), 2)}</span>, <span class="o">${formatSigned(posY(t), 2)}</span>⟩ m</div>`
      + `<div class="b" style="font-size:.8em"><em>v</em><sub><em>x</em></sub> = ${formatSigned(VX, 1)} m/s</div>`
      + `<div class="o" style="font-size:.8em"><em>v</em><sub><em>y</em></sub> = ${formatSigned(velY(t), 1)} m/s</div>`;
  } else if (sc === 4) {
    const statusText = playing ? 'slow motion' : (t >= T5 - 1e-5 ? 'paused at x = 5 m' : 'paused');
    h = `<div><em>t</em> = ${formatSigned(t, 3)} s</div>`
      + `<div class="b"><em>x</em> = ${formatSigned(posX(t), 2)} m</div>`
      + `<small>${statusText}</small>`;
  } else if (sc === 5) {
    h = `<div><em>t</em> = ${formatSigned(t, 2)} s</div>`;
  }

  if (h !== lastRd) {
    lastRd = h;
    elRd.innerHTML = h;
  }

  const tm = getTimeMax(sc);
  if (!drag) {
    if (tm !== lastSliderMax) {
      lastSliderMax = tm;
      elSl.max = String(tm);
    }
    if (t !== lastSliderT) {
      lastSliderT = t;
      elSl.value = String(t);
    }
  }

  if (isMotionEnabled(sc, st)) {
    const activeChip = getActiveJumpIndex(sc, t);
    for (let i = 0; i < chipBtns.length; i++) {
      chipBtns[i].classList.toggle('on', i === activeChip);
    }
  }
}

/* ---------- On-demand animation loop ---------- */
let lastTs = 0;
let rafId = 0;
let mathDirty = true;

function wakeMath() {
  mathDirty = true;
  if (!rafId) {
    lastTs = 0;
    rafId = requestAnimationFrame(frame);
  }
}

function frame(ts) {
  rafId = 0;
  const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1e3) : 0;
  lastTs = ts;

  let changed = mathDirty;
  mathDirty = false;

  if (playing) {
    const end = getTimeMax(sc);
    if (dt > 0) {
      t = Math.min(end, t + dt * getPlaybackRate(sc));
      changed = true;
      if (t >= end) {
        t = end;
        playing = false;
        ui(true, true);
      } else if (ts - lastMotionSyncAt >= MOTION_SYNC_MS) {
        lastMotionSyncAt = ts;
        sync.sendState(buildStateSnapshot(true));
      }
    }
  }

  if (stepParams(dt)) {
    changed = true;
  }

  if (changed) {
    draw();
    hud();
  }

  if (playing || !isConverged() || mathDirty) {
    rafId = requestAnimationFrame(frame);
  }
}

/* ---------- Dual-layer Ink Engine (reused unchanged from Math-Gemini) ---------- */
const ink = new InkEngine({
  staticCanvas: $('#ink-static'),
  activeCanvas: $('#ink-active'),
  eraserIndicator: $('#eri'),
  sceneCount: SCENE_COUNT
});

function size() {
  const w = innerWidth, h = innerHeight;
  scale = Math.min(w / 1920, h / 1080);
  ox = (w - 1920 * scale) / 2;
  oy = (h - 1080 * scale) / 2;
  stage.style.transform = `translate(${ox}px,${oy}px) scale(${scale})`;
  ink.resize(ox, oy, scale);
}

addEventListener('contextmenu', e => e.preventDefault());
addEventListener('dragstart', e => e.preventDefault());

$('#cn').onclick = () => {
  ink.clearScene();
};

/* ---------- State / Navigation ---------- */
function onState(ps, pst) {
  playing = false;
  const fw = ps === sc && pst === st - 1;
  if (sc === 3) {
    t = 0;
    if (st === 6 && fw) playing = true;
  } else if (sc === 4) {
    if (st <= 1) t = 0;
    else if (st === 2) {
      if (fw) {
        t = 0;
        playing = true;
      } else {
        t = T5;
      }
    } else {
      t = T5;
    }
  } else if (sc === 5) {
    t = 0;
    if (st === 5) {
      if (fw) playing = true;
      else t = TL;
    }
  } else {
    t = 0;
  }
}

let titleTimer = 0;
function ui(soft = false, emitSync = true) {
  const tl = TITLES[sc];
  const mOn = isMotionEnabled(sc, st);

  if (!soft) {
    const cls = `sc${sc} s${st}` + ((sc === 0 && st >= 1) || sc >= 1 ? ' col' : '');
    if (stage.className !== cls) stage.className = cls;

    if (elTitle.dataset.t !== tl) {
      elTitle.dataset.t = tl;
      elTitle.style.opacity = 0;
      clearTimeout(titleTimer);
      titleTimer = setTimeout(() => {
        elTitle.textContent = tl;
        elTitle.style.opacity = 1;
      }, sc === 0 && !elTitle.textContent ? 0 : 260);
    }

    for (let i = 0; i < vis.length; i++) {
      const [e, ranges] = vis[i];
      e.classList.toggle('on', ranges.some(([a, lo, hi]) => a === sc && st >= lo && st <= hi));
    }

    elQs.classList.toggle('on', sc === 0 && st >= 3);
    elEqs.style.transform = sc === 0 ? 'translate(150px,250px)' : 'translate(100px,170px) scale(.5)';
    elEqs.style.opacity = (sc <= 2 || (sc === 3 && st < 2)) ? 1 : 0;

    for (let i = 0; i < dotEls.length; i++) {
      dotEls[i].classList.toggle('on', i === sc);
    }

    const lb = getStageActLabel(sc, st);
    if (elAct.textContent !== lb) elAct.textContent = lb;
    elAct.style.visibility = lb ? 'visible' : 'hidden';
    elPrev.disabled = isPrevDisabled(sc, st);
    elNext.disabled = isNextDisabled(sc, st);

    elCtl.classList.toggle('on', mOn);
    elChips.classList.toggle('on', mOn);
    for (let i = 0; i < chipBtns.length; i++) {
      chipBtns[i].style.display = (sc === 4 && i > 1) ? 'none' : '';
    }
  }

  const plText = playing ? 'Pause' : 'Play';
  if (elPl.textContent !== plText) elPl.textContent = plText;
  elPl.classList.toggle('pri', !playing);

  wakeMath();
  if (emitSync) sync.sendState(buildStateSnapshot(true));
}

function go(a, b) {
  const nextSc = cl(a | 0, 0, MAX_SCENE);
  const nextSt = cl(b | 0, 0, MAX[nextSc]);
  if (nextSc === sc && nextSt === st) return;
  ensureStarted();
  const ps = sc, pst = st;
  sc = nextSc;
  st = nextSt;
  if (sc !== ps) {
    ink.setScene(sc);
  }
  onState(ps, pst);
  ui(false, true);
}

function goNext() {
  if (st < MAX[sc]) go(sc, st + 1);
  else if (sc < MAX_SCENE) go(sc + 1, 0);
}

function goPrev() {
  if (st > 0) go(sc, st - 1);
  else if (sc > 0) go(sc - 1, MAX[sc - 1]);
}

function play() {
  if (!isMotionEnabled(sc, st)) return;
  ensureStarted();
  if (!playing && t >= getTimeMax(sc) - 1e-9) t = 0;
  playing = !playing;
  ui(true, true);
}

function jump(idx) {
  if (!isMotionEnabled(sc, st)) return;
  ensureStarted();
  t = getJumpTime(sc, idx);
  playing = false;
  ui(true, true);
}

function reset() {
  ensureStarted();
  if (isMotionEnabled(sc, st)) {
    t = 0;
    playing = false;
    ui(true, true);
  } else {
    go(sc, 0);
  }
}

function execAction(action, value) {
  if (action === 'prev') goPrev();
  else if (action === 'next') goNext();
  else if (action === 'reset') reset();
  else if (action === 'play') play();
  else if (action === 'jump') jump(Number(value));
  else if (action === 'resetTimer') {
    startedAt = (sc === 0 && st === 0 && !playing) ? null : Date.now();
    sync.sendState(buildStateSnapshot(true));
  }
}

/* ---------- Controls ---------- */
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
const fs = () => {
  if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen || (() => {})).call(document)?.catch?.(() => {});
  else (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen || (() => {})).call(document.documentElement)?.catch?.(() => {});
};

elSl.addEventListener('pointerdown', () => { drag = true; });
const endSlDrag = () => {
  if (drag) {
    drag = false;
    elSl.blur();
    sync.sendState(buildStateSnapshot(true));
  }
};
addEventListener('pointerup', endSlDrag);
addEventListener('pointercancel', endSlDrag);

elSl.oninput = () => {
  if (!isMotionEnabled(sc, st)) return;
  ensureStarted();
  t = cl(+elSl.value, 0, getTimeMax(sc));
  lastSliderT = t;
  playing = false;
  if (elPl.textContent !== 'Play') elPl.textContent = 'Play';
  elPl.classList.add('pri');
  wakeMath();
  const now = performance.now();
  if (now - lastMotionSyncAt >= MOTION_SYNC_MS) {
    lastMotionSyncAt = now;
    sync.sendState(buildStateSnapshot(true));
  }
};

chipBtns.forEach(b => (b.onclick = () => execAction('jump', +b.dataset.j)));
elPl.onclick = () => execAction('play');
elAct.onclick = () => execAction('next');
$$('[data-k]').forEach(b => (b.onclick = () => execAction(b.dataset.k)));
$('#fsb').onclick = fs;

const IE = '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>';
const IX = '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>';
const syncFs = () => {
  const on = !!fsEl();
  $('#fst').textContent = on ? 'Exit Fullscreen' : 'Fullscreen';
  $('#fsi').innerHTML = on ? IX : IE;
  size();
  setTimeout(size, 60);
};
['fullscreenchange', 'webkitfullscreenchange'].forEach(v => document.addEventListener(v, syncFs));
document.addEventListener('click', e => { const b = e.target.closest('button'); if (b) b.blur(); });
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' && e.key !== ' ') return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') {
    e.preventDefault();
    execAction('next');
  } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    e.preventDefault();
    execAction('prev');
  }
});
addEventListener('resize', size);
addEventListener('orientationchange', () => setTimeout(size, 60));

/* ---------- Real-time Cross-Device Sync ---------- */
const STORAGE_KEY = 'pm_stage_client_id';
let stageClientId = '';
try {
  stageClientId = sessionStorage.getItem(STORAGE_KEY) || '';
  if (!stageClientId) {
    stageClientId = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
    sessionStorage.setItem(STORAGE_KEY, stageClientId);
  }
} catch (_) {
  stageClientId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

const seenCmdIds = new Set();
function rememberCmdId(id) {
  if (!id) return false;
  if (seenCmdIds.has(id)) return true;
  seenCmdIds.add(id);
  if (seenCmdIds.size > 250) {
    const oldest = seenCmdIds.values().next().value;
    seenCmdIds.delete(oldest);
  }
  return false;
}

const sync = new SyncClient({
  role: 'stage',
  clientId: stageClientId,
  onStatus: ({ status }) => {
    if (status === 'connected') {
      sync.sendState(buildStateSnapshot(true));
    }
  },
  onCommand: msg => {
    if (rememberCmdId(msg.cmdId)) return;
    if (msg.action === 'requestState') {
      sync.sendState(buildStateSnapshot(false));
      return;
    }
    execAction(msg.action, msg.value);
  }
});

/* ---------- Boot ---------- */
size();
const qGo = new URLSearchParams(location.search).get('go');
if (qGo) {
  const [qa, qb] = qGo.split('.').map(Number);
  if (Number.isInteger(qa)) {
    sc = cl(qa, 0, MAX_SCENE);
    st = cl(Number.isInteger(qb) ? qb : 0, 0, MAX[sc]);
    ink.setScene(sc);
    onState(-1, -1);
    const qT = new URLSearchParams(location.search).get('t');
    if (qT !== null && Number.isFinite(+qT)) t = cl(+qT, 0, getTimeMax(sc));
    if (new URLSearchParams(location.search).get('p') === '1' && isMotionEnabled(sc, st)) playing = true;
    Object.assign(P, goal());
  }
}
ui(false, false);
sync.start();
wakeMath();
