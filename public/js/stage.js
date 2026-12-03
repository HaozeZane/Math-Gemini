import {
  PI, TAU, MAX, TITLES, SN, clamp as cl,
  getStepLabel, getStageActLabel, isPrevDisabled, isNextDisabled
} from '/js/shared-state.js';
import { SyncClient } from '/js/sync-client.js';
import { InkEngine, INK_CONFIG } from '/js/ink-engine.js';

const $ = s => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const stage = $('#stage');

/* ---------- Configurable handwriting & sync parameters ---------- */
export const ERASER_RADIUS = INK_CONFIG.ERASER_RADIUS; // 30px diameter in 1920x1080 logical stage coordinates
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

/* Cached DOM refs & SVG attribute caches to eliminate idle/redundant DOM work */
const elTitle = $('#title');
const elS5 = $('#s5');
const elAct = $('#act');
const elPrev = $('[data-k=prev]');
const elNext = $('[data-k=next]');
const elPl = $('#pl');
const elMg = $('#mg');
const elSl = $('#sl');
const elTv = $('#tv');
const elRo1 = $('#ro1');
const elRo2 = $('#ro2');
const fxEls = Array.from(document.querySelectorAll('.fx'));
const dotEls = Array.from(document.querySelectorAll('#dots i'));

const DRAW_CACHE = [0, {}, {}];
function setAttrC(cache, key, el, attr, val) {
  if (cache[key] !== val) {
    cache[key] = val;
    el.setAttribute(attr, val);
  }
}
function setOpC(cache, key, el, val) {
  if (cache[key] !== val) {
    cache[key] = val;
    el.style.opacity = val;
  }
}
function setTextC(cache, key, el, val) {
  if (cache[key] !== val) {
    cache[key] = val;
    el.textContent = val;
  }
}

const f2 = v => {
  const r = Math.round(v);
  return Math.abs(v - r) < 1e-6 ? (r < 0 ? '−' + (-r) : '' + r) : (v < 0 ? '−' : '') + Math.abs(v).toFixed(2);
};
const f3 = v => (Math.abs(v) < 5e-4 ? '0.000' : (v < 0 ? '−' : '') + Math.abs(v).toFixed(3));

let cachedCfgKey = '';
let cachedCfg = null;
function cfg() {
  const key = `${sc}|${st}|${merged ? 1 : 0}`;
  if (key === cachedCfgKey && cachedCfg) return cachedCfg;
  cachedCfgKey = key;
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
  cachedCfg = o;
  return o;
}

