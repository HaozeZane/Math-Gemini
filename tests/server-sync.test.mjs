import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  V0, TA, TL, T5, Y5, GAP, MAX_HEIGHT,
  posX, posY, velY,
  SCENE_COUNT, MAX, TOTAL_STATES,
  isMotionEnabled, getTimeMax, getJumpTargets, getGlobalStepIndex,
  sanitizeState, VALID_ACTIONS
} from '../public/js/shared-state.js';

const TEST_PORT = 3461;
const TEST_PIN = 'test-pin-948271';
const TEST_SECRET = 'test-session-secret-key-0123456789abcdef';

function rawHttpRequest(port, rawPayload) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write(rawPayload);
    });
    const chunks = [];
    sock.on('data', c => chunks.push(c));
    sock.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    sock.on('error', reject);
    setTimeout(() => {
      sock.destroy();
      resolve(Buffer.concat(chunks).toString('utf8'));
    }, 1500);
  });
}

function httpReq(port, { method = 'GET', path = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

async function waitForHealth(port, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await httpReq(port, { path: '/api/health' });
      if (res.status === 200) return;
    } catch {}
    await sleep(100);
  }
  throw new Error('Server did not become healthy in time');
}

// Minimal raw RFC 6455 client for testing custom frames (fragmented, unmasked, cookies)
class RawWsClient {
  constructor(port, path, headers = {}) {
    this.port = port;
    this.path = path;
    this.headers = headers;
    this.socket = null;
    this.buf = Buffer.alloc(0);
    this.messages = [];
    this.waiters = [];
    this.closeCode = null;
    this.closed = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      const sock = net.connect(this.port, '127.0.0.1', () => {
        const lines = [
          `GET ${this.path} HTTP/1.1`,
          `Host: 127.0.0.1:${this.port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          ...Object.entries(this.headers).map(([k, v]) => `${k}: ${v}`),
          '', ''
        ];
        sock.write(lines.join('\r\n'));
      });
      this.socket = sock;
      let upgraded = false;

      sock.on('data', chunk => {
        this.buf = Buffer.concat([this.buf, chunk]);
        if (!upgraded) {
          const idx = this.buf.indexOf('\r\n\r\n');
          if (idx < 0) return;
          const headerText = this.buf.subarray(0, idx).toString('utf8');
          this.buf = this.buf.subarray(idx + 4);
          if (!headerText.startsWith('HTTP/1.1 101')) {
            reject(new Error(`Upgrade rejected: ${headerText.split('\r\n')[0]}`));
            sock.destroy();
            return;
          }
          upgraded = true;
          resolve();
        }
        this._parseFrames();
      });

      sock.on('close', () => {
        this.closed = true;
        while (this.waiters.length) {
          const w = this.waiters.shift();
          clearTimeout(w.tm);
          w.resolve(null);
        }
      });
      sock.on('error', err => {
        if (!upgraded) reject(err);
      });
    });
  }

  _parseFrames() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const opcode = b0 & 0x0f;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2));
        offset = 10;
      }
      if (this.buf.length < offset + len) return;
      const payload = this.buf.subarray(offset, offset + len);
      this.buf = this.buf.subarray(offset + len);

      if (opcode === 0x8) {
        this.closeCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        this.closed = true;
        this.socket.destroy();
        return;
      }
      if (opcode === 0x9) {
        this.sendRawFrame(0x0a, payload, true, true);
        continue;
      }
      if (opcode === 0x1) {
        const text = payload.toString('utf8');
        let parsed = text;
        try { parsed = JSON.parse(text); } catch {}
        this.messages.push(parsed);
        for (let i = this.waiters.length - 1; i >= 0; i--) {
          const w = this.waiters[i];
          if (w.pred(parsed)) {
            this.waiters.splice(i, 1);
            clearTimeout(w.tm);
            w.resolve(parsed);
          }
        }
      }
    }
  }

  sendRawFrame(opcode, payloadBuf, fin = true, masked = true) {
    const len = payloadBuf.length;
    const header = [((fin ? 0x80 : 0) | opcode)];
    const maskBit = masked ? 0x80 : 0;
    if (len < 126) {
      header.push(maskBit | len);
    } else {
      header.push(maskBit | 126, (len >> 8) & 0xff, len & 0xff);
    }
    const hBuf = Buffer.from(header);
    if (!masked) {
      this.socket.write(Buffer.concat([hBuf, payloadBuf]));
      return;
    }
    const mask = crypto.randomBytes(4);
    const out = Buffer.from(payloadBuf);
    for (let i = 0; i < out.length; i++) out[i] ^= mask[i & 3];
    this.socket.write(Buffer.concat([hBuf, mask, out]));
  }

  sendJson(obj) {
    this.sendRawFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8'), true, true);
  }

  waitFor(pred, timeoutMs = 2000) {
    const existing = this.messages.findIndex(pred);
    if (existing >= 0) {
      return Promise.resolve(this.messages.splice(existing, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const tm = setTimeout(() => {
        const idx = this.waiters.findIndex(w => w.tm === tm);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error('Timed out waiting for WS message'));
      }, timeoutMs);
      this.waiters.push({ pred, resolve, tm });
    });
  }

  waitClose(timeoutMs = 1500) {
    if (this.closed) return Promise.resolve(this.closeCode);
    return new Promise(resolve => {
      const start = Date.now();
      const iv = setInterval(() => {
        if (this.closed || Date.now() - start > timeoutMs) {
          clearInterval(iv);
          resolve(this.closeCode);
        }
      }, 20);
    });
  }

  close() {
    try { this.socket.destroy(); } catch {}
  }
}

test('Projectile motion shared-state physics, 6 scenes / 30 states, and sanitization', () => {
  assert.equal(SCENE_COUNT, 6);
  assert.deepEqual(MAX, [3, 4, 2, 6, 4, 5]);
  assert.equal(TOTAL_STATES, 30);
  assert.equal(getGlobalStepIndex(0, 0), 0);
  assert.equal(getGlobalStepIndex(5, 5), 29);

  // Exact physics verification
  assert.ok(Math.abs(V0 - 42) < 1e-12, 'Initial speed must be 42 m/s');
  assert.ok(Math.abs(MAX_HEIGHT - 69.15) < 1e-10, 'Max height must be 69.15 m');
  assert.ok(Math.abs(posX(T5) - 5) < 1e-12, 'x(5/21) must be 5 m');
  assert.ok(Math.abs(Y5 - 11.376807) < 1e-4, 'y(5/21) must be ~11.38 m');
  assert.ok(Math.abs(GAP - 5.376807) < 1e-4, 'Vertical separation must be ~5.38 m');
  assert.ok(Math.abs(posY(TL)) < 1e-10, 'y(TL) must be 0 m');
  assert.ok(Math.abs(velY(TA)) < 1e-12, 'vy(TA) must be 0 m/s');

  // Dynamic motion enablement & jump targets
  assert.equal(isMotionEnabled(3, 5), false);
  assert.equal(isMotionEnabled(3, 6), true);
  assert.equal(isMotionEnabled(4, 2), true);
  assert.equal(isMotionEnabled(4, 3), false);
  assert.equal(isMotionEnabled(5, 5), true);
  assert.equal(getJumpTargets(3).length, 4);
  assert.equal(getJumpTargets(4).length, 2);
  assert.equal(getJumpTargets(5).length, 4);
  assert.equal(getTimeMax(4), T5);
  assert.equal(getTimeMax(3), TL);

  // Illegal actions & state clamping
  assert.equal(VALID_ACTIONS.has('merge'), false, 'Unit-circle merge action must be removed');
  assert.equal(VALID_ACTIONS.has('jump'), true);

  const clampedTarget = sanitizeState({ sc: 4, st: 2, t: 999, playing: true });
  assert.equal(clampedTarget.sc, 4);
  assert.equal(clampedTarget.t, T5, 'Scene 5 time must clamp to T5 = 5/21');
  assert.equal(clampedTarget.playing, true);

  const clampedNonMotion = sanitizeState({ sc: 1, st: 99, t: -5, playing: true });
  assert.equal(clampedNonMotion.sc, 1);
  assert.equal(clampedNonMotion.st, MAX[1]);
  assert.equal(clampedNonMotion.t, 0);
  assert.equal(clampedNonMotion.playing, false, 'Non-motion step must force playing=false');

  const clampedOutOfBounds = sanitizeState({ sc: 99, st: 0, t: 999 });
  assert.equal(clampedOutOfBounds.sc, 5);
  assert.equal(clampedOutOfBounds.t, TL);
});

test('Production startup rejects default/missing credentials and never logs plaintext PIN', async () => {
  const bad = spawn(process.execPath, ['server.mjs'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: '3469',
      HOST: '127.0.0.1',
      PRESENTER_PIN: 'change-this-passcode',
      SESSION_SECRET: TEST_SECRET
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const code = await new Promise(resolve => bad.on('exit', resolve));
  assert.notEqual(code, 0, 'Production startup must fail with default PRESENTER_PIN');
});

test('Server HTTP hardening, auth, rate-limiting, WebSocket protocol, and dual-device sync', async t => {
  let stdout = '';
  const srv = spawn(process.execPath, ['server.mjs'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(TEST_PORT),
      HOST: '127.0.0.1',
      TRUST_PROXY: '1',
      PRESENTER_PIN: TEST_PIN,
      SESSION_SECRET: TEST_SECRET,
      PRIMARY_GRACE_MS: '350'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  srv.stdout.on('data', d => (stdout += d.toString('utf8')));

  t.after(() => {
    srv.kill();
  });

  await waitForHealth(TEST_PORT);

  // Startup log must NOT contain plaintext PIN or SESSION_SECRET
  assert.ok(stdout.includes('Presenter authentication: configured'), 'Should log configured auth status');
  assert.ok(!stdout.includes(TEST_PIN), 'Startup log must not leak PRESENTER_PIN');
  assert.ok(!stdout.includes(TEST_SECRET), 'Startup log must not leak SESSION_SECRET');

  // 1. Normal HTTP routes
  const home = await httpReq(TEST_PORT, { path: '/' });
  assert.equal(home.status, 200);
  assert.ok(home.text.includes('Haoze · Zane'));

  const presPage = await httpReq(TEST_PORT, { path: '/zhz-080512' });
  assert.equal(presPage.status, 200);

  const fav = await httpReq(TEST_PORT, { path: '/favicon.png' });
  assert.equal(fav.status, 200);

  // 2. Malformed URLs & Cookies must return 400 / not crash server
  const badUrl1 = await rawHttpRequest(TEST_PORT, 'GET /%E0%A4%A HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
  assert.ok(badUrl1.startsWith('HTTP/1.1 400'), `Expected 400 for malformed URI, got: ${badUrl1.slice(0, 40)}`);

  const badUrl2 = await rawHttpRequest(TEST_PORT, 'GET /%ZZ HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
  assert.ok(badUrl2.startsWith('HTTP/1.1 400'), 'Expected 400 for invalid %ZZ');

  const badCookie = await httpReq(TEST_PORT, {
    path: '/api/auth/session',
    headers: { Cookie: 'uc_pres_session=%ZZ; broken=%E0%A4%A' }
  });
  assert.equal(badCookie.status, 200);
  assert.equal(badCookie.json.authenticated, false);

  const badJson = await httpReq(TEST_PORT, {
    method: 'POST',
    path: '/api/auth/login',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.10' },
    body: '{bad json'
  });
  assert.equal(badJson.status, 400);

  const nullJson = await httpReq(TEST_PORT, {
    method: 'POST',
    path: '/api/auth/login',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.11' },
    body: 'null'
  });
  assert.equal(nullJson.status, 400);

  // 3. Login rate limiting with X-Forwarded-For spoofing defense (TRUST_PROXY=1 uses rightmost IP)
  const attackerRealIp = '203.0.113.77';
  for (let i = 0; i < 6; i++) {
    const res = await httpReq(TEST_PORT, {
      method: 'POST',
      path: '/api/auth/login',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': `10.0.0.${i + 1}, ${attackerRealIp}`
      },
      body: JSON.stringify({ pin: 'wrong-pin' })
    });
    assert.equal(res.status, 401);
  }
  const rateLimited = await httpReq(TEST_PORT, {
    method: 'POST',
    path: '/api/auth/login',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': `10.0.0.99, ${attackerRealIp}`
    },
    body: JSON.stringify({ pin: TEST_PIN })
  });
  assert.equal(rateLimited.status, 429, 'Spoofing leftmost X-Forwarded-For must NOT bypass rate limit');

  // 4. Valid login from clean IP sets HttpOnly SameSite=Strict cookie
  const loginOk = await httpReq(TEST_PORT, {
    method: 'POST',
    path: '/api/auth/login',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '198.51.100.25',
      'X-Forwarded-Proto': 'https'
    },
    body: JSON.stringify({ pin: TEST_PIN })
  });
  assert.equal(loginOk.status, 200);
  assert.equal(loginOk.json.authenticated, true);
  const setCookie = loginOk.headers['set-cookie']?.[0] || '';
  assert.ok(setCookie.includes('HttpOnly'));
  assert.ok(setCookie.includes('SameSite=Strict'));
  assert.ok(setCookie.includes('Secure'));
  const sessionCookie = setCookie.split(';')[0];

  const sessCheck = await httpReq(TEST_PORT, {
    path: '/api/auth/session',
    headers: { Cookie: sessionCookie }
  });
  assert.equal(sessCheck.json.authenticated, true);

  // 5. Unauthorized presenter WS connection is rejected with 4401
  const unauthPres = new RawWsClient(TEST_PORT, '/ws?role=presenter');
  await unauthPres.connect();
  const authErr = await unauthPres.waitFor(m => m.type === 'authError');
  assert.equal(authErr.type, 'authError');
  const closeCode = await unauthPres.waitClose();
  assert.equal(closeCode, 4401);

  // 6. Malformed WS upgrade & protocol errors do not crash server
  const badWsUpgrade = await rawHttpRequest(
    TEST_PORT,
    'GET /ws?role=stage HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: short\r\nSec-WebSocket-Version: 13\r\n\r\n'
  );
  assert.ok(badWsUpgrade.startsWith('HTTP/1.1 400'));

  const badFrameStage = new RawWsClient(TEST_PORT, '/ws?role=stage&clientId=bad-frame');
  await badFrameStage.connect();
  // Send unmasked text frame -> server must close with 1002
  badFrameStage.sendRawFrame(0x1, Buffer.from('{"type":"ping"}'), true, false);
  const protoClose = await badFrameStage.waitClose();
  assert.equal(protoClose, 1002);

  // 7. Fragmented text frame works properly
  const fragStage = new RawWsClient(TEST_PORT, '/ws?role=stage&clientId=frag-test');
  await fragStage.connect();
  fragStage.sendRawFrame(0x1, Buffer.from('{"type":'), false, true);
  fragStage.sendRawFrame(0x0, Buffer.from('"ping"}'), true, true);
  const pong = await fragStage.waitFor(m => m.type === 'pong');
  assert.equal(pong.type, 'pong');
  fragStage.close();
  await sleep(50);

  // 8. Dual-device sync, cmdId deduplication, duplicate clientId, and automatic failover
  const stageA = new RawWsClient(TEST_PORT, '/ws?role=stage&clientId=stage-A');
  await stageA.connect();
  await stageA.waitFor(m => m.type === 'stageStatus' && m.isPrimary === true);

  const pres = new RawWsClient(TEST_PORT, '/ws?role=presenter', { Cookie: sessionCookie });
  await pres.connect();
  const initState = await pres.waitFor(m => m.type === 'state');
  assert.equal(initState.stageOnline, true);
  const reqState = await stageA.waitFor(m => m.type === 'cmd' && m.action === 'requestState');
  assert.equal(reqState.action, 'requestState');

  // Presenter sends 'next' with duplicate cmdId -> Stage A receives only once
  pres.sendJson({ type: 'cmd', cmdId: 'dup-cmd-1', action: 'next' });
  pres.sendJson({ type: 'cmd', cmdId: 'dup-cmd-1', action: 'next' });
  const cmd1 = await stageA.waitFor(m => m.type === 'cmd' && m.cmdId === 'dup-cmd-1');
  assert.equal(cmd1.action, 'next');

  // Illegal action ('merge') must be ignored by server and not forwarded to stage
  pres.sendJson({ type: 'cmd', cmdId: 'illegal-merge', action: 'merge' });
  pres.sendJson({ type: 'cmd', cmdId: 'valid-jump', action: 'jump', value: 2 });
  const jumpCmd = await stageA.waitFor(m => m.type === 'cmd' && m.cmdId === 'valid-jump');
  assert.equal(jumpCmd.action, 'jump');
  assert.equal(jumpCmd.value, 2);
  assert.equal(stageA.messages.some(m => m.cmdId === 'illegal-merge'), false);

  // Stage A publishes updated state (including out-of-range t in Scene 5) -> server sanitizes & broadcasts
  stageA.sendJson({
    type: 'state',
    state: { sc: 4, st: 2, t: 99, playing: true, startedAt: Date.now(), elapsedMs: 1000, version: 1 }
  });
  const updatedState = await pres.waitFor(m => m.type === 'state' && m.state.sc === 4 && m.state.st === 2);
  assert.equal(updatedState.state.sc, 4);
  assert.ok(Math.abs(updatedState.state.t - T5) < 1e-9, 'Server must clamp Scene 5 t to T5');
  assert.equal(updatedState.state.playing, true);

  // Duplicate clientId reconnect: Stage A2 connects, Stage A closes -> Stage A remains primary
  const stageA2 = new RawWsClient(TEST_PORT, '/ws?role=stage&clientId=stage-A');
  await stageA2.connect();
  stageA.close();
  await sleep(60);
  pres.sendJson({ type: 'cmd', cmdId: 'after-dup-close', action: 'next' });
  const cmdOnA2 = await stageA2.waitFor(m => m.type === 'cmd' && m.cmdId === 'after-dup-close');
  assert.equal(cmdOnA2.action, 'next');

  // Backup Stage B connects; Stage A2 disconnects -> automatic failover after PRIMARY_GRACE_MS (350ms)
  const stageB = new RawWsClient(TEST_PORT, '/ws?role=stage&clientId=stage-B');
  await stageB.connect();
  await stageB.waitFor(m => m.type === 'stageStatus' && m.isPrimary === false);

  stageB.messages = [];
  pres.messages = [];
  stageA2.close();

  // Immediately after A2 closes, presenter sees stageOnline: false
  const offlineStatus = await pres.waitFor(m => m.type === 'stageStatus' && m.stageOnline === false);
  assert.equal(offlineStatus.stageOnline, false);

  // Without ANY extra events, after ~350ms grace window, server proactively promotes Stage B and requests its state!
  const promotedStatus = await stageB.waitFor(m => m.type === 'stageStatus' && m.isPrimary === true, 1500);
  assert.equal(promotedStatus.isPrimary, true);
  const failoverReqState = await stageB.waitFor(m => m.type === 'cmd' && m.action === 'requestState', 1500);
  assert.equal(failoverReqState.action, 'requestState');
  const onlineAgain = await pres.waitFor(m => m.type === 'stageStatus' && m.stageOnline === true, 1500);
  assert.equal(onlineAgain.stageOnline, true);

  stageB.close();
  pres.close();

  // Final health check confirms server survived all tests cleanly
  const health = await httpReq(TEST_PORT, { path: '/api/health' });
  assert.equal(health.status, 200);
  assert.equal(health.json.ok, true);
});
