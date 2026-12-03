// Resilient WebSocket synchronization client for Stage and Mobile Presenter
export class SyncClient {
  constructor({ role, clientId = '', onState, onCommand, onStatus, onAuthFailure }) {
    this.role = role; // 'stage' | 'presenter'
    this.clientId = clientId;
    this.onState = onState || (() => {});
    this.onCommand = onCommand || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onAuthFailure = onAuthFailure || (() => {});

    this.ws = null;
    this.status = 'connecting'; // 'connected' | 'connecting' | 'disconnected'
    this.stageOnline = false;
    this.stageCount = 0;
    this.isPrimaryStage = false;
    this.stopped = false;
    this.retryAttempt = 0;
    this.retryTimer = null;
    this.pingTimer = null;
    this.lastPongAt = 0;

    this._bindLifecycle();
  }

  start() {
    this.stopped = false;
    this._connect();
  }

  stop() {
    this.stopped = true;
    this._clearTimers();
    if (this.ws) {
      try { this.ws.close(1000, 'Client stopped'); } catch (_) {}
      this.ws = null;
    }
    this._setStatus('disconnected', false);
  }

  isReady() {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  sendState(state) {
    if (!this.isReady()) return false;
    return this._send({ type: 'state', state });
  }

  sendCommand(action, value = undefined) {
    if (!this.isReady()) return false;
    const cmdId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    return this._send({ type: 'cmd', cmdId, action, value });
  }

  claimPrimaryStage() {
    if (!this.isReady()) return false;
    return this._send({ type: 'claimStage' });
  }

  _wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({ role: this.role });
    if (this.clientId) params.set('clientId', this.clientId);
    return `${proto}//${location.host}/ws?${params.toString()}`;
  }

  _connect() {
    if (this.stopped) return;
    this._clearTimers();
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this._setStatus('connecting', this.stageOnline);
    let sock;
    try {
      sock = new WebSocket(this._wsUrl());
    } catch (_) {
      this._scheduleReconnect();
      return;
    }
    this.ws = sock;

    sock.addEventListener('open', () => {
      if (this.ws !== sock) return;
      this.retryAttempt = 0;
      this.lastPongAt = Date.now();
      this._setStatus('connected', this.stageOnline);
      this._startHeartbeat();
      this._send({ type: 'sync' });
    });

    sock.addEventListener('message', ev => {
      if (this.ws !== sock) return;
      this.lastPongAt = Date.now();
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'pong') return;
      if (msg.type === 'ping') {
        this._send({ type: 'pong' });
        return;
      }
      if (msg.type === 'authError') {
        this.stopped = true;
        this._clearTimers();
        this._setStatus('disconnected', false);
        this.onAuthFailure();
        return;
      }
      if (msg.type === 'stageStatus') {
        this.stageOnline = Boolean(msg.stageOnline);
        this.stageCount = Number(msg.stageCount) || 0;
        if (typeof msg.isPrimary === 'boolean') this.isPrimaryStage = msg.isPrimary;
        this._emitStatus();
        return;
      }
      if (msg.type === 'state' && msg.state) {
        if (typeof msg.stageOnline === 'boolean') this.stageOnline = msg.stageOnline;
        if (typeof msg.stageCount === 'number') this.stageCount = msg.stageCount;
        this._emitStatus();
        this.onState(msg.state, msg);
        return;
      }
      if (msg.type === 'cmd' && msg.action) {
        this.onCommand(msg);
      }
    });

    sock.addEventListener('close', ev => {
      if (this.ws !== sock) return;
      this.ws = null;
      this._clearTimers();
      if (ev.code === 4401 || ev.code === 4403) {
        this.stopped = true;
        this._setStatus('disconnected', false);
        this.onAuthFailure();
        return;
      }
      this._setStatus('disconnected', false);
      this._scheduleReconnect();
    });

    sock.addEventListener('error', () => {
      // Browser fires 'close' immediately after 'error'
    });
  }

  _send(payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch (_) {
      return false;
    }
  }

  _startHeartbeat() {
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (!this.isReady()) return;
      if (Date.now() - this.lastPongAt > 45000) {
        // Stale half-open connection (e.g. after mobile sleep); force reconnect
        try { this.ws.close(4000, 'Heartbeat timeout'); } catch (_) {}
        return;
      }
      this._send({ type: 'ping' });
    }, 15000);
  }

  _scheduleReconnect() {
    if (this.stopped) return;
    clearTimeout(this.retryTimer);
    const base = Math.min(3000, 400 * Math.pow(1.7, this.retryAttempt++));
    const jitter = Math.floor(Math.random() * 200);
    this.retryTimer = setTimeout(() => this._connect(), base + jitter);
  }

  _clearTimers() {
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    this.retryTimer = null;
    this.pingTimer = null;
  }

  _setStatus(status, stageOnline) {
    this.status = status;
    this.stageOnline = stageOnline;
    this._emitStatus();
  }

  _emitStatus() {
    this.onStatus({
      status: this.status,
      stageOnline: this.stageOnline,
      stageCount: this.stageCount,
      isPrimaryStage: this.isPrimaryStage
    });
  }

  _bindLifecycle() {
    const wake = () => {
      if (this.stopped) return;
      if (!this.isReady()) {
        this.retryAttempt = 0;
        this._connect();
      } else {
        this._send({ type: 'sync' });
      }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') wake();
    });
    window.addEventListener('pageshow', wake);
    window.addEventListener('online', wake);
  }
}