function draw(k, c) {
  const o = O[k], C = DRAW_CACHE[k], l = L[k], R = l.R, x = l.x, y = l.y, pa = k === 1 ? P1 : P2;
  const dA = k === 2 ? l.a * cl(Math.abs(L[1].x - L[2].x) / 100, 0, 1) : l.a;
  const cosT = Math.cos(t), sinT = Math.sin(t);
  const X = s => (k === 1 ? Math.cos(s) : Math.sin(s));
  const Y = s => (k === 1 ? Math.sin(s) : Math.cos(s));
  const Xt = k === 1 ? cosT : sinT;
  const Yt = k === 1 ? sinT : cosT;

  /* Static/geometry layer: only mutate SVG when x, y, R, dA, or Dr actually change */
  const geomChanged = C._x !== x || C._y !== y || C._R !== R;
  if (geomChanged) {
    C._x = x; C._y = y; C._R = R;
    const arm = R * 1.22;
    setAttrC(C, 'ax_d', o.ax, 'd', `M${x - arm} ${y}H${x + arm}M${x} ${y - arm}V${y + arm}`);
    setAttrC(C, 'cc_cx', o.cc, 'cx', x);
    setAttrC(C, 'cc_cy', o.cc, 'cy', y);
    setAttrC(C, 'cc_r', o.cc, 'r', R);
    o.tk[0].setAttribute('cx', x + R); o.tk[0].setAttribute('cy', y);
    o.tk[1].setAttribute('cx', x);     o.tk[1].setAttribute('cy', y - R);
    o.tk[2].setAttribute('cx', x - R); o.tk[2].setAttribute('cy', y);
    o.tk[3].setAttribute('cx', x);     o.tk[3].setAttribute('cy', y + R);
    setAttrC(C, 'xl_x', o.xl, 'x', x + arm + 10);
    setAttrC(C, 'xl_y', o.xl, 'y', y + 34);
    setAttrC(C, 'yl_ta', o.yl, 'text-anchor', 'end');
    setAttrC(C, 'yl_x', o.yl, 'x', x - 16);
    setAttrC(C, 'yl_y', o.yl, 'y', y - arm + 14);
    setAttrC(C, 'rg_cx', o.rg, 'cx', x + (k === 1 ? R : 0));
    setAttrC(C, 'rg_cy', o.rg, 'cy', y - (k === 1 ? 0 : R));
  }
  setOpC(C, 'ax_o', o.ax, dA);
  if (C._Dr !== Dr) {
    C._Dr = Dr;
    setAttrC(C, 'cc_da', o.cc, 'stroke-dasharray', `${Dr} 2`);
  }
  setOpC(C, 'cc_o', o.cc, dA);
  const tkOp = dA * Dr;
  if (C._tkOp !== tkOp) {
    C._tkOp = tkOp;
    for (let i = 0; i < 4; i++) o.tk[i].style.opacity = tkOp;
  }
  setOpC(C, 'xl_o', o.xl, dA);
  setOpC(C, 'yl_o', o.yl, dA);

  const px = x + R * Xt, py = y - R * Yt;
  setOpC(C, 'rv_o', o.rv, pa);
  setOpC(C, 'dt_o', o.dt, pa);
  setOpC(C, 'rg_o', o.rg, pa * c.ring);
  if (pa > 0) {
    setAttrC(C, 'rv_d', o.rv, 'd', `M${x} ${y}L${px} ${py}`);
    setAttrC(C, 'dt_cx', o.dt, 'cx', px);
    setAttrC(C, 'dt_cy', o.dt, 'cy', py);
  }

  const tgOp = pa * c.tan;
  setOpC(C, 'tg_o', o.tg, tgOp);
  if (tgOp > 0) {
    let vx = k === 1 ? -sinT : cosT, vy = k === 1 ? cosT : -sinT;
    vy = -vy;
    const ax0 = px + vx * 22, ay0 = py + vy * 22;
    const bx0 = px + vx * 112, by0 = py + vy * 112;
    const nx = -vy, ny = vx;
    setAttrC(
      C, 'tg_d', o.tg, 'd',
      `M${ax0},${ay0}L${bx0},${by0}M${bx0},${by0}L${bx0 - vx * 26 + nx * 12} ${by0 - vy * 26 + ny * 12}L${bx0 - vx * 26 - nx * 12} ${by0 - vy * 26 - ny * 12}Z`
    );
  }

  if (c.tl > 0 && pa > 0) {
    const trailKey = `${x.toFixed(2)}|${y.toFixed(2)}|${R.toFixed(2)}|${t.toFixed(4)}|${c.tl}`;
    if (C._trailKey !== trailKey) {
      C._trailKey = trailKey;
      if (t > 0.005) {
        const s0 = Math.max(0, t - c.tl), rr = R * (k === 1 ? 1.035 : 0.965);
        let d = '';
        for (let s = s0; ; s += 0.05) {
          const q = Math.min(s, t);
          d += (d ? 'L' : 'M') + (x + rr * X(q)).toFixed(1) + ' ' + (y - rr * Y(q)).toFixed(1);
          if (s >= t) break;
        }
        setAttrC(C, 'tr_d', o.tr, 'd', d);
      } else {
        setAttrC(C, 'tr_d', o.tr, 'd', '');
      }
    }
    setOpC(C, 'tr_o', o.tr, pa * 0.55);
  } else {
    setOpC(C, 'tr_o', o.tr, 0);
  }

  const ph = k === 1 ? t : PI / 2 - t;
  if (c.arc && pa > 0 && Math.abs(ph) > 0.03) {
    const arcKey = `${x.toFixed(2)}|${y.toFixed(2)}|${R.toFixed(2)}|${ph.toFixed(4)}`;
    if (C._arcKey !== arcKey) {
      C._arcKey = arcKey;
      const n = Math.ceil(Math.abs(ph) / 0.08), rho = R * 0.32;
      let d = '';
      for (let i = 0; i <= n; i++) {
        const q = ph * i / n;
        d += (i ? 'L' : 'M') + (x + rho * Math.cos(q)).toFixed(1) + ' ' + (y - rho * Math.sin(q)).toFixed(1);
      }
      setAttrC(C, 'ac_d', o.ac, 'd', d);
      const m = ph / 2, lr = rho + 30;
      setAttrC(C, 'al_x', o.al, 'x', x + lr * Math.cos(m) - 14);
      setAttrC(C, 'al_y', o.al, 'y', y - lr * Math.sin(m) + 12);
      setTextC(C, 'al_t', o.al, k === 1 ? 'θ₁' : 'θ₂');
    }
    setOpC(C, 'ac_o', o.ac, pa * 0.9);
    setOpC(C, 'al_o', o.al, pa);
  } else {
    setOpC(C, 'ac_o', o.ac, 0);
    setOpC(C, 'al_o', o.al, 0);
  }

  let op = 0, cx_ = Xt, cy_ = Yt;
  if (c.lab === 1) op = pa;
  else if (c.lab === 2) {
    const kk = Math.round(t / (PI / 2)), d = Math.abs(t - kk * PI / 2);
    op = cl(2 - d / 0.06, 0, 1) * pa;
    if (op > 0) { cx_ = X(kk * PI / 2); cy_ = Y(kk * PI / 2); }
  }
  setOpC(C, 'cd_o', o.cd, op);
  if (op > 0) {
    setTextC(C, 'cd_t', o.cd, `⟨${f2(cx_)}, ${f2(cy_)}⟩`);
    const dx = cx_, dy = -cy_;
    const hz = Math.abs(dx) >= Math.abs(dy);
    setAttrC(C, 'cd_ta', o.cd, 'text-anchor', hz ? (dx > 0 ? 'start' : 'end') : 'start');
    setAttrC(C, 'cd_x', o.cd, 'x', hz ? px + (dx > 0 ? 34 : -34) : px + 30);
    setAttrC(C, 'cd_y', o.cd, 'y', hz ? py - 26 : py + (dy < 0 ? -38 : 52));
  }
}

