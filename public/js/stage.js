import {
  PI, TAU, MAX, TITLES, SN, clamp as cl,
  getStepLabel, getStageActLabel, isPrevDisabled, isNextDisabled
} from '/js/shared-state.js';
import { SyncClient } from '/js/sync-client.js';

const $ = s => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const stage = $('#stage');

/* ---------- Configurable handwriting & eraser parameters ---------- */
export const ERASER_RADIUS = 15; // 30px diameter in 1920x1080 logical stage coordinates
const ERASER_SAMPLE_STEP = Math.max(4, ERASER_RADIUS * 0.35);
const PEN_COLOR = '#15171C';
const PEN_WIDTH = 5.5;
const HOLD_MS = 200;
const HOLD_JIT = 10;
const HOLD_PATH = 16;
const TAP_MS = 280;
const TAP_MOVE = 24;
const MOTION_SYNC_MS = 120;

/* ---------- Authoritative presentation state ---------- */
let sc = 0, st = 0, pst = -1, t = 0, playing = false, merged = false;
let ox = 0, oy = 0, scale = 1;
let startedAt = null;
let stateVersion = 0;
let lastMotionSyncAt = 0;

function ensureStarted() {
  if (!startedAt) startedAt = Date.now();
}

function buildStateSnapshot(bumpVersion = true) {
  if (bumpVersion) stateVersion++;
  return {
    sc,
    st,
    t: sc === 3 ? +t.toFixed(5) : 0,
    playing: sc === 3 ? playing : false,
    merged: sc === 3 ? merged : false,
    nextLabel: getStepLabel(sc, st),
    prevDisabled: isPrevDisabled(sc, st),
    nextDisabled: isNextDisabled(sc, st),
    startedAt,
    elapsedMs: startedAt ? Math.max(0, Date.now() - startedAt) : 0,
    version: stateVersion
  };
}

/* ---------- Equations ---------- */
const eq = (n, a, b) => `<em>r</em>${n ? '₁' : '₂'}(<em>t</em>) = ⟨${a}, ${b}⟩`;
const W = (c, x) => `<span class="w ${c}">${x} <em>t</em></span>`;
$('#eqs').innerHTML = `<div class="row r1"><span class="h"><em>r</em>₁(<em>t</em>) =</span><span class="br">⟨</span><span class="sl">${W('', 'cos')}</span><span class="cm">,</span><span class="sl">${W('', 'sin')}</span><span class="br">⟩</span></div><div class="row r2" id="row2"><span class="h"><em>r</em>₂(<em>t</em>) =</span><span class="br">⟨</span><span class="sl">${W('a', 'cos')}</span><span class="cm">,</span><span class="sl">${W('b', 'sin')}</span><span class="br">⟩</span></div>`;
$('#lab1').innerHTML = `<span style="color:var(--b)">${eq(1, 'cos <em>t</em>', 'sin <em>t</em>')}</span>`;
$('#lab2').innerHTML = `<span style="color:var(--o)">${eq(0, 'sin <em>t</em>', 'cos <em>t</em>')}</span>`;

let tm = [];
function s1() {
  const r = $('#row2');
  tm.forEach(clearTimeout);
  tm = [];
  if (sc === 0 && st === 0) {
    r.className = 'row r2';
    return;
  }
  if (sc === 0 && pst === 0 && st === 1) {
    r.className = 'row r2 show';
    tm.push(
      setTimeout(() => (r.className = 'row r2 show swap'), 700),
      setTimeout(() => (r.className = 'row r2 show swap lab'), 2200)
    );
  } else {
    r.className = 'row r2 show swap lab instant';
  }
}

