import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createInitialState, sanitizeState, VALID_ACTIONS } from './public/js/shared-state.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PRESENTER_HTML = path.join(__dirname, 'private', 'presenter.html');
const FAVICON_PATH = path.join(__dirname, 'favicon.png');
const PRESENTER_ROUTE = '/zhz-080512';

/* ---------- Lightweight .env Loader ---------- */
function loadDotEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}
loadDotEnv(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';

const configuredPin = (process.env.PRESENTER_PIN || '').trim();
const PRESENTER_PIN = configuredPin || String(crypto.randomInt(100000, 1000000));
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? Buffer.from(process.env.SESSION_SECRET, 'utf8')
    : crypto.randomBytes(32);

const COOKIE_NAME = 'uc_pres_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24h

/* ---------- Auth & Rate Limiting ---------- */
const loginAttempts = new Map(); // ip -> { count, resetAt }

function getClientIp(req) {
  if (TRUST_PROXY) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function isHttps(req) {
  if (req.socket.encrypted) return true;
  if (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https') return true;
  return false;
}

function checkRateLimit(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    loginAttempts.set(ip, { count: 0, resetAt: now + 60_000 });
    return true;
  }
  return rec.count < 6;
}

function recordFailedAttempt(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
  } else {
    rec.count++;
  }
}

function clearAttempts(ip) {
  loginAttempts.delete(ip);
}

function verifyPinConstantTime(candidate) {
  if (typeof candidate !== 'string' || !candidate) return false;
  const a = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const b = crypto.createHash('sha256').update(PRESENTER_PIN, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function signSessionToken() {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = `${exp}.${crypto.randomBytes(8).toString('hex')}`;
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (typeof token !== 'string' || !token) return false;
  const lastDot = token.lastIndexOf('.');
  if (lastDot <= 0) return false;
  const payload = token.slice(0, lastDot);
  const sig = token.slice(lastDot + 1);
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  const exp = Number(payload.split('.')[0]);
  return Number.isFinite(exp) && Date.now() < exp;
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function isRequestAuthenticated(req) {
  const cookies = parseCookies(req);
  return verifySessionToken(cookies[COOKIE_NAME]);
}

function buildCookieHeader(value, maxAgeSec, secure) {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSec}`
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/* ---------- Static & API HTTP Server ---------- */
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders
  });
  res.end(body);
}

function sendFile(req, res, filePath, extraHeaders = {}) {
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  });
}

function readJsonBody(req, maxBytes = 4096) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, stageOnline: Boolean(getPrimaryStageConn()) });
    return;
  }

  if (pathname === '/api/auth/session' && req.method === 'GET') {
    sendJson(res, 200, { authenticated: isRequestAuthenticated(req) });
    return;
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      sendJson(res, 429, { authenticated: false, error: 'Too many attempts. Please wait 1 minute.' });
      return;
    }
    try {
      const body = await readJsonBody(req);
      if (!verifyPinConstantTime(String(body.pin || '').trim())) {
        recordFailedAttempt(ip);
        sendJson(res, 401, { authenticated: false, error: 'Incorrect passcode.' });
        return;
      }
      clearAttempts(ip);
      const token = signSessionToken();
      sendJson(res, 200, { authenticated: true }, {
        'Set-Cookie': buildCookieHeader(token, Math.floor(SESSION_TTL_MS / 1000), isHttps(req))
      });
    } catch (_) {
      sendJson(res, 400, { authenticated: false, error: 'Invalid request.' });
    }
    return;
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    sendJson(res, 200, { ok: true }, {
      'Set-Cookie': buildCookieHeader('', 0, isHttps(req))
    });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  if (pathname === '/' || pathname === '/index.html') {
    sendFile(req, res, path.join(PUBLIC_DIR, 'index.html'), { 'Cache-Control': 'no-cache' });
    return;
  }

  if (pathname === '/unit-circle-presentation.html') {
    res.writeHead(302, { Location: '/' });
    res.end();
    return;
  }

  if (pathname === PRESENTER_ROUTE || pathname === `${PRESENTER_ROUTE}/`) {
    sendFile(req, res, PRESENTER_HTML, {
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow'
    });
    return;
  }

  if (pathname === '/favicon.png') {
    sendFile(req, res, FAVICON_PATH, { 'Cache-Control': 'public, max-age=86400' });
    return;
  }

  // Static files under public/ (excluding direct access to index.html tricks)
  const candidate = path.resolve(PUBLIC_DIR, '.' + pathname);
  if (!candidate.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  sendFile(req, res, candidate, { 'Cache-Control': 'no-cache' });
});

/* ---------- RFC 6455 Minimal Spec-Compliant WebSocket Connection ---------- */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 64 * 1024;

class WsConnection {
  constructor(socket) {
    this.socket = socket;
    this.alive = true;
    this.closed = false;
    this.buf = Buffer.alloc(0);
    this.fragOpcode = 0;
    this.fragChunks = [];
    this.fragBytes = 0;
    this.onMessage = null;
    this.onClose = null;

    socket.setNoDelay(true);
    socket.setKeepAlive(true, 30_000);
    socket.on('data', chunk => this._onData(chunk));
    socket.on('close', () => this._cleanup());
    socket.on('end', () => this._cleanup());
    socket.on('error', () => this._cleanup());
  }

  sendJson(obj) {
    if (this.closed) return;
    this._sendFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8'));
  }

  ping() {
    if (this.closed) return;
    this._sendFrame(0x9, Buffer.alloc(0));
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    const rBuf = Buffer.from(reason, 'utf8').subarray(0, 120);
    const payload = Buffer.alloc(2 + rBuf.length);
    payload.writeUInt16BE(code, 0);
    rBuf.copy(payload, 2);
    this._sendFrame(0x8, payload);
    this.closed = true;
    setTimeout(() => {
      try { this.socket.destroy(); } catch (_) {}
    }, 100);
    this._cleanup();
  }

  _sendFrame(opcode, payload) {
    if (this.closed || !this.socket.writable) return;
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    try {
      this.socket.write(Buffer.concat([header, payload]));
    } catch (_) {
      this._cleanup();
    }
  }

  _onData(chunk) {
    if (this.closed) return;
    this.alive = true;
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;

    while (this.buf.length >= 2) {
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      // Client-to-server frames MUST be masked per RFC 6455
      if (!masked) {
        this.close(1002, 'Protocol error');
        return;
      }

      if (payloadLen === 126) {
        if (this.buf.length < 4) return;
        payloadLen = this.buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buf.length < 10) return;
        const bigLen = this.buf.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_FRAME_BYTES)) {
          this.close(1009, 'Message too big');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_FRAME_BYTES) {
        this.close(1009, 'Message too big');
        return;
      }

      const frameTotal = offset + 4 + payloadLen;
      if (this.buf.length < frameTotal) return;

      const maskKey = this.buf.subarray(offset, offset + 4);
      const data = Buffer.from(this.buf.subarray(offset + 4, frameTotal));
      for (let i = 0; i < data.length; i++) {
        data[i] ^= maskKey[i & 3];
      }
      this.buf = this.buf.subarray(frameTotal);

      // Control frames
      if (opcode === 0x8) {
        this.close(1000, 'Normal closure');
        return;
      }
      if (opcode === 0x9) {
        this._sendFrame(0x0a, data.subarray(0, 125));
        continue;
      }
      if (opcode === 0x0a) {
        continue;
      }

      // Data frames (text / continuation)
      if (opcode === 0x1 || opcode === 0x0) {
        if (opcode === 0x1) {
          this.fragOpcode = 0x1;
          this.fragChunks = [data];
          this.fragBytes = data.length;
        } else if (this.fragOpcode === 0x1) {
          this.fragBytes += data.length;
          if (this.fragBytes > MAX_FRAME_BYTES) {
            this.close(1009, 'Message too big');
            return;
          }
          this.fragChunks.push(data);
        }
        if (fin && this.fragOpcode === 0x1) {
          const full = this.fragChunks.length === 1 ? this.fragChunks[0] : Buffer.concat(this.fragChunks);
          this.fragOpcode = 0;
          this.fragChunks = [];
          this.fragBytes = 0;
          if (this.onMessage) this.onMessage(full.toString('utf8'));
        }
      }
    }
  }

  _cleanup() {
    if (this._cleaned) return;
    this._cleaned = true;
    this.closed = true;
    if (this.onClose) this.onClose();
  }
}

/* ---------- Synchronization Coordinator ---------- */
const stages = new Map(); // WsConnection -> { clientId, connectedAt, lastActiveAt }
const presenters = new Set(); // WsConnection
let primaryStageId = null;
let primaryLostAt = 0;
let serverSeq = 0;
let authoritativeState = createInitialState();
let stateReceivedAt = Date.now();
const seenCmdIds = new Set();

function rememberCmdId(id) {
  if (!id || typeof id !== 'string') return false;
  if (seenCmdIds.has(id)) return true;
  seenCmdIds.add(id);
  if (seenCmdIds.size > 300) {
    const oldest = seenCmdIds.values().next().value;
    seenCmdIds.delete(oldest);
  }
  return false;
}

function getPrimaryStageConn() {
  if (primaryStageId) {
    for (const [conn, meta] of stages) {
      if (!conn.closed && meta.clientId === primaryStageId) return conn;
    }
  }
  // If primary stage disconnected and another stage is available (after brief 8s grace or if none was set)
  if (!primaryStageId || Date.now() - primaryLostAt > 8000) {
    for (const [conn, meta] of stages) {
      if (!conn.closed) {
        primaryStageId = meta.clientId;
        return conn;
      }
    }
  }
  return null;
}

function getLiveStateSnapshot() {
  const snap = { ...authoritativeState };
  if (snap.startedAt) {
    snap.elapsedMs = Math.max(0, snap.elapsedMs + (Date.now() - stateReceivedAt));
  }
  return snap;
}

function broadcastPresenterStatus() {
  const stageConn = getPrimaryStageConn();
  const stageOnline = Boolean(stageConn);
  const stageCount = stages.size;
  for (const pres of presenters) {
    pres.sendJson({ type: 'stageStatus', stageOnline, stageCount });
  }
  for (const [conn, meta] of stages) {
    conn.sendJson({
      type: 'stageStatus',
      stageOnline,
      stageCount,
      isPrimary: meta.clientId === primaryStageId
    });
  }
}

function broadcastStateToPresenters() {
  const stageOnline = Boolean(getPrimaryStageConn());
  const stageCount = stages.size;
  const state = getLiveStateSnapshot();
  for (const pres of presenters) {
    pres.sendJson({ type: 'state', state, stageOnline, stageCount });
  }
}

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname !== '/ws') {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
    return;
  }

  // Verify Origin matches Host when present (prevents Cross-Site WebSocket Hijacking)
  const origin = req.headers.origin;
  if (origin) {
    try {
      const oHost = new URL(origin).host;
      if (req.headers.host && oHost !== req.headers.host) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
    } catch (_) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
  }

  const key = req.headers['sec-websocket-key'];
  if (!key || typeof key !== 'string') {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }

  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n'
    ].join('\r\n')
  );

  const role = url.searchParams.get('role');
  const conn = new WsConnection(socket);

  if (role === 'presenter') {
    if (!isRequestAuthenticated(req)) {
      conn.sendJson({ type: 'authError', error: 'Unauthorized' });
      conn.close(4401, 'Unauthorized');
      return;
    }
    presenters.add(conn);
    conn.sendJson({
      type: 'state',
      state: getLiveStateSnapshot(),
      stageOnline: Boolean(getPrimaryStageConn()),
      stageCount: stages.size
    });
    const primary = getPrimaryStageConn();
    if (primary) primary.sendJson({ type: 'cmd', action: 'requestState' });

    conn.onMessage = raw => {
      let msg;
      try { msg = JSON.parse(raw); } catch (_) { return; }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ping') {
        conn.sendJson({ type: 'pong' });
        return;
      }
      if (msg.type === 'sync') {
        conn.sendJson({
          type: 'state',
          state: getLiveStateSnapshot(),
          stageOnline: Boolean(getPrimaryStageConn()),
          stageCount: stages.size
        });
        const stg = getPrimaryStageConn();
        if (stg) stg.sendJson({ type: 'cmd', action: 'requestState' });
        return;
      }
      if (msg.type === 'claimStage') {
        // Cycle primaryStageId across connected stages if presenter has multiple open
        const ids = Array.from(stages.values()).map(m => m.clientId);
        if (ids.length > 0) {
          const idx = ids.indexOf(primaryStageId);
          primaryStageId = ids[(idx + 1) % ids.length];
          broadcastPresenterStatus();
          const stg = getPrimaryStageConn();
          if (stg) stg.sendJson({ type: 'cmd', action: 'requestState' });
        }
        return;
      }
      if (msg.type === 'cmd' && VALID_ACTIONS.has(msg.action)) {
        if (rememberCmdId(msg.cmdId)) return;
        const stg = getPrimaryStageConn();
        if (!stg) return;
        stg.sendJson({
          type: 'cmd',
          cmdId: msg.cmdId || `${Date.now()}`,
          action: msg.action,
          value: msg.value
        });
      }
    };

    conn.onClose = () => {
      presenters.delete(conn);
    };
    return;
  }

  if (role === 'stage') {
    const clientId = (url.searchParams.get('clientId') || crypto.randomUUID()).slice(0, 80);
    stages.set(conn, { clientId, connectedAt: Date.now(), lastActiveAt: Date.now() });

    if (!primaryStageId || primaryStageId === clientId || !getPrimaryStageConn()) {
      primaryStageId = clientId;
      primaryLostAt = 0;
    }

    broadcastPresenterStatus();

    conn.onMessage = raw => {
      let msg;
      try { msg = JSON.parse(raw); } catch (_) { return; }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ping') {
        conn.sendJson({ type: 'pong' });
        return;
      }
      if (msg.type === 'sync') {
        broadcastPresenterStatus();
        return;
      }
      if (msg.type === 'state' && msg.state) {
        const meta = stages.get(conn);
        if (!meta) return;
        meta.lastActiveAt = Date.now();
        // Only accept authoritative state from the bound primary stage
        if (meta.clientId !== primaryStageId && getPrimaryStageConn() !== conn) return;
        primaryStageId = meta.clientId;
        const clean = sanitizeState(msg.state, authoritativeState);
        clean.version = ++serverSeq;
        authoritativeState = clean;
        stateReceivedAt = Date.now();
        broadcastStateToPresenters();
      }
    };

    conn.onClose = () => {
      const meta = stages.get(conn);
      stages.delete(conn);
      if (meta && meta.clientId === primaryStageId) {
        primaryLostAt = Date.now();
        // If another stage is NOT waiting, keep primaryStageId for seamless reconnect; if another stage IS open and primary stays gone >8s, getPrimaryStageConn promotes it
      }
      broadcastPresenterStatus();
    };
    return;
  }

  conn.close(4400, 'Invalid role');
});

/* ---------- Server-Side Heartbeat ---------- */
setInterval(() => {
  for (const [conn] of stages) {
    if (!conn.alive) { conn.close(4001, 'Ping timeout'); continue; }
    conn.alive = false;
    conn.ping();
  }
  for (const conn of presenters) {
    if (!conn.alive) { conn.close(4001, 'Ping timeout'); continue; }
    conn.alive = false;
    conn.ping();
  }
}, 25_000).unref();

server.listen(PORT, HOST, () => {
  console.log('============================================================');
  console.log('  Haoze · Zane — Dual-Device Real-Time Presentation Server');
  console.log('============================================================');
  console.log(`  Tablet Stage      : http://localhost:${PORT}/`);
  console.log(`  Mobile Presenter  : http://localhost:${PORT}${PRESENTER_ROUTE}`);
  console.log(`  Presenter Passcode: ${PRESENTER_PIN}${configuredPin ? ' (from env)' : ' (auto-generated)'}`);
  console.log('============================================================');
});
