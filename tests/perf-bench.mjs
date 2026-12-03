import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = 3456;
const CDP_PORT = 9292;
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let data = '';
      res.on('data', chunk => (data += chunk));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

async function waitForServer(url, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await new Promise((resolve, reject) => {
        const req = http.get(url, res => { res.resume(); resolve(); });
        req.on('error', reject);
      });
      return;
    } catch {
      await sleep(150);
    }
  }
  throw new Error('Server did not start in time');
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval error');
    }
    return res.result?.value;
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

const INSTRUMENTATION_SCRIPT = `
(() => {
  window.__PERF__ = {
    svgSetAttr: 0,
    svgStyleOpacity: 0,
    canvasClearRect: 0,
    staticClearRect: 0,
    activeClearRect: 0,
    canvasStroke: 0,
    canvasFill: 0,
    canvasResize: 0,
    longTasks: 0,
    rafTimes: [],
    rafWork: [],
    recordingRaf: false,
    reset() {
      this.svgSetAttr = 0;
      this.svgStyleOpacity = 0;
      this.canvasClearRect = 0;
      this.staticClearRect = 0;
      this.activeClearRect = 0;
      this.canvasStroke = 0;
      this.canvasFill = 0;
      this.canvasResize = 0;
      this.longTasks = 0;
      this.rafTimes = [];
      this.rafWork = [];
    }
  };

  const origSetAttr = SVGElement.prototype.setAttribute;
  SVGElement.prototype.setAttribute = function(name, value) {
    window.__PERF__.svgSetAttr++;
    return origSetAttr.call(this, name, value);
  };

  const origClear = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function(...args) {
    window.__PERF__.canvasClearRect++;
    if (this.canvas && this.canvas.id === 'ink-active') window.__PERF__.activeClearRect++;
    else window.__PERF__.staticClearRect++;
    return origClear.apply(this, args);
  };

  const origStroke = CanvasRenderingContext2D.prototype.stroke;
  CanvasRenderingContext2D.prototype.stroke = function(...args) {
    window.__PERF__.canvasStroke++;
    return origStroke.apply(this, args);
  };

  const origFill = CanvasRenderingContext2D.prototype.fill;
  CanvasRenderingContext2D.prototype.fill = function(...args) {
    window.__PERF__.canvasFill++;
    return origFill.apply(this, args);
  };

  const origWidthDesc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width');
  Object.defineProperty(HTMLCanvasElement.prototype, 'width', {
    get() { return origWidthDesc.get.call(this); },
    set(v) {
      window.__PERF__.canvasResize++;
      return origWidthDesc.set.call(this, v);
    }
  });

  if (typeof PerformanceObserver !== 'undefined') {
    try {
      const obs = new PerformanceObserver(list => {
        window.__PERF__.longTasks += list.getEntries().length;
      });
      obs.observe({ entryTypes: ['longtask'] });
    } catch {}
  }

  let lastRaf = 0;
  function trackRaf(ts) {
    if (window.__PERF__.recordingRaf) {
      if (lastRaf > 0) window.__PERF__.rafTimes.push(ts - lastRaf);
    }
    lastRaf = ts;
    requestAnimationFrame(trackRaf);
  }
  requestAnimationFrame(trackRaf);
})();
`;