let last = 0, rs = '', lastSliderT = -1;
let rafId = 0, mathDirty = true;

function stepLerp(val, target, k, eps) {
  const diff = target - val;
  if (Math.abs(diff) <= eps) return target;
  const next = val + diff * k;
  return Math.abs(target - next) <= eps ? target : next;
}

function wakeMath() {
  mathDirty = true;
  if (!rafId) {
    last = 0;
    rafId = requestAnimationFrame(frame);
  }
}

function frame(ts) {
  rafId = 0;
  const dt = last ? Math.min(0.05, (ts - last) / 1e3) : 0;
  last = ts;
  const c = cfg(), k = 1 - Math.exp(-dt * 7);

  let changed = mathDirty;
  mathDirty = false;

  for (let i = 1; i <= 2; i++) {
    const l = L[i];
    const tx = i === 1 ? c.ax : c.bx;
    const nx = stepLerp(l.x, tx, k, 0.02);
    const ny = stepLerp(l.y, c.y, k, 0.02);
    const nR = stepLerp(l.R, c.R, k, 0.02);
    const na = stepLerp(l.a, c.a, k, 1e-3);
    if (nx !== l.x || ny !== l.y || nR !== l.R || na !== l.a) {
      l.x = nx; l.y = ny; l.R = nR; l.a = na;
      changed = true;
    }
  }
  const nDr = Dr + Math.sign(c.d - Dr) * Math.min(Math.abs(c.d - Dr), dt * 0.9);
  if (nDr !== Dr) { Dr = nDr; changed = true; }
  const nP1 = stepLerp(P1, c.p1, k, 1e-3);
  if (nP1 !== P1) { P1 = nP1; changed = true; }
  const nP2 = stepLerp(P2, c.p2, k, 1e-3);
  if (nP2 !== P2) { P2 = nP2; changed = true; }

  let animating = false;
  if (c.mode === 'loop') {
    animating = true;
    if (dt > 0) {
      t = (t + dt * 0.9) % TAU;
      changed = true;
    }
  } else if (c.mode === 'zero') {
    const g = t > PI ? TAU : 0;
    if (t !== 0) {
      const nt = t + (g - t) * (1 - Math.exp(-dt * 8));
      t = Math.abs(g - nt) < 1e-3 ? (g === TAU ? 0 : g) : nt;
      changed = true;
      if (t !== 0) animating = true;
    }
  } else if (playing) {
    animating = true;
    if (dt > 0) {
      t += dt * 0.9;
      changed = true;
      if (t >= TAU) {
        t = TAU;
        playing = false;
        animating = false;
        ui();
      } else if (ts - lastMotionSyncAt >= MOTION_SYNC_MS) {
        lastMotionSyncAt = ts;
        sync.sendState(buildStateSnapshot(true));
      }
    }
  }

  if (changed) {
    if (L[1].a > 0.001 || c.a > 0) {
      if (!c.a && L[1].a < 0.004) L[1].a = L[2].a = 0;
      draw(1, c);
      draw(2, c);
    }

    if (sc === 3) {
      if (!drag && t !== lastSliderT) {
        lastSliderT = t;
        elSl.value = t;
      }
      const kk = Math.round(t / (PI / 2)), sp = Math.abs(t - kk * PI / 2) < 0.002;
      const cosT = Math.cos(t), sinT = Math.sin(t);
      const s = `${sp ? SN[kk] : f3(t)}|${f3(cosT)}${f3(sinT)}${(t * 180 / PI).toFixed(1)}`;
      if (s !== rs) {
        rs = s;
        const A = t * 180 / PI, B = 90 - A, dg = v => (+v.toFixed(1) + '').replace('-', '−') + '°';
        elTv.innerHTML = `<em>t</em> = ${sp ? SN[kk] : f3(t)}`;
        elRo1.innerHTML = `<span style="color:var(--b)">${eq(1, f3(cosT), f3(sinT))}</span><small>θ₁ = t = ${dg(A)}</small>`;
        elRo2.innerHTML = `<span style="color:var(--o)">${eq(0, f3(sinT), f3(cosT))}</span><small>θ₂ = π/2 − t = ${dg(B)}</small>`;
      }
    }
  }

  /* Keep looping only if still converging or actively animating; otherwise sleep until next state change */
  const stillConverging =
    L[1].x !== c.ax || L[2].x !== c.bx || L[1].y !== c.y || L[2].y !== c.y ||
    L[1].R !== c.R || L[2].R !== c.R || L[1].a !== c.a || L[2].a !== c.a ||
    Dr !== c.d || P1 !== c.p1 || P2 !== c.p2;

  if (animating || stillConverging || mathDirty) {
    rafId = requestAnimationFrame(frame);
  }
}

