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

const IS_PROD = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const TRUST_PROXY_HOPS = (() => {
  const raw = (process.env.TRUST_PROXY || '').trim().toLowerCase();
  if (!raw || raw === '0' || raw === 'false') return 0;
  if (raw === 'true') return 1;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.min(10, Math.floor(n)) : 0;
})();

const INSECURE_PINS = new Set(['change-this-passcode', '123456', '000000', 'password']);
const INSECURE_SECRETS = new Set(['replace-with-a-long-random-secret-string']);

const configuredPin = (process.env.PRESENTER_PIN || '').trim();
const configuredSecret = (process.env.SESSION_SECRET || '').trim();

if (IS_PROD) {
  if (!configuredPin || INSECURE_PINS.has(configuredPin)) {
    console.error('Fatal: In production, PRESENTER_PIN must be set to a non-default passcode.');
    process.exit(1);
  }
  if (configuredSecret.length < 16 || INSECURE_SECRETS.has(configuredSecret)) {
    console.error('Fatal: In production, SESSION_SECRET must be set (>= 16 chars, non-default).');
    process.exit(1);
  }
}

const PRESENTER_PIN = configuredPin || String(crypto.randomInt(100000, 1000000));
const SESSION_SECRET =
  configuredSecret.length >= 16
    ? Buffer.from(configuredSecret, 'utf8')
    : crypto.randomBytes(32);

const COOKIE_NAME = 'uc_pres_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24h
const MAX_RATE_LIMIT_ENTRIES = 10_000;
const MAX_STAGES = 20;
const MAX_PRESENTERS = 10;
const PRIMARY_GRACE_MS = Math.max(100, Number(process.env.PRIMARY_GRACE_MS) || 8000);

/* ---------- Auth & Rate Limiting ---------- */
const loginAttempts = new Map(); // ip -> { count, resetAt }

function getClientIp(req) {
  if (TRUST_PROXY_HOPS > 0) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      const parts = xff.split(',').map(s => s.trim()).filter(Boolean);
      if (parts.length > 0) {
        return parts[Math.max(0, parts.length - TRUST_PROXY_HOPS)];
      }
    }
    const realIp = req.headers['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim()) {
      return realIp.trim();
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

function isHttps(req) {
  if (req.socket.encrypted) return true;
  if (TRUST_PROXY_HOPS > 0) {
    const proto = req.headers['x-forwarded-proto'];
    if (typeof proto === 'string') {
      const first = proto.split(',')[0].trim().toLowerCase();
      if (first === 'https') return true;
    }
  }
  return false;
}

function pruneRateLimits(now = Date.now()) {
  for (const [ip, rec] of loginAttempts) {
    if (now > rec.resetAt) loginAttempts.delete(ip);
  }
}

function ensureRateLimitCapacity(now) {
  if (loginAttempts.size < MAX_RATE_LIMIT_ENTRIES) return;
  pruneRateLimits(now);
  while (loginAttempts.size >= MAX_RATE_LIMIT_ENTRIES) {
    const oldestKey = loginAttempts.keys().next().value;
    if (oldestKey === undefined) break;
    loginAttempts.delete(oldestKey);
  }
}

function checkRateLimit(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    ensureRateLimitCapacity(now);
    loginAttempts.set(ip, { count: 0, resetAt: now + 60_000 });
    return true;
  }
  return rec.count < 6;
}

function recordFailedAttempt(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    ensureRateLimitCapacity(now);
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

function getSessionExpiryFromToken(token) {
  if (typeof token !== 'string' || !token) return 0;
  const lastDot = token.lastIndexOf('.');
  if (lastDot <= 0) return 0;
  const payload = token.slice(0, lastDot);
  const sig = token.slice(lastDot + 1);
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return 0;
  const exp = Number(payload.split('.')[0]);
  return Number.isFinite(exp) && Date.now() < exp ? exp : 0;
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (typeof raw !== 'string' || !raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch (_) {
      // Ignore malformed percent-encoding instead of crashing the server
      out[k] = v;
    }
  }
  return out;
}

function getRequestSessionExpiry(req) {
  const cookies = parseCookies(req);
  return getSessionExpiryFromToken(cookies[COOKIE_NAME]);
}

function isRequestAuthenticated(req) {
  return getRequestSessionExpiry(req) > 0;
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
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal Server Error');
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  });
}

function parseRequestUrl(req) {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.includes('\0')) return null;
    return { url, pathname };
  } catch (_) {
    return null;
  }
}