const BENCH_RUN_SCRIPT = `
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const stats = arr => {
    if (!arr.length) return { count: 0, avg: 0, p95: 0, max: 0 };
    const s = arr.slice().sort((a, b) => a - b);
    const avg = s.reduce((a, b) => a + b, 0) / s.length;
    const p95 = s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
    return {
      count: s.length,
      avg: +avg.toFixed(3),
      p95: +p95.toFixed(3),
      max: +s[s.length - 1].toFixed(3)
    };
  };

  const getInkTarget = () => document.querySelector('#ink-active') || document.querySelector('#ink');
  const stage = document.querySelector('#stage');

  function stageToClient(lx, ly) {
    const r = stage.getBoundingClientRect();
    return {
      clientX: r.left + (lx / 1920) * r.width,
      clientY: r.top + (ly / 1080) * r.height
    };
  }

  function makePtrEvent(type, opts) {
    const pos = stageToClient(opts.x, opts.y);
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: opts.pointerId ?? 1,
      pointerType: opts.pointerType ?? 'pen',
      isPrimary: true,
      button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' ? 0 : (opts.buttons ?? 1),
      clientX: pos.clientX,
      clientY: pos.clientY,
      pressure: opts.pressure ?? (type === 'pointerup' ? 0 : 0.5)
    });
    if (opts.coalesced && opts.coalesced.length) {
      ev.getCoalescedEvents = () => opts.coalesced.map(c => {
        const cp = stageToClient(c.x, c.y);
        return new PointerEvent('pointermove', {
          bubbles: false,
          pointerId: opts.pointerId ?? 1,
          pointerType: opts.pointerType ?? 'pen',
          clientX: cp.clientX,
          clientY: cp.clientY,
          pressure: c.pressure ?? 0.5
        });
      });
    }
    return ev;
  }

  function drawSyntheticStroke(points, pointerId = 10) {
    const target = getInkTarget();
    const moveTimes = [];
    const t0 = performance.now();
    target.dispatchEvent(makePtrEvent('pointerdown', { ...points[0], pointerId }));
    const downTime = performance.now() - t0;
    for (let i = 1; i < points.length; i++) {
      const m0 = performance.now();
      target.dispatchEvent(makePtrEvent('pointermove', { ...points[i], pointerId }));
      moveTimes.push(performance.now() - m0);
    }
    const u0 = performance.now();
    const last = points[points.length - 1];
    target.dispatchEvent(makePtrEvent('pointerup', { x: last.x, y: last.y, pressure: 0, pointerId }));
    const upTime = performance.now() - u0;
    return { downTime, moveTimes, upTime };
  }

  function genWaveStroke(seed, count = 30) {
    const pts = [];
    const bx = 180 + (seed % 14) * 110;
    const by = 160 + (Math.floor(seed / 14) % 7) * 95;
    for (let i = 0; i < count; i++) {
      pts.push({
        x: bx + i * 3.2,
        y: by + Math.sin(i * 0.4 + seed) * 18,
        pressure: 0.35 + 0.4 * Math.abs(Math.sin(i * 0.25))
      });
    }
    return pts;
  }

  // Navigate to Scene 3 (interactive unit circle) and jump to pi
  const nextBtn = document.querySelector('[data-k=next]');
  for (let i = 0; i < 20; i++) {
    if (stage.className === 'sc3') break;
    nextBtn.click();
    await sleep(30);
  }
  const chips = document.querySelectorAll('#chips button');
  if (chips[2]) chips[2].click(); // t = pi
  // Wait for scene transition lerp to settle
  await sleep(1600);

  const report = {};

  // 1. Static Scene 3 idle measurement (1.2s)
  window.__PERF__.reset();
  window.__PERF__.recordingRaf = true;
  await sleep(1200);
  window.__PERF__.recordingRaf = false;
  report.staticIdle = {
    svgSetAttr: window.__PERF__.svgSetAttr,
    canvasClearRect: window.__PERF__.canvasClearRect,
    rafFrames: window.__PERF__.rafTimes.length,
    rafDelta: stats(window.__PERF__.rafTimes),
    dropped60Hz: window.__PERF__.rafTimes.filter(d => d > 20).length,
    longTasks: window.__PERF__.longTasks
  };

  // 2. Static Scene 3 fast writing (20 strokes x 30 pts)
  window.__PERF__.reset();
  const staticMoveTimes = [];
  const staticDownTimes = [];
  const staticUpTimes = [];
  for (let s = 0; s < 20; s++) {
    const r = drawSyntheticStroke(genWaveStroke(s, 30), 100 + s);
    staticDownTimes.push(r.downTime);
    staticUpTimes.push(r.upTime);
    staticMoveTimes.push(...r.moveTimes);
  }
  report.staticWriting20 = {
    downMs: stats(staticDownTimes),
    moveMs: stats(staticMoveTimes),
    upMs: stats(staticUpTimes),
    svgSetAttr: window.__PERF__.svgSetAttr,
    canvasClearRect: window.__PERF__.canvasClearRect,
    canvasStroke: window.__PERF__.canvasStroke,
    canvasFill: window.__PERF__.canvasFill
  };

  // 3. Animating Scene 3 (Play + Merge) + writing
  document.querySelector('#pl').click(); // Play
  await sleep(100);
  window.__PERF__.reset();
  window.__PERF__.recordingRaf = true;
  const animMoveTimes = [];
  for (let s = 0; s < 15; s++) {
    if (s === 7) document.querySelector('#mg').click(); // Merge mid-writing
    const r = drawSyntheticStroke(genWaveStroke(20 + s, 30), 200 + s);
    animMoveTimes.push(...r.moveTimes);
    await sleep(32);
  }
  window.__PERF__.recordingRaf = false;
  document.querySelector('#pl').click(); // Pause
  document.querySelector('#mg').click(); // Split back
  await sleep(1200);
  report.animatingWriting = {
    moveMs: stats(animMoveTimes),
    svgSetAttr: window.__PERF__.svgSetAttr,
    canvasClearRect: window.__PERF__.canvasClearRect,
    rafDelta: stats(window.__PERF__.rafTimes),
    dropped60Hz: window.__PERF__.rafTimes.filter(d => d > 20).length,
    longTasks: window.__PERF__.longTasks
  };

  // 4. Heavy history tests: 0, 100, 500, 1000 strokes
  document.querySelector('#cn').click(); // Clear Notes
  await sleep(50);

  report.heavyHistory = {};
  let totalSeeded = 0;
  for (const targetCount of [0, 100, 500, 1000]) {
    while (totalSeeded < targetCount) {
      drawSyntheticStroke(genWaveStroke(totalSeeded, 25), 1000 + totalSeeded);
      totalSeeded++;
    }
    await sleep(50);

    // 4a. Measure normal writing on top of N strokes
    window.__PERF__.reset();
    const mTimes = [];
    const uTimes = [];
    for (let k = 0; k < 5; k++) {
      const r = drawSyntheticStroke(genWaveStroke(totalSeeded++, 25), 5000 + totalSeeded);
      mTimes.push(...r.moveTimes);
      uTimes.push(r.upTime);
    }
    const writeClearRect = window.__PERF__.canvasClearRect;
    const writeStaticClearRect = window.__PERF__.staticClearRect;
    const writeStrokeCalls = window.__PERF__.canvasStroke;
    const jsHeapUsedMB = performance.memory
      ? +(performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(2)
      : null;

    // 4b. Measure UI toggle (Play -> Pause) on top of N strokes
    window.__PERF__.reset();
    const ui0 = performance.now();
    document.querySelector('#pl').click();
    document.querySelector('#pl').click();
    const uiToggleMs = +(performance.now() - ui0).toFixed(3);
    const uiClearRect = window.__PERF__.canvasClearRect;

    // 4c. Measure hardware-eraser swipe across canvas (20 moves)
    window.__PERF__.reset();
    const target = getInkTarget();
    const erMoveTimes = [];
    target.dispatchEvent(makePtrEvent('pointerdown', { x: 180, y: 200, buttons: 32, pointerId: 9000 + targetCount }));
    for (let i = 1; i <= 20; i++) {
      const e0 = performance.now();
      target.dispatchEvent(makePtrEvent('pointermove', { x: 180 + i * 70, y: 200 + (i % 3) * 30, buttons: 32, pointerId: 9000 + targetCount }));
      erMoveTimes.push(performance.now() - e0);
    }
    target.dispatchEvent(makePtrEvent('pointerup', { x: 1580, y: 200, buttons: 0, pointerId: 9000 + targetCount }));
    await sleep(30); // allow rAF-batched redraw if any
    const erClearRect = window.__PERF__.canvasClearRect;

    // Undo the erase so stroke count stays near targetCount
    // (Use 2-finger tap or leave as-is; here we just note it)
    report.heavyHistory[targetCount] = {
      writeMoveMs: stats(mTimes),
      writeUpMs: stats(uTimes),
      writeStrokeCalls,
      writeClearRect,
      writeStaticClearRect,
      uiToggleMs,
      uiClearRect,
      eraserMoveMs: stats(erMoveTimes),
      eraserClearRect: erClearRect,
      jsHeapUsedMB
    };
  }

  // 5. Functional checks: short stroke (1-pt dot & 2-pt tail in pointerup)
  document.querySelector('#cn').click();
  await sleep(50);
  const target = getInkTarget();
  const staticCv = document.querySelector('#ink-static') || document.querySelector('#ink');

  // 1-point dot at (500, 500)
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 500, y: 500, pressure: 0.6, pointerId: 777 }));
  target.dispatchEvent(makePtrEvent('pointerup', { x: 500, y: 500, pressure: 0, pointerId: 777 }));
  await sleep(30);

  // Check pixel alpha around (500, 500) on static canvas
  const sctx = staticCv.getContext('2d');
  const sx = Math.round((500 / 1920) * staticCv.width);
  const sy = Math.round((500 / 1080) * staticCv.height);
  const dotPixels = sctx.getImageData(Math.max(0, sx - 10), Math.max(0, sy - 10), 21, 21).data;
  let dotNonZero = 0;
  for (let i = 3; i < dotPixels.length; i += 4) if (dotPixels[i] > 20) dotNonZero++;

  // Tail-in-pointerup stroke: pointerdown at (600, 500), pointerup at (630, 500) with NO pointermove!
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 600, y: 500, pressure: 0.6, pointerId: 778 }));
  target.dispatchEvent(makePtrEvent('pointerup', { x: 630, y: 500, pressure: 0, pointerId: 778 }));
  await sleep(30);
  const tx = Math.round((625 / 1920) * staticCv.width);
  const ty = Math.round((500 / 1080) * staticCv.height);
  const tailPixels = sctx.getImageData(Math.max(0, tx - 6), Math.max(0, ty - 6), 13, 13).data;
  let tailNonZero = 0;
  for (let i = 3; i < tailPixels.length; i += 4) if (tailPixels[i] > 20) tailNonZero++;

  // Long-press 200ms eraser check on empty spot (should NOT clear static canvas!)
  window.__PERF__.reset();
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 900, y: 300, pressure: 0.5, pointerId: 779 }));
  await sleep(250);
  const eriVisible = document.querySelector('#eri').style.display === 'block';
  const holdTriggerStaticClear = window.__PERF__.staticClearRect;
  const holdTriggerActiveClear = window.__PERF__.activeClearRect;
  target.dispatchEvent(makePtrEvent('pointerup', { x: 900, y: 300, pressure: 0, pointerId: 779 }));
  await sleep(30);
  const eriHiddenAfter = document.querySelector('#eri').style.display === 'none';

  // Moving pen cancels long-press eraser (even if held > 250ms after moving)
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 800, y: 300, pressure: 0.5, pointerId: 780 }));
  target.dispatchEvent(makePtrEvent('pointermove', { x: 830, y: 300, pressure: 0.5, pointerId: 780 }));
  await sleep(250);
  const eriActivatedAfterMove = document.querySelector('#eri').style.display === 'block';
  target.dispatchEvent(makePtrEvent('pointerup', { x: 830, y: 300, pressure: 0, pointerId: 780 }));
  // Duplicate lostpointercapture after pointerup must NOT break anything
  target.dispatchEvent(makePtrEvent('lostpointercapture', { x: 830, y: 300, pressure: 0, pointerId: 780 }));
  await sleep(30);

  // Check pixel helper
  const countInkAt = (lx, ly, rad = 12) => {
    const px = Math.round((lx / 1920) * staticCv.width);
    const py = Math.round((ly / 1080) * staticCv.height);
    const d = sctx.getImageData(Math.max(0, px - rad), Math.max(0, py - rad), rad * 2 + 1, rad * 2 + 1).data;
    let c = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 20) c++;
    return c;
  };

  // Two-finger tap = Undo, Three-finger tap = Redo
  const beforeUndo = countInkAt(815, 300);
  // 2-finger tap
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 200, y: 200, pointerType: 'touch', pointerId: 901 }));
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 260, y: 200, pointerType: 'touch', pointerId: 902 }));
  target.dispatchEvent(makePtrEvent('pointerup', { x: 200, y: 200, pointerType: 'touch', pointerId: 901 }));
  target.dispatchEvent(makePtrEvent('pointerup', { x: 260, y: 200, pointerType: 'touch', pointerId: 902 }));
  await sleep(30);
  const afterUndo = countInkAt(815, 300);

  // 3-finger tap = Redo
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 200, y: 200, pointerType: 'touch', pointerId: 903 }));
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 260, y: 200, pointerType: 'touch', pointerId: 904 }));
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 320, y: 200, pointerType: 'touch', pointerId: 905 }));
  target.dispatchEvent(makePtrEvent('pointerup', { x: 200, y: 200, pointerType: 'touch', pointerId: 903 }));
  target.dispatchEvent(makePtrEvent('pointerup', { x: 260, y: 200, pointerType: 'touch', pointerId: 904 }));
  target.dispatchEvent(makePtrEvent('pointerup', { x: 320, y: 200, pointerType: 'touch', pointerId: 905 }));
  await sleep(30);
  const afterRedo = countInkAt(815, 300);

  // Palm rejection during pen writing
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 400, y: 700, pointerType: 'pen', pressure: 0.6, pointerId: 910 }));
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 700, y: 700, pointerType: 'touch', pointerId: 911 })); // palm!
  target.dispatchEvent(makePtrEvent('pointermove', { x: 460, y: 700, pointerType: 'pen', pressure: 0.6, pointerId: 910 }));
  target.dispatchEvent(makePtrEvent('pointerup', { x: 700, y: 700, pointerType: 'touch', pointerId: 911 }));
  target.dispatchEvent(makePtrEvent('pointerup', { x: 460, y: 700, pointerType: 'pen', pressure: 0, pointerId: 910 }));
  await sleep(30);
  const palmPenSurvived = countInkAt(430, 700) > 0;
  const palmLeftNoDot = countInkAt(700, 700) === 0;

  // Mouse drawing works
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 300, y: 600, pointerType: 'mouse', pointerId: 920 }));
  target.dispatchEvent(makePtrEvent('pointermove', { x: 350, y: 600, pointerType: 'mouse', pointerId: 920 }));
  target.dispatchEvent(makePtrEvent('pointerup', { x: 350, y: 600, pointerType: 'mouse', pointerId: 920 }));
  await sleep(30);
  const mouseDrew = countInkAt(325, 600) > 0;

  // Scene switch commits in-progress stroke & isolates scenes
  target.dispatchEvent(makePtrEvent('pointerdown', { x: 1100, y: 600, pointerType: 'pen', pressure: 0.6, pointerId: 930 }));
  target.dispatchEvent(makePtrEvent('pointermove', { x: 1160, y: 600, pointerType: 'pen', pressure: 0.6, pointerId: 930 }));
  // Switch scene to sc4 BEFORE pointerup
  document.querySelector('[data-k=next]').click();
  await sleep(50);
  const sc4Clean = countInkAt(1130, 600) === 0;
  // Switch back to sc3
  document.querySelector('[data-k=prev]').click();
  await sleep(50);
  const sc3CommittedActiveStroke = countInkAt(1130, 600) > 0;

  report.functional = {
    dotNonZeroPixels: dotNonZero,
    tailInPointerupNonZeroPixels: tailNonZero,
    longPressEraserActivated: eriVisible,
    longPressEraserHiddenAfterUp: eriHiddenAfter,
    longPressHoldTriggerStaticClear: holdTriggerStaticClear,
    longPressHoldTriggerActiveClear: holdTriggerActiveClear,
    longPressCancelledOnMove: !eriActivatedAfterMove,
    twoFingerUndoWorked: beforeUndo > 0 && afterUndo === 0,
    threeFingerRedoWorked: afterRedo > 0,
    palmPenSurvived,
    palmLeftNoDot,
    mouseDrew,
    sceneSwitchIsolated: sc4Clean,
    sceneSwitchCommittedActive: sc3CommittedActiveStroke,
    canvasBackingSize: [staticCv.width, staticCv.height]
  };

  return report;
})();
`;

async function main() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'math-gemini-perf-'));
  const server = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
    stdio: 'ignore'
  });

  let chrome;
  let cdp;
  try {
    await waitForServer(`http://127.0.0.1:${PORT}/`);
    chrome = spawn(CHROME_PATH, [
      '--headless=new',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1280,800',
      '--force-device-scale-factor=2',
      '--disable-gpu-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank'
    ], { stdio: 'ignore' });

    let targets = null;
    for (let i = 0; i < 40; i++) {
      try {
        targets = await httpGetJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
        if (targets && targets.length) break;
      } catch {}
      await sleep(150);
    }
    const pageTarget = targets.find(t => t.type === 'page') || targets[0];
    cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENTATION_SCRIPT });
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
    await sleep(1200);

    const result = await cdp.eval(BENCH_RUN_SCRIPT);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    if (cdp) cdp.close();
    if (chrome) chrome.kill();
    server.kill();
    await sleep(300);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
