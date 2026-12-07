import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = 3462;
const CDP_PORT = 9293;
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
      await sleep(120);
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

const REGRESSION_SCRIPT = `
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const { INK_CONFIG } = await import('/js/ink-engine.js');
  const stage = document.querySelector('#stage');
  const staticCv = document.querySelector('#ink-static');
  const activeCv = document.querySelector('#ink-active');
  const sctx = staticCv.getContext('2d');
  const actx = activeCv.getContext('2d');
  const eri = document.querySelector('#eri');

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

  function countInkAt(lx, ly, rad = 10) {
    const px = Math.round((lx / 1920) * staticCv.width);
    const py = Math.round((ly / 1080) * staticCv.height);
    const d = sctx.getImageData(Math.max(0, px - rad), Math.max(0, py - rad), rad * 2 + 1, rad * 2 + 1).data;
    let c = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 20) c++;
    return c;
  }

  function snapshotComposite(rx, ry, rw, rh) {
    const c = document.createElement('canvas');
    c.width = rw;
    c.height = rh;
    const g = c.getContext('2d');
    g.drawImage(staticCv, rx, ry, rw, rh, 0, 0, rw, rh);
    g.drawImage(activeCv, rx, ry, rw, rh, 0, 0, rw, rh);
    return g.getImageData(0, 0, rw, rh).data;
  }

  function snapshotStatic(rx, ry, rw, rh) {
    return sctx.getImageData(rx, ry, rw, rh).data;
  }

  function compareRGBA(a, b, tol = 2) {
    let diffPixels = 0;
    let maxChannelDiff = 0;
    for (let i = 0; i < a.length; i += 4) {
      const d = Math.max(
        Math.abs(a[i] - b[i]),
        Math.abs(a[i + 1] - b[i + 1]),
        Math.abs(a[i + 2] - b[i + 2]),
        Math.abs(a[i + 3] - b[i + 3])
      );
      if (d > maxChannelDiff) maxChannelDiff = d;
      if (d > tol) diffPixels++;
    }
    return { diffPixels, maxChannelDiff };
  }

  const results = {};

  // 1. Canvas config & compatibility checks
  results.useDesynchronized = INK_CONFIG.USE_DESYNCHRONIZED;
  results.staticAlpha = sctx.getContextAttributes ? sctx.getContextAttributes().alpha : true;
  results.activeAlpha = actx.getContextAttributes ? actx.getContextAttributes().alpha : true;
  results.activeDesyncAttr = actx.getContextAttributes ? Boolean(actx.getContextAttributes().desynchronized) : false;

  // 2. Live vs Committed vs Full-Replay pixel consistency test
  document.querySelector('#cn').click();
  await sleep(30);
  const pts = [
    { x: 300, y: 300, pressure: 0.3 },
    { x: 340, y: 260, pressure: 0.5 },
    { x: 390, y: 360, pressure: 0.85 },
    { x: 450, y: 250, pressure: 0.4 },
    { x: 520, y: 350, pressure: 0.7 },
    { x: 560, y: 290, pressure: 0.55 },
    { x: 610, y: 340, pressure: 0.65 }
  ];
  activeCv.dispatchEvent(makePtrEvent('pointerdown', { ...pts[0], pointerId: 101 }));
  for (let i = 1; i < pts.length; i++) {
    activeCv.dispatchEvent(makePtrEvent('pointermove', { ...pts[i], pointerId: 101 }));
  }

  const rx = Math.max(0, Math.floor((260 / 1920) * staticCv.width));
  const ry = Math.max(0, Math.floor((220 / 1080) * staticCv.height));
  const rw = Math.min(staticCv.width - rx, Math.ceil((390 / 1920) * staticCv.width));
  const rh = Math.min(staticCv.height - ry, Math.ceil((180 / 1080) * staticCv.height));

  // Capture live composite BEFORE pointerup
  const liveBeforeUp = snapshotComposite(rx, ry, rw, rh);

  // Dispatch pointerup -> commits final tail
  const lastPt = pts[pts.length - 1];
  activeCv.dispatchEvent(makePtrEvent('pointerup', { x: lastPt.x, y: lastPt.y, pressure: 0, pointerId: 101 }));
  await sleep(20);
  const committedAfterUp = snapshotStatic(rx, ry, rw, rh);

  // Force full vector replay via Undo + Redo (or Clear + Undo)
  document.querySelector('#cn').click();
  await sleep(20);
  // 2-finger undo restores via renderStaticImmediate() -> _renderStrokeToCtx()
  activeCv.dispatchEvent(makePtrEvent('pointerdown', { x: 100, y: 100, pointerType: 'touch', pointerId: 201 }));
  activeCv.dispatchEvent(makePtrEvent('pointerdown', { x: 150, y: 100, pointerType: 'touch', pointerId: 202 }));
  activeCv.dispatchEvent(makePtrEvent('pointerup', { x: 100, y: 100, pointerType: 'touch', pointerId: 201 }));
  activeCv.dispatchEvent(makePtrEvent('pointerup', { x: 150, y: 100, pointerType: 'touch', pointerId: 202 }));
  await sleep(20);
  const replayedStatic = snapshotStatic(rx, ry, rw, rh);

  results.liveVsCommitted = compareRGBA(liveBeforeUp, committedAfterUp, 2);
  results.committedVsReplay = compareRGBA(committedAfterUp, replayedStatic, 2);
  results.liveVsReplay = compareRGBA(liveBeforeUp, replayedStatic, 2);

  // 3. Coalesced events test
  document.querySelector('#cn').click();
  await sleep(20);
  activeCv.dispatchEvent(makePtrEvent('pointerdown', { x: 200, y: 500, pressure: 0.5, pointerId: 102 }));
  activeCv.dispatchEvent(makePtrEvent('pointermove', {
    x: 260, y: 500, pressure: 0.5, pointerId: 102,
    coalesced: [
      { x: 220, y: 530, pressure: 0.6 },
      { x: 240, y: 530, pressure: 0.6 },
      { x: 260, y: 500, pressure: 0.5 }
    ]
  }));
  activeCv.dispatchEvent(makePtrEvent('pointerup', { x: 260, y: 500, pressure: 0, pointerId: 102 }));
  await sleep(20);
  results.coalescedMidPointDrawn = countInkAt(230, 525) > 0;

  // 4. Bezier eraser geometry & multi-stroke single-undo transaction
  document.querySelector('#cn').click();
  await sleep(20);
  // Sharp V-stroke: (300, 400) -> (400, 200) -> (500, 400).
  // Midpoints: m1=(350, 300), m2=(450, 300), quad apex at t=0.5 is (400, 250).
  // Control vertex (400, 200) is 50px ABOVE the rendered curve apex (400, 250)!
  activeCv.dispatchEvent(makePtrEvent('pointerdown', { x: 300, y: 400, pressure: 0.5, pointerId: 103 }));
  activeCv.dispatchEvent(makePtrEvent('pointermove', { x: 400, y: 200, pressure: 0.5, pointerId: 103 }));
  activeCv.dispatchEvent(makePtrEvent('pointermove', { x: 500, y: 400, pressure: 0.5, pointerId: 103 }));
  activeCv.dispatchEvent(makePtrEvent('pointerup', { x: 500, y: 400, pressure: 0, pointerId: 103 }));
  // Second stroke at y=550
  activeCv.dispatchEvent(makePtrEvent('pointerdown', { x: 350, y: 550, pressure: 0.5, pointerId: 104 }));
  activeCv.dispatchEvent(makePtrEvent('pointermove', { x: 450, y: 550, pressure: 0.5, pointerId: 104 }));
  activeCv.dispatchEvent(makePtrEvent('pointerup', { x: 450, y: 550, pressure: 0, pointerId: 104 }));
  await sleep(20);

  // Tap hardware eraser at empty space (400, 205) — near control point, 45px away from actual curve apex (400, 250)
  activeCv.dispatchEvent(makePtrEvent('pointerdown', { x: 400, y: 205, buttons: 32, pointerId: 105 }));
  activeCv.dispatchEvent(makePtrEvent('pointerup', { x: 400, y: 205, buttons: 0, pointerId: 105 }));
  await sleep(30);
  results.eraserDidNotFalseHitControlCorner = countInkAt(400, 250) > 0;

  // Now swipe eraser through BOTH the real Bezier apex (400, 250) and the second stroke (400, 550) in one gesture
  activeCv.dispatchEvent(makePtrEvent('pointerdown', { x: 400, y: 250, buttons: 32, pointerId: 106 }));
  activeCv.dispatchEvent(makePtrEvent('pointermove', { x: 400, y: 550, buttons: 32, pointerId: 106 }));
  activeCv.dispatchEvent(makePtrEvent('pointerup', { x: 400, y: 550, buttons: 0, pointerId: 106 }));
  await sleep(40);
  const bothErased = countInkAt(400, 250) === 0 && countInkAt(400, 550) === 0;

  // Single 2-finger Undo must restore BOTH erased strokes
  activeCv.dispatchEvent(makePtrEvent('pointerdown', { x: 100, y: 100, pointerType: 'touch', pointerId: 211 }));
  activeCv.dispatchEvent(makePtrEvent('pointerdown', { x: 160, y: 100, pointerType: 'touch', pointerId: 212 }));
  activeCv.dispatchEvent(makePtrEvent('pointerup', { x: 100, y: 100, pointerType: 'touch', pointerId: 211 }));
  activeCv.dispatchEvent(makePtrEvent('pointerup', { x: 160, y: 100, pointerType: 'touch', pointerId: 212 }));
  await sleep(30);
  const bothRestoredByOneUndo = countInkAt(400, 250) > 0 && countInkAt(400, 550) > 0;
  results.eraserHitCurveAndBatchUndo = bothErased && bothRestoredByOneUndo;

  // 5. Window blur commits active stroke cleanly
  document.querySelector('#cn').click();
  await sleep(20);
  activeCv.dispatchEvent(makePtrEvent('pointerdown', { x: 700, y: 400, pressure: 0.6, pointerId: 107 }));
  activeCv.dispatchEvent(makePtrEvent('pointermove', { x: 760, y: 400, pressure: 0.6, pointerId: 107 }));
  window.dispatchEvent(new Event('blur'));
  await sleep(20);
  results.blurCommittedStroke = countInkAt(730, 400) > 0;

  // 6. Canvas contextlost + contextrestored restores vector strokes without loss
  staticCv.dispatchEvent(new Event('contextlost', { cancelable: true }));
  // Simulate cleared canvas while lost
  sctx.clearRect(0, 0, 1920, 1080);
  const clearedDuringLost = countInkAt(730, 400) === 0;
  staticCv.dispatchEvent(new Event('contextrestored'));
  await sleep(20);
  const restoredAfterContext = countInkAt(730, 400) > 0;
  results.contextRecoveryWorked = clearedDuringLost && restoredAfterContext;

  // 7. All 6 math scenes & 30 states regression check + 6-scene ink isolation
  const nextBtn = document.querySelector('[data-k=next]');
  const prevBtn = document.querySelector('[data-k=prev]');

  // Draw a marker stroke on Scene 0 before stepping through all 30 states
  document.querySelector('#cn').click();
  await sleep(20);
  activeCv.dispatchEvent(makePtrEvent('pointerdown', { x: 400, y: 500, pressure: 0.6, pointerId: 120 }));
  activeCv.dispatchEvent(makePtrEvent('pointermove', { x: 460, y: 500, pressure: 0.6, pointerId: 120 }));
  activeCv.dispatchEvent(makePtrEvent('pointerup', { x: 460, y: 500, pressure: 0, pointerId: 120 }));
  await sleep(20);
  const sc0HasInk = countInkAt(430, 500) > 0;

  const seenStates = new Set([stage.className.split(' ').slice(0, 2).join(' ')]);
  const seenScenes = new Set([stage.className.split(' ')[0]]);
  for (let i = 0; i < 40; i++) {
    if (nextBtn.disabled) break;
    nextBtn.click();
    const parts = stage.className.split(' ');
    seenScenes.add(parts[0]);
    seenStates.add(parts.slice(0, 2).join(' '));
  }
  results.allSixScenesReached = ['sc0', 'sc1', 'sc2', 'sc3', 'sc4', 'sc5'].every(c => seenScenes.has(c));
  results.totalStatesCount = seenStates.size;
  results.endNextDisabled = nextBtn.disabled;
  results.sc5InkClean = countInkAt(430, 500) === 0;

  // Navigate back to sc4 s2 (target slow-mo) and verify 2 chips + exact auto-pause at x = 5 m
  while (!stage.className.startsWith('sc4 s2') && !prevBtn.disabled) {
    prevBtn.click();
  }
  const chips = Array.from(document.querySelectorAll('#chips button'));
  const visibleChipsSc4 = chips.filter(b => b.style.display !== 'none').length;
  // Trigger fresh forward transition sc4 s1 -> sc4 s2 to launch slow-mo
  prevBtn.click();
  await sleep(30);
  nextBtn.click();
  await sleep(2700); // wait for 2.4s slow-mo to auto-pause at T5 = 5/21
  const sl = document.querySelector('#sl');
  const pl = document.querySelector('#pl');
  const rdText = document.querySelector('#rd').textContent;
  results.targetAutoPaused =
    visibleChipsSc4 === 2 &&
    Math.abs(Number(sl.value) - 5 / 21) < 1e-4 &&
    pl.textContent === 'Play' &&
    rdText.includes('5.00 m');

  // Navigate back to sc3 s6 (full trajectory) and verify 4 chips, Apex jump, Play/Pause, Reset
  while (!stage.className.startsWith('sc3 s6') && !prevBtn.disabled) {
    prevBtn.click();
  }
  const visibleChipsSc3 = chips.filter(b => b.style.display !== 'none').length;
  chips[2].click(); // Apex
  await sleep(40);
  const apexT = (21 * Math.sqrt(3)) / 10;
  const chipSetApex = Math.abs(Number(sl.value) - apexT) < 0.01;
  const apexReadoutOk = document.querySelector('#rd').textContent.includes('69.15');
  pl.click();
  const playLabel = pl.textContent;
  pl.click();
  const pauseLabel = pl.textContent;
  results.scene4ControlsOk =
    visibleChipsSc3 === 4 && chipSetApex && apexReadoutOk && playLabel === 'Pause' && pauseLabel === 'Play';

  // Return all the way to sc0 s0 and verify Scene 0 ink is still intact
  while (!prevBtn.disabled) prevBtn.click();
  await sleep(30);
  results.sixSceneInkIsolated = sc0HasInk && results.sc5InkClean && countInkAt(430, 500) > 0;

  return results;
})();
`;