/* ---------- Math SVG ---------- */
const svg = $('#g');
function E(n, a, p) {
  const e = document.createElementNS(NS, n);
  for (const k in a) e.setAttribute(k, a[k]);
  (p || svg).appendChild(e);
  return e;
}
const LY = [0, 1, 2, 3].map(() => E('g', {}));
const COL = [0, '#1B4DDB', '#F0650E'];
const MF = 'STIX Two Text,Cambria Math,Georgia,serif';
const txt = (p, c, s, stObj) => E('text', Object.assign({
  fill: c, 'font-size': s, 'font-family': MF, 'font-style': 'italic',
  'paint-order': 'stroke', stroke: '#FCFCFB', 'stroke-width': 9, 'stroke-linejoin': 'round'
}, stObj || {}), p);

const O = [0, 1, 2].map(k => k && {
  ax: E('path', { stroke: '#C9CDD3', 'stroke-width': 2, fill: 'none' }, LY[0]),
  cc: E('circle', { fill: 'none', stroke: '#15171C', 'stroke-width': 3.5, pathLength: 1 }, LY[0]),
  tk: [0, 1, 2, 3].map(() => E('circle', { r: 6, fill: '#15171C' }, LY[0])),
  xl: txt(LY[0], '#6B717B', 30),
  yl: txt(LY[0], '#6B717B', 30),
  tr: E('path', { fill: 'none', stroke: COL[k], 'stroke-width': 7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, LY[1]),
  rg: E('circle', { r: 25, fill: 'none', stroke: COL[k], 'stroke-width': 3.5 }, LY[2]),
  ac: E('path', { fill: 'none', stroke: COL[k], 'stroke-width': 3.5 }, LY[2]),
  al: txt(LY[2], COL[k], 36),
  rv: E('path', { stroke: COL[k], 'stroke-width': 5, fill: 'none' }, LY[3]),
  tg: E('path', { stroke: COL[k], 'stroke-width': 5, fill: COL[k], 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, LY[3]),
  dt: E('circle', { r: 15, fill: COL[k], stroke: '#fff', 'stroke-width': 4 }, LY[3]),
  cd: txt(LY[3], COL[k], 42, { 'font-style': 'normal' })
});
[1, 2].forEach(k => Object.values(O[k]).flat().forEach(e => (e.style.opacity = 0)));
O[1].xl.textContent = 'x'; O[2].xl.textContent = 'x';
O[1].yl.textContent = 'y'; O[2].yl.textContent = 'y';

const L = { 1: { x: 1400, y: 540, R: 300, a: 0 }, 2: { x: 1400, y: 540, R: 300, a: 0 } };
let Dr = 0, P1 = 0, P2 = 0;

const f2 = v => {
  const r = Math.round(v);
  return Math.abs(v - r) < 1e-6 ? (r < 0 ? '−' + (-r) : '' + r) : (v < 0 ? '−' : '') + Math.abs(v).toFixed(2);
};
const f3 = v => (Math.abs(v) < 5e-4 ? '0.000' : (v < 0 ? '−' : '') + Math.abs(v).toFixed(3));

function cfg() {
  const s = sc, k = st;
  const R = s === 3
    ? { ax: merged ? 960 : 540, bx: merged ? 960 : 1380, y: 496, R: 204 }
    : s === 4
      ? { ax: 1500, bx: 1500, y: 540, R: 270 }
      : { ax: 1400, bx: 1400, y: 540, R: 300 };
  const o = Object.assign(R, { a: s ? 1 : 0, d: s ? 1 : 0, p1: 0, p2: 0, ring: 0, tan: 0, arc: 0, lab: 0, tl: 0, mode: 'zero' });
  if (s === 1) { const g = k >= 1; Object.assign(o, { d: +g, p1: +g, p2: +g, tl: g ? 1.4 : 0, mode: g ? 'loop' : 'zero' }); }
  if (s === 2) Object.assign(o, { p1: +(k >= 1), p2: +(k >= 2), ring: 1, lab: 1 });
  if (s === 3) Object.assign(o, { p1: 1, p2: 1, ring: 1, tan: 1, arc: 1, lab: 2, tl: 999, mode: 'man' });
  if (s === 4) { const lp = k === 1 || k >= 3; Object.assign(o, { p1: +(k >= 1), p2: +(k >= 1), ring: +(k >= 2), tan: +(k >= 3), tl: lp ? 1.6 : 0, mode: lp ? 'loop' : 'zero' }); }
  return o;
}

function draw(k, c) {
  const o = O[k], l = L[k], R = l.R, x = l.x, y = l.y, pa = k === 1 ? P1 : P2;
  const dA = k === 2 ? l.a * cl(Math.abs(L[1].x - L[2].x) / 100, 0, 1) : l.a;
  const X = s => (k === 1 ? Math.cos(s) : Math.sin(s));
  const Y = s => (k === 1 ? Math.sin(s) : Math.cos(s));
  o.ax.setAttribute('d', `M${x - R * 1.22} ${y}H${x + R * 1.22}M${x} ${y - R * 1.22}V${y + R * 1.22}`);
  o.ax.style.opacity = dA;
  const cc = o.cc;
  cc.setAttribute('cx', x); cc.setAttribute('cy', y); cc.setAttribute('r', R);
  cc.setAttribute('stroke-dasharray', `${Dr} 2`); cc.style.opacity = dA;
  o.tk.forEach((e, i) => {
    e.setAttribute('cx', x + R * Math.cos(i * PI / 2));
    e.setAttribute('cy', y - R * Math.sin(i * PI / 2));
    e.style.opacity = dA * Dr;
  });
  o.xl.setAttribute('x', x + R * 1.22 + 10); o.xl.setAttribute('y', y + 34);
  o.yl.setAttribute('text-anchor', 'end'); o.yl.setAttribute('x', x - 16); o.yl.setAttribute('y', y - R * 1.22 + 14);
  o.xl.style.opacity = o.yl.style.opacity = dA;

  const px = x + R * X(t), py = y - R * Y(t);
  o.rv.setAttribute('d', `M${x} ${y}L${px} ${py}`); o.rv.style.opacity = pa;
  o.dt.setAttribute('cx', px); o.dt.setAttribute('cy', py); o.dt.style.opacity = pa;
  o.rg.setAttribute('cx', x + R * X(0)); o.rg.setAttribute('cy', y - R * Y(0)); o.rg.style.opacity = pa * c.ring;

  let vx = k === 1 ? -Math.sin(t) : Math.cos(t), vy = k === 1 ? Math.cos(t) : -Math.sin(t);
  vy = -vy;
  const a = [px + vx * 22, py + vy * 22], b = [px + vx * 112, py + vy * 112], nx = -vy, ny = vx;
  o.tg.setAttribute('d', `M${a}L${b}M${b}L${b[0] - vx * 26 + nx * 12} ${b[1] - vy * 26 + ny * 12}L${b[0] - vx * 26 - nx * 12} ${b[1] - vy * 26 - ny * 12}Z`);
  o.tg.style.opacity = pa * c.tan;

  if (c.tl > 0) {
    const s0 = Math.max(0, t - c.tl), rr = R * (k === 1 ? 1.035 : 0.965);
    let d = '';
    for (let s = s0; ; s += 0.05) {
      const q = Math.min(s, t);
      d += (d ? 'L' : 'M') + (x + rr * X(q)).toFixed(1) + ' ' + (y - rr * Y(q)).toFixed(1);
      if (s >= t) break;
    }
    o.tr.setAttribute('d', t > 0.005 ? d : '');
    o.tr.style.opacity = pa * 0.55;
  } else {
    o.tr.style.opacity = 0;
  }

  const ph = k === 1 ? t : PI / 2 - t;
  if (c.arc && Math.abs(ph) > 0.03) {
    const n = Math.ceil(Math.abs(ph) / 0.08), rho = R * 0.32;
    let d = '';
    for (let i = 0; i <= n; i++) {
      const q = ph * i / n;
      d += (i ? 'L' : 'M') + (x + rho * Math.cos(q)).toFixed(1) + ' ' + (y - rho * Math.sin(q)).toFixed(1);
    }
    o.ac.setAttribute('d', d); o.ac.style.opacity = pa * 0.9;
    const m = ph / 2, lr = rho + 30;
    o.al.setAttribute('x', x + lr * Math.cos(m) - 14);
    o.al.setAttribute('y', y - lr * Math.sin(m) + 12);
    o.al.textContent = k === 1 ? 'θ₁' : 'θ₂';
    o.al.style.opacity = pa;
  } else {
    o.ac.style.opacity = 0;
    o.al.style.opacity = 0;
  }

  let op = 0, cx_ = X(t), cy_ = Y(t);
  if (c.lab === 1) op = pa;
  else if (c.lab === 2) {
    const kk = Math.round(t / (PI / 2)), d = Math.abs(t - kk * PI / 2);
    op = cl(2 - d / 0.06, 0, 1) * pa;
    if (op > 0) { cx_ = X(kk * PI / 2); cy_ = Y(kk * PI / 2); }
  }
  o.cd.style.opacity = op;
  if (op > 0) {
    o.cd.textContent = `⟨${f2(cx_)}, ${f2(cy_)}⟩`;
    const dx = cx_, dy = -cy_;
    const hz = Math.abs(dx) >= Math.abs(dy);
    o.cd.setAttribute('text-anchor', hz ? (dx > 0 ? 'start' : 'end') : 'start');
    o.cd.setAttribute('x', hz ? px + (dx > 0 ? 34 : -34) : px + 30);
    o.cd.setAttribute('y', hz ? py - 26 : py + (dy < 0 ? -38 : 52));
  }
}

let last = 0, rs = '';
function frame(ts) {
  const dt = Math.min(0.05, (ts - last) / 1e3 || 0);
  last = ts;
  const c = cfg(), k = 1 - Math.exp(-dt * 7);
  [1, 2].forEach(i => {
    const l = L[i];
    l.x += ((i === 1 ? c.ax : c.bx) - l.x) * k;
    l.y += (c.y - l.y) * k;
    l.R += (c.R - l.R) * k;
    l.a += (c.a - l.a) * k;
  });
  Dr += Math.sign(c.d - Dr) * Math.min(Math.abs(c.d - Dr), dt * 0.9);
  P1 += (c.p1 - P1) * k;
  P2 += (c.p2 - P2) * k;

  if (c.mode === 'loop') {
    t = (t + dt * 0.9) % TAU;
  } else if (c.mode === 'zero') {
    const g = t > PI ? TAU : 0;
    t += (g - t) * (1 - Math.exp(-dt * 8));
    if (Math.abs(g - t) < 1e-3) t = g === TAU ? 0 : g;
  } else if (playing) {
    t += dt * 0.9;
    if (t >= TAU) {
      t = TAU;
      playing = false;
      ui();
    } else if (ts - lastMotionSyncAt >= MOTION_SYNC_MS) {
      lastMotionSyncAt = ts;
      sync.sendState(buildStateSnapshot(true));
    }
  }

  if (L[1].a > 0.001 || c.a > 0) {
    if (!c.a && L[1].a < 0.004) L[1].a = L[2].a = 0;
    draw(1, c);
    draw(2, c);
  }

  if (sc === 3) {
    const sl = $('#sl');
    if (!drag) sl.value = t;
    const kk = Math.round(t / (PI / 2)), sp = Math.abs(t - kk * PI / 2) < 0.002;
    const s = `${sp ? SN[kk] : f3(t)}|${f3(Math.cos(t))}${f3(Math.sin(t))}${(t * 180 / PI).toFixed(1)}`;
    if (s !== rs) {
      rs = s;
      const A = t * 180 / PI, B = 90 - A, dg = v => (+v.toFixed(1) + '').replace('-', '−') + '°';
      $('#tv').innerHTML = `<em>t</em> = ${sp ? SN[kk] : f3(t)}`;
      $('#ro1').innerHTML = `<span style="color:var(--b)">${eq(1, f3(Math.cos(t)), f3(Math.sin(t)))}</span><small>θ₁ = t = ${dg(A)}</small>`;
      $('#ro2').innerHTML = `<span style="color:var(--o)">${eq(0, f3(Math.sin(t)), f3(Math.cos(t)))}</span><small>θ₂ = π/2 − t = ${dg(B)}</small>`;
    }
  }
  requestAnimationFrame(frame);
}

/* ---------- Ink, small temporary eraser & multi-touch gestures ---------- */
const cv = $('#ink'), cx = cv.getContext('2d'), eri = $('#eri');
eri.style.width = eri.style.height = (ERASER_RADIUS * 2) + 'px';

const INK = [0, 1, 2, 3, 4].map(() => ({ s: [], u: [], r: [] }));
let cur = null, pid = null, penPid = null, penT = 0, er = false, snap = null, erLast = null, K = 1;
let holdTm = null, holdP0 = null, holdLen = 0, lastPenP = null;
const touches = new Map();
let gStart = 0, gMax = 0, gBad = false;
const I = () => INK[sc];

function showEri(p) {
  eri.style.display = 'block';
  eri.style.left = p[0] + 'px';
  eri.style.top = p[1] + 'px';
}
function hideEri() {
  eri.style.display = 'none';
}
function clearHold() {
  if (holdTm) {
    clearTimeout(holdTm);
    holdTm = null;
  }
}

const seg = (s, a, b) => {
  cx.strokeStyle = s.c;
  cx.lineWidth = s.w * (s.pen ? 0.35 + 1.3 * b[2] : 1);
  cx.beginPath();
  cx.moveTo(a[0], a[1]);
  cx.lineTo(b[0], b[1]);
  cx.stroke();
};

function renderInk() {
  cx.setTransform(K, 0, 0, K, 0, 0);
  cx.clearRect(0, 0, 1920, 1080);
  cx.lineCap = cx.lineJoin = 'round';
  I().s.forEach(s => {
    seg(s, s.p[0], s.p[0]);
    for (let i = 1; i < s.p.length; i++) seg(s, s.p[i - 1], s.p[i]);
  });
}

function size() {
  const w = innerWidth, h = innerHeight;
  scale = Math.min(w / 1920, h / 1080);
  ox = (w - 1920 * scale) / 2;
  oy = (h - 1080 * scale) / 2;
  stage.style.transform = `translate(${ox}px,${oy}px) scale(${scale})`;
  K = scale * (devicePixelRatio || 1);
  cv.width = Math.round(1920 * K);
  cv.height = Math.round(1080 * K);
  renderInk();
}

const pt = e => [
  (e.clientX - ox) / scale,
  (e.clientY - oy) / scale,
  e.pointerType === 'pen' ? (e.pressure > 0 ? e.pressure : 0.5) : (e.pressure || 0.5)
];

function d2Seg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  if (!l2) return (px - ax) ** 2 + (py - ay) ** 2;
  const u = cl(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
  return (px - (ax + u * dx)) ** 2 + (py - (ay + u * dy)) ** 2;
}

function hitStroke(s, px, py) {
  const pts = s.p;
  if (!pts.length) return false;
  if (pts.length === 1) {
    const r = ERASER_RADIUS + s.w * (s.pen ? 0.35 + 1.3 * pts[0][2] : 1) * 0.5;
    return (px - pts[0][0]) ** 2 + (py - pts[0][1]) ** 2 <= r * r;
  }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const r = ERASER_RADIUS + s.w * (s.pen ? 0.35 + 1.3 * b[2] : 1) * 0.5;
    if (d2Seg(px, py, a[0], a[1], b[0], b[1]) <= r * r) return true;
  }
  return false;
}

function ersMove(p) {
  showEri(p);
  const o = I();
  if (!o.s.length) {
    erLast = p;
    return;
  }
  const a = erLast || p;
  const d = Math.hypot(p[0] - a[0], p[1] - a[1]);
  const n = Math.max(1, Math.ceil(d / ERASER_SAMPLE_STEP));
  let chg = false;
  for (let k = 1; k <= n; k++) {
    const u = k / n;
    const qx = a[0] + (p[0] - a[0]) * u;
    const qy = a[1] + (p[1] - a[1]) * u;
    const ns = o.s.filter(s => !hitStroke(s, qx, qy));
    if (ns.length !== o.s.length) {
      o.s = ns;
      chg = true;
      if (!o.s.length) break;
    }
  }
  erLast = p;
  if (chg) renderInk();
}

// Safely commits any in-progress stroke or erase transaction to the CURRENT scene before a scene switch
function finalizeActiveInk() {
  clearHold();
  hideEri();
  const o = I();
  if (er && snap) {
    if (o.s.length !== snap.length) {
      o.u.push(snap);
      o.r = [];
    }
  } else if (cur && cur.p.length > 0) {
    o.u.push(o.s.slice());
    o.r = [];
    o.s.push(cur);
  }
  pid = null;
  penPid = null;
  cur = null;
  er = false;
  snap = null;
  erLast = null;
  touches.clear();
  gMax = 0;
  gBad = false;
  renderInk();
}

addEventListener('pointermove', e => { if (e.pointerType === 'pen') penT = Date.now(); }, true);
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('dragstart', e => e.preventDefault());

cv.addEventListener('pointerdown', e => {
  if (e.button > 0 && e.pointerType === 'mouse') return;
  e.preventDefault();
  const now = performance.now();
  try { cv.setPointerCapture(e.pointerId); } catch (_) {}

  if (e.pointerType === 'touch') {
    for (const [id, v] of touches) if (now - v.t0 > 2000) touches.delete(id);
    if (penPid !== null) { gBad = true; return; }
    if (touches.size === 0) { gStart = now; gMax = 0; gBad = false; }
    touches.set(e.pointerId, { x0: e.clientX, y0: e.clientY, t0: now });
    gMax = Math.max(gMax, touches.size);
    if (touches.size > 3 || (touches.size >= 2 && now - gStart > 180)) gBad = true;
    if (touches.size >= 2) {
      if (pid !== null && penPid === null) {
        clearHold(); hideEri();
        if (er && snap) I().s = snap;
        pid = null; cur = null; er = false; snap = null; erLast = null;
        renderInk();
      }
      return;
    }
    if (Date.now() - penT < 6e5 || pid !== null) return;
  } else if (e.pointerType === 'pen') {
    penT = Date.now();
    if (touches.size > 0) { touches.clear(); gBad = true; gMax = 0; }
    if (pid !== null && pid !== e.pointerId) {
      clearHold(); hideEri();
      if (er && snap) I().s = snap;
      pid = null; cur = null; er = false; snap = null; erLast = null;
      renderInk();
    }
    penPid = e.pointerId;
  } else if (pid !== null) {
    return;
  }

  pid = e.pointerId;
  const p = pt(e);
  const hw = e.pointerType === 'pen' && (e.buttons & 32) > 0;
  er = hw;
  clearHold();

  if (er) {
    cur = null;
    snap = I().s.slice();
    erLast = p;
    ersMove(p);
  } else {
    cur = { c: PEN_COLOR, w: PEN_WIDTH, pen: e.pointerType === 'pen', p: [p] };
    seg(cur, p, p);
    if (e.pointerType === 'pen') {
      holdP0 = p;
      holdLen = 0;
      lastPenP = p;
      holdTm = setTimeout(() => {
        holdTm = null;
        if (pid !== e.pointerId || penPid !== e.pointerId || !cur) return;
        cur = null;
        er = true;
        snap = I().s.slice();
        erLast = lastPenP || p;
        renderInk();
        ersMove(erLast);
      }, HOLD_MS);
    }
  }
});

cv.addEventListener('pointermove', e => {
  if (e.pointerType === 'touch') {
    const rec = touches.get(e.pointerId);
    if (rec && (Math.hypot(e.clientX - rec.x0, e.clientY - rec.y0) > TAP_MOVE || performance.now() - gStart > TAP_MS)) {
      gBad = true;
    }
    if (e.pointerId !== pid) return;
  }
  if (e.pointerId !== pid) return;
  const ce = e.getCoalescedEvents && e.getCoalescedEvents();
  const evs = ce && ce.length ? ce : [e];
  for (let i = 0; i < evs.length; i++) {
    const p = pt(evs[i]);
    if (er) {
      ersMove(p);
    } else if (cur) {
      const prev = cur.p[cur.p.length - 1];
      const d = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      if (holdTm) {
        lastPenP = p;
        holdLen += d;
        if (Math.hypot(p[0] - holdP0[0], p[1] - holdP0[1]) > HOLD_JIT || holdLen > HOLD_PATH) {
          clearHold();
        }
      }
      if (d > 0.15) {
        seg(cur, prev, p);
        cur.p.push(p);
      }
    }
  }
});

function endPtr(e, canceled) {
  if (e.pointerType === 'touch') {
    const rec = touches.get(e.pointerId);
    if (rec) {
      if (canceled || Math.hypot(e.clientX - rec.x0, e.clientY - rec.y0) > TAP_MOVE) gBad = true;
      touches.delete(e.pointerId);
    }
    if (touches.size === 0 && gMax >= 2) {
      const ok = !canceled && !gBad && penPid === null && performance.now() - gStart <= TAP_MS;
      const m = gMax;
      gMax = 0;
      gBad = false;
      if (ok) {
        if (m === 2) undo();
        else if (m === 3) redo();
      }
    } else if (touches.size === 0) {
      gMax = 0;
      gBad = false;
    }
  }
  if (e.pointerId === penPid) penPid = null;
  if (e.pointerId !== pid) return;
  clearHold();
  pid = null;
  const o = I();
  if (er) {
    if (snap && o.s.length !== snap.length) {
      o.u.push(snap);
      o.r = [];
    }
    snap = null;
    er = false;
    erLast = null;
    hideEri();
  } else if (cur) {
    if (canceled && e.pointerType === 'touch') {
      renderInk();
    } else {
      o.u.push(o.s.slice());
      o.r = [];
      o.s.push(cur);
    }
    cur = null;
  }
  hideEri();
}

cv.addEventListener('pointerup', e => endPtr(e, false));
cv.addEventListener('pointercancel', e => endPtr(e, true));
cv.addEventListener('lostpointercapture', e => {
  if (e.pointerId === pid || touches.has(e.pointerId)) endPtr(e, true);
});
cv.addEventListener('pointerleave', () => { if (pid === null) hideEri(); });

const undo = () => {
  const o = I();
  if (o.u.length) {
    o.r.push(o.s);
    o.s = o.u.pop();
    renderInk();
  }
};
const redo = () => {
  const o = I();
  if (o.r.length) {
    o.u.push(o.s);
    o.s = o.r.pop();
    renderInk();
  }
};

$('#cn').onclick = () => {
  finalizeActiveInk();
  const o = I();
  if (o.s.length) {
    o.u.push(o.s);
    o.s = [];
    o.r = [];
    renderInk();
  }
};

/* ---------- Scene / State & Navigation ---------- */
function ui(emitSync = true) {
  stage.className = 'sc' + sc;
  $('#title').textContent = TITLES[sc];
  document.querySelectorAll('.fx').forEach(e =>
    e.classList.toggle('on', (e.parentNode.id === 'qs' ? sc === 0 : sc === 4) && st >= +e.dataset.s)
  );
  $('#s5').classList.toggle('dim', sc === 4 && st >= 5);
  document.querySelectorAll('#dots i').forEach((e, i) => e.classList.toggle('on', i === sc));

  const a = $('#act');
  const lb = getStageActLabel(sc, st);
  a.textContent = lb;
  a.style.display = lb ? '' : 'none';
  $('[data-k=prev]').disabled = isPrevDisabled(sc, st);
  $('[data-k=next]').disabled = isNextDisabled(sc, st);

  $('#pl').textContent = playing ? 'Pause' : 'Play';
  $('#mg').textContent = merged ? 'Split' : 'Merge';
  $('#mg').classList.toggle('on', merged);

  renderInk();
  if (emitSync) sync.sendState(buildStateSnapshot(true));
}

function setScene(n, d) {
  n = cl(n, 0, 4);
  if (n === sc) return;
  finalizeActiveInk();
  ensureStarted();
  sc = n;
  pst = -1;
  st = d < 0 ? MAX[n] : 0;
  t = 0;
  playing = false;
  merged = false;
  s1();
  ui();
}

function step(d) {
  ensureStarted();
  pst = st;
  st = cl(st + d, 0, MAX[sc]);
  s1();
  ui();
}

function goNext() {
  if (st < MAX[sc]) step(1);
  else if (sc < 4) setScene(sc + 1, 1);
}

function goPrev() {
  if (st > 0) step(-1);
  else if (sc > 0) setScene(sc - 1, -1);
}

function play() {
  if (sc !== 3) return;
  ensureStarted();
  if (!playing && t >= TAU - 1e-6) t = 0;
  playing = !playing;
  ui();
}

function jump(i) {
  if (sc !== 3) return;
  ensureStarted();
  const idx = cl(i | 0, 0, 4);
  t = idx === 4 ? TAU : idx * PI / 2;
  playing = false;
  ui();
}

function reset() {
  if (sc === 3) {
    t = 0;
    playing = false;
  } else {
    pst = -1;
    st = 0;
    s1();
  }
  ui();
}

function execAction(action, value) {
  if (action === 'prev') goPrev();
  else if (action === 'next') goNext();
  else if (action === 'reset') reset();
  else if (action === 'play') play();
  else if (action === 'merge') {
    if (sc === 3) {
      merged = !merged;
      ui();
    }
  } else if (action === 'jump') {
    jump(Number(value));
  } else if (action === 'resetTimer') {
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

let drag = false;
const sl = $('#sl');
sl.addEventListener('pointerdown', () => { drag = true; });
const endSlDrag = () => {
  if (drag) {
    drag = false;
    sl.blur();
    sync.sendState(buildStateSnapshot(true));
  }
};
addEventListener('pointerup', endSlDrag);
addEventListener('pointercancel', endSlDrag);
sl.oninput = () => {
  ensureStarted();
  t = +sl.value;
  playing = false;
  $('#pl').textContent = 'Play';
  const now = performance.now();
  if (now - lastMotionSyncAt >= MOTION_SYNC_MS) {
    lastMotionSyncAt = now;
    sync.sendState(buildStateSnapshot(true));
  }
};

$('#chips').innerHTML = SN.map((x, i) => `<button data-j="${i}">${x}</button>`).join('');
document.querySelectorAll('#chips button').forEach(b => (b.onclick = () => execAction('jump', +b.dataset.j)));
$('#pl').onclick = () => execAction('play');
$('#mg').onclick = () => execAction('merge');
$('#act').onclick = () => execAction('next');
document.querySelectorAll('[data-k]').forEach(b => (b.onclick = () => execAction(b.dataset.k)));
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
addEventListener('resize', size);
addEventListener('orientationchange', () => setTimeout(size, 60));

/* ---------- Real-time Cross-Device Sync ---------- */
const STORAGE_KEY = 'uc_stage_client_id';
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

size();
s1();
ui(false);
sync.start();
requestAnimationFrame(frame);