function readJsonBody(req, maxBytes = 4096) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      fn(val);
    };
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        done(reject, new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        done(resolve, raw ? JSON.parse(raw) : {});
      } catch (e) {
        done(reject, e);
      }
    });
    req.on('error', err => done(reject, err));
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const parsed = parseRequestUrl(req);
    if (!parsed) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }
    const { pathname } = parsed;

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
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          sendJson(res, 400, { authenticated: false, error: 'Invalid request.' });
          return;
        }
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

    if (pathname === '/unit-circle-presentation.html' || pathname === '/projectile-motion-presentation.html') {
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

    // Static files under public/ (excluding path traversal)
    const candidate = path.resolve(PUBLIC_DIR, '.' + pathname);
    if (!candidate.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    sendFile(req, res, candidate, { 'Cache-Control': 'no-cache' });
  } catch (_) {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
    } else {
      res.destroy();
    }
  }
});

/* ---------- RFC 6455 Minimal Spec-Compliant WebSocket Connection ---------- */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 64 * 1024;
const MAX_WS_BACKPRESSURE_BYTES = 256 * 1024;

class WsConnection {
  constructor(socket) {
    this.socket = socket;
    this.alive = true;
    this.closed = false;
    this.sessionExp = 0;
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
    if (opcode !== 0x8 && this.socket.writableLength > MAX_WS_BACKPRESSURE_BYTES) {
      // Stalled slow consumer: close to prevent unbounded write buffer growth
      this.closed = true;
      try { this.socket.destroy(); } catch (_) {}
      this._cleanup();
      return;
    }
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
    if (this.buf.length + chunk.length > MAX_FRAME_BYTES + 1024) {
      this.close(1009, 'Message too big');
      return;
    }
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;

    while (this.buf.length >= 2) {
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const rsv = b0 & 0x70;
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      // Reject reserved bits (no extensions negotiated) and unmasked client frames
      if (rsv !== 0 || !masked) {
        this.close(1002, 'Protocol error');
        return;
      }

      // Control frames (0x8..0xF) MUST NOT be fragmented and MUST have payload <= 125 bytes
      const isControl = (opcode & 0x08) !== 0;
      if (isControl && (!fin || payloadLen > 125)) {
        this.close(1002, 'Protocol error');
        return;
      }

      // Only allow text (0x1), continuation (0x0), close (0x8), ping (0x9), pong (0xa)
      if (opcode !== 0x0 && opcode !== 0x1 && opcode !== 0x8 && opcode !== 0x9 && opcode !== 0x0a) {
        this.close(opcode === 0x2 ? 1003 : 1002, 'Unsupported frame');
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
      if (opcode === 0x1) {
        if (this.fragOpcode !== 0) {
          this.close(1002, 'Protocol error');
          return;
        }
        if (fin) {
          if (this.onMessage) this.onMessage(data.toString('utf8'));
        } else {
          this.fragOpcode = 0x1;
          this.fragChunks = [data];
          this.fragBytes = data.length;
        }
      } else if (opcode === 0x0) {
        if (this.fragOpcode !== 0x1) {
          this.close(1002, 'Protocol error');
          return;
        }
        this.fragBytes += data.length;
        if (this.fragBytes > MAX_FRAME_BYTES) {
          this.close(1009, 'Message too big');
          return;
        }
        this.fragChunks.push(data);
        if (fin) {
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
    this.buf = Buffer.alloc(0);
    this.fragChunks = [];
    this.fragBytes = 0;
    if (this.onClose) this.onClose();
  }
}

/* ---------- Synchronization Coordinator ---------- */
const stages = new Map(); // WsConnection -> { clientId, connectedAt, lastActiveAt }
const presenters = new Set(); // WsConnection
let primaryStageId = null;
let primaryLostAt = 0;
let primaryFailoverTimer = null;
let serverSeq = 0;
let authoritativeState = createInitialState();
let stateReceivedAt = Date.now();
const seenCmdIds = new Set();

function clearPrimaryFailoverTimer() {
  if (primaryFailoverTimer) {
    clearTimeout(primaryFailoverTimer);
    primaryFailoverTimer = null;
  }
}

function hasOpenStageWithId(clientId) {
  if (!clientId) return false;
  for (const [conn, meta] of stages) {
    if (!conn.closed && meta.clientId === clientId) return true;
  }
  return false;
}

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
  // If primary stage disconnected and another stage is available (after grace window or if none was set)
  if (!primaryStageId || Date.now() - primaryLostAt >= PRIMARY_GRACE_MS) {
    for (const [conn, meta] of stages) {
      if (!conn.closed) {
        primaryStageId = meta.clientId;
        primaryLostAt = 0;
        clearPrimaryFailoverTimer();
        return conn;
      }
    }
  }
  return null;
}

function schedulePrimaryFailover() {
  clearPrimaryFailoverTimer();
  if (stages.size === 0) return;
  primaryFailoverTimer = setTimeout(() => {
    primaryFailoverTimer = null;
    if (hasOpenStageWithId(primaryStageId)) return;
    const promoted = getPrimaryStageConn();
    broadcastPresenterStatus();
    if (promoted) {
      promoted.sendJson({ type: 'cmd', action: 'requestState' });
    }
  }, PRIMARY_GRACE_MS + 50);
  primaryFailoverTimer.unref?.();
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
  try {
    const parsed = parseRequestUrl(req);
    if (!parsed) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    const { url, pathname } = parsed;
    if (pathname !== '/ws') {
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

    const upgradeHdr = String(req.headers.upgrade || '').toLowerCase();
    const wsVersion = String(req.headers['sec-websocket-version'] || '');
    const key = req.headers['sec-websocket-key'];
    const validKey =
      typeof key === 'string' &&
      key.length === 24 &&
      Buffer.from(key, 'base64').length === 16;

    if (upgradeHdr !== 'websocket' || wsVersion !== '13' || !validKey) {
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
      const sessionExp = getRequestSessionExpiry(req);
      if (!sessionExp) {
        conn.sendJson({ type: 'authError', error: 'Unauthorized' });
        conn.close(4401, 'Unauthorized');
        return;
      }
      if (presenters.size >= MAX_PRESENTERS) {
        conn.close(1013, 'Too many presenter connections');
        return;
      }
      conn.sessionExp = sessionExp;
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
        if (Date.now() >= conn.sessionExp) {
          conn.sendJson({ type: 'authError', error: 'Session expired' });
          conn.close(4401, 'Session expired');
          return;
        }
        let msg;
        try { msg = JSON.parse(raw); } catch (_) { return; }
        if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;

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
          // Cycle primaryStageId across unique connected stages
          const ids = Array.from(new Set(Array.from(stages.values()).map(m => m.clientId)));
          if (ids.length > 0) {
            const idx = ids.indexOf(primaryStageId);
            primaryStageId = ids[(idx + 1) % ids.length];
            primaryLostAt = 0;
            clearPrimaryFailoverTimer();
            broadcastPresenterStatus();
            const stg = getPrimaryStageConn();
            if (stg) stg.sendJson({ type: 'cmd', action: 'requestState' });
          }
          return;
        }
        if (msg.type === 'cmd' && typeof msg.action === 'string' && VALID_ACTIONS.has(msg.action)) {
          if (rememberCmdId(msg.cmdId)) return;
          const stg = getPrimaryStageConn();
          if (!stg) return;
          stg.sendJson({
            type: 'cmd',
            cmdId: typeof msg.cmdId === 'string' && msg.cmdId ? msg.cmdId.slice(0, 64) : `${Date.now()}`,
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
      if (stages.size >= MAX_STAGES) {
        conn.close(1013, 'Too many stage connections');
        return;
      }
      const rawClientId = (url.searchParams.get('clientId') || '').trim();
      const clientId = (rawClientId || crypto.randomUUID()).slice(0, 80);
      stages.set(conn, { clientId, connectedAt: Date.now(), lastActiveAt: Date.now() });

      if (!primaryStageId || primaryStageId === clientId || !getPrimaryStageConn()) {
        primaryStageId = clientId;
        primaryLostAt = 0;
        clearPrimaryFailoverTimer();
      }

      broadcastPresenterStatus();

      conn.onMessage = raw => {
        let msg;
        try { msg = JSON.parse(raw); } catch (_) { return; }
        if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;

        if (msg.type === 'ping') {
          conn.sendJson({ type: 'pong' });
          return;
        }
        if (msg.type === 'sync') {
          broadcastPresenterStatus();
          return;
        }
        if (msg.type === 'state' && msg.state && typeof msg.state === 'object') {
          const meta = stages.get(conn);
          if (!meta) return;
          meta.lastActiveAt = Date.now();
          // Only accept authoritative state from the bound primary stage
          if (meta.clientId !== primaryStageId && getPrimaryStageConn() !== conn) return;
          primaryStageId = meta.clientId;
          primaryLostAt = 0;
          clearPrimaryFailoverTimer();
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
        if (meta && meta.clientId === primaryStageId && !hasOpenStageWithId(primaryStageId)) {
          primaryLostAt = Date.now();
          if (stages.size > 0) {
            schedulePrimaryFailover();
          }
        }
        broadcastPresenterStatus();
      };
      return;
    }

    conn.close(4400, 'Invalid role');
  } catch (_) {
    try { socket.destroy(); } catch (__) {}
  }
});

/* ---------- Server-Side Heartbeat & Periodic Cleanup ---------- */
setInterval(() => {
  const now = Date.now();
  pruneRateLimits(now);
  for (const [conn] of stages) {
    if (!conn.alive) { conn.close(4001, 'Ping timeout'); continue; }
    conn.alive = false;
    conn.ping();
  }
  for (const conn of presenters) {
    if (conn.sessionExp && now >= conn.sessionExp) {
      conn.sendJson({ type: 'authError', error: 'Session expired' });
      conn.close(4401, 'Session expired');
      continue;
    }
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
  if (configuredPin) {
    console.log('  Presenter authentication: configured');
  } else {
    console.log(`  Presenter authentication: auto-generated dev passcode (${PRESENTER_PIN})`);
  }
  console.log('============================================================');
});