test('Ink engine geometry consistency, eraser Bezier accuracy, context recovery, and 6 projectile scenes', async t => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'math-gemini-reg-'));
  const srv = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
    stdio: 'ignore'
  });

  let chrome;
  let cdp;
  t.after(async () => {
    if (cdp) cdp.close();
    if (chrome) chrome.kill();
    srv.kill();
    await sleep(300);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  });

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
  const pageTarget = targets.find(x => x.type === 'page') || targets[0];
  cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
  await sleep(1000);

  const r = await cdp.eval(REGRESSION_SCRIPT);

  assert.equal(r.useDesynchronized, false, 'USE_DESYNCHRONIZED must remain false');
  assert.equal(r.staticAlpha, true, 'Static canvas must keep alpha: true');
  assert.equal(r.activeAlpha, true, 'Active canvas must keep alpha: true');
  assert.equal(r.activeDesyncAttr, false, 'Active canvas context must not be desynchronized');

  assert.equal(r.liveVsCommitted.diffPixels, 0, `Live vs committed must match (diff=${JSON.stringify(r.liveVsCommitted)})`);
  assert.equal(r.committedVsReplay.diffPixels, 0, `Committed vs replay must match (diff=${JSON.stringify(r.committedVsReplay)})`);
  assert.equal(r.liveVsReplay.diffPixels, 0, `Live vs replay must match (diff=${JSON.stringify(r.liveVsReplay)})`);

  assert.equal(r.coalescedMidPointDrawn, true, 'Coalesced events must be rendered');
  assert.equal(r.eraserDidNotFalseHitControlCorner, true, 'Eraser must not falsely hit empty control vertex outside Bezier curve');
  assert.equal(r.eraserHitCurveAndBatchUndo, true, 'Eraser must hit Bezier curve and undo batch in 1 transaction');
  assert.equal(r.blurCommittedStroke, true, 'Window blur must commit active stroke');
  assert.equal(r.contextRecoveryWorked, true, 'Canvas contextrestored must recover strokes from vector store');
  assert.equal(r.allSixScenesReached, true, 'All 6 projectile motion scenes must be reachable');
  assert.equal(r.totalStatesCount, 30, 'All 30 presentation states must be reachable');
  assert.equal(r.endNextDisabled, true, 'Next must be disabled at final state (sc5 s5)');
  assert.equal(r.targetAutoPaused, true, 'Scene 5 must auto-pause at x = 5 m (t = 5/21 s) with 2 jump chips');
  assert.equal(r.scene4ControlsOk, true, 'Scene 4 controls (Play/Pause, 4 jump chips, Apex 69.15 m) must work');
  assert.equal(r.sixSceneInkIsolated, true, '6 scenes must preserve independent ink layers');
});