/* ---------- Ink, small temporary eraser & multi-touch gestures ---------- */
const ink = new InkEngine({
  staticCanvas: $('#ink-static'),
  activeCanvas: $('#ink-active'),
  eraserIndicator: $('#eri'),
  sceneCount: 5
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

/* ---------- Scene / State & Navigation ---------- */
function ui(emitSync = true) {
  const cls = 'sc' + sc;
  if (stage.className !== cls) stage.className = cls;
  if (elTitle.textContent !== TITLES[sc]) elTitle.textContent = TITLES[sc];
  for (let i = 0; i < fxEls.length; i++) {
    const e = fxEls[i];
    e.classList.toggle('on', (e.parentNode.id === 'qs' ? sc === 0 : sc === 4) && st >= +e.dataset.s);
  }
  elS5.classList.toggle('dim', sc === 4 && st >= 5);
  for (let i = 0; i < dotEls.length; i++) dotEls[i].classList.toggle('on', i === sc);

  const lb = getStageActLabel(sc, st);
  if (elAct.textContent !== lb) elAct.textContent = lb;
  const disp = lb ? '' : 'none';
  if (elAct.style.display !== disp) elAct.style.display = disp;
  elPrev.disabled = isPrevDisabled(sc, st);
  elNext.disabled = isNextDisabled(sc, st);

  const plText = playing ? 'Pause' : 'Play';
  if (elPl.textContent !== plText) elPl.textContent = plText;
  const mgText = merged ? 'Split' : 'Merge';
  if (elMg.textContent !== mgText) elMg.textContent = mgText;
  elMg.classList.toggle('on', merged);

  wakeMath();
  if (emitSync) sync.sendState(buildStateSnapshot(true));
}

function setScene(n, d) {
  n = cl(n, 0, 4);
  if (n === sc) return;
  ensureStarted();
  sc = n;
  pst = -1;
  st = d < 0 ? MAX[n] : 0;
  t = 0;
  playing = false;
  merged = false;
  s1();
  ink.setScene(sc);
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
  lastSliderT = t;
  playing = false;
  if (elPl.textContent !== 'Play') elPl.textContent = 'Play';
  wakeMath();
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
wakeMath();
