import {
  VX, posX, posY, velY,
  SCENE_COUNT, MAX, TOTAL_STATES, clamp,
  isMotionEnabled, getTimeMax, getPlaybackRate, getJumpTargets, getActiveJumpIndex,
  formatSigned, formatTimeSec, getGlobalStepIndex,
  createInitialState, sanitizeState
} from '/js/shared-state.js';
import { NOTES, TOTAL_PLAN_SECONDS } from '/js/notes-data.js';
import { SyncClient } from '/js/sync-client.js';

const $ = s => document.querySelector(s);

const RAD_SVG = '<svg class="rad-s" viewBox="0 0 12 20" preserveAspectRatio="none" aria-hidden="true"><path d="M0.8 12.2 L3.4 11 L6.4 18.8 L11.8 0.85" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatMathRadicals(raw) {
  const esc = escapeHtml(raw);
  // 1. Handle nested or bracketed radicals like √[21² + (21√3)²] or √(441 + 1323)
  let out = esc.replace(/√(\[[^\]]+\]|\([^)]+\))/g, (_, inner) => {
    const innerFmt = inner.replace(/√([0-9]+(?:\.[0-9]+)?|[a-zA-Z])/g, (__, n) => `<span class="rad">${RAD_SVG}<span class="rad-b">${n}</span></span>`);
    return `<span class="rad">${RAD_SVG}<span class="rad-b">${innerFmt}</span></span>`;
  });
  // 2. Handle simple radicals like √3, √1764
  out = out.replace(/√([0-9]+(?:\.[0-9]+)?|[a-zA-Z])/g, (_, n) => `<span class="rad">${RAD_SVG}<span class="rad-b">${n}</span></span>`);
  return out;
}

function setMathText(el, text) {
  if (text && text.includes('√')) {
    el.innerHTML = formatMathRadicals(text);
  } else {
    el.textContent = text;
  }
}

/* ---------- DOM References ---------- */
const authScreen = $('#auth-screen');
const authForm = $('#auth-form');
const authPin = $('#auth-pin');
const authErr = $('#auth-err');
const authSubmit = $('#auth-submit');

const appEl = $('#app');
const scNumEl = $('#sc-num');
const scNameEl = $('#sc-name');
const claimBtn = $('#claim-btn');
const connBadge = $('#conn-badge');
const connText = $('#conn-text');
const overallBar = $('#overall-bar');
const stProgEl = $('#st-prog');
const ovProgEl = $('#ov-prog');
const scPlanEl = $('#sc-plan');
const timerEl = $('#timer');
const timerResetBtn = $('#timer-reset');
const stageHintEl = $('#stage-hint');

const scriptScroll = $('#script-scroll');
const cueTimingTag = $('#cue-timing-tag');
const sayText = $('#say-text');
const cueStepTag = $('#cue-step-tag');
const cueWrite = $('#cue-write');
const cueTiming = $('#cue-timing');
const cueAct = $('#cue-act');
const logoutBtn = $('#logout-btn');

const motionPanel = $('#motion-panel');
const mpT = $('#mp-t');
const mpX = $('#mp-x');
const mpY = $('#mp-y');
const mpVx = $('#mp-vx');
const mpVy = $('#mp-vy');
const mpRateBadge = $('#mp-rate-badge');
const mpPlayState = $('#mp-play-state');
const mpPlayBtn = $('#mp-play');
const mpResetBtn = $('#mp-reset');
const mpChips = $('#mp-chips');

const btnPrev = $('#btn-prev');
const btnNext = $('#btn-next');
const nextLabelEl = $('#next-label');

/* ---------- Build Static Sub-Elements Once ---------- */
overallBar.innerHTML = NOTES.map(
  n => `<div class="prog-seg" style="flex:${n.p}"><div class="prog-fill"></div></div>`
).join('');
const progFills = Array.from(overallBar.querySelectorAll('.prog-fill'));

/* ---------- Presenter State ---------- */
let state = createInitialState();
let connStatus = 'connecting'; // 'connected' | 'connecting' | 'disconnected'
let stageOnline = false;
let stageCount = 0;
let lastRenderedSc = -1;
let lastRenderedSt = -1;
let lastChipsSc = -1;
let chipBtns = [];
let timerAnchorLocal = null;
let lastMotionTick = performance.now();

function canControl() {
  return connStatus === 'connected' && stageOnline;
}

function rebuildChipsForScene(sc) {
  if (sc === lastChipsSc) return;
  lastChipsSc = sc;
  const targets = getJumpTargets(sc);
  mpChips.classList.toggle('two-col', targets.length === 2);
  mpChips.innerHTML = targets.map(
    t => `<button type="button" class="btn chip-btn" data-jump="${t.idx}">${t.label}</button>`
  ).join('');
  chipBtns = Array.from(mpChips.querySelectorAll('.chip-btn'));
}

/* ---------- Rendering (Incremental, Never Resets Scroll Within a Scene) ---------- */
function renderConnection() {
  connBadge.className = `conn-badge is-${connStatus}`;
  connText.textContent =
    connStatus === 'connected' ? 'Connected' : connStatus === 'connecting' ? 'Connecting' : 'Disconnected';

  stageHintEl.hidden = !(connStatus === 'connected' && !stageOnline);
  claimBtn.hidden = !(connStatus === 'connected' && stageCount > 1);
  if (!claimBtn.hidden) claimBtn.textContent = `Switch Stage (${stageCount})`;

  renderControlsState();
}

function renderState(nextRaw) {
  const next = sanitizeState(nextRaw, state);
  // Ignore stale out-of-order state packets unless server restarted/reset version to 0
  if (next.version > 0 && state.version > 0 && next.version < state.version) return;

  const sceneChanged = next.sc !== lastRenderedSc;
  const stepChanged = sceneChanged || next.st !== lastRenderedSt;

  state = next;
  timerAnchorLocal = state.startedAt ? Date.now() - state.elapsedMs : null;

  const note = NOTES[state.sc];
  const maxSt = MAX[state.sc];

  // Top Header Updates
  scNumEl.textContent = `${state.sc + 1} / ${SCENE_COUNT}`;
  scNameEl.textContent = note.n;
  stProgEl.textContent = `Step ${state.st} / ${maxSt}`;
  const gIdx = getGlobalStepIndex(state.sc, state.st);
  ovProgEl.textContent = `Overall ${gIdx + 1} / ${TOTAL_STATES}`;
  scPlanEl.textContent = `Plan ${note.p}s`;

  progFills.forEach((fill, idx) => {
    let pct = 0;
    if (idx < state.sc) pct = 100;
    else if (idx === state.sc) {
      pct = MAX[idx] > 0 ? Math.round((state.st / MAX[idx]) * 100) : 100;
    }
    fill.style.width = `${pct}%`;
  });

  // Reset scroll only on scene change, preserving scroll during within-scene motion ticks
  if (sceneChanged) {
    scriptScroll.scrollTop = 0;
    lastRenderedSc = state.sc;
  }

  // Step-synchronized SAY / WRITE / TIMING / ACTION updates (only on scene or step change)
  if (stepChanged) {
    const stepCue = note.steps[Math.min(state.st, note.steps.length - 1)];
    cueTimingTag.textContent = stepCue.timingTag;
    setMathText(sayText, stepCue.say);
    cueStepTag.textContent = `Step ${state.st} / ${maxSt}`;
    const hasWrite = Boolean(stepCue.write && stepCue.write.trim());
    cueWrite.classList.toggle('is-empty', !hasWrite);
    setMathText(cueWrite, hasWrite ? stepCue.write : '无需手写');
    setMathText(cueTiming, stepCue.timing);
    setMathText(cueAct, stepCue.action);
    lastRenderedSt = state.st;
  }

  // Projectile Motion Control Panel (shown only when current scene+step supports motion)
  const mOn = isMotionEnabled(state.sc, state.st);
  motionPanel.hidden = !mOn;
  if (mOn) {
    rebuildChipsForScene(state.sc);
    renderMotionValues(state.sc, state.t);
    mpRateBadge.hidden = state.sc !== 4;
    mpPlayState.textContent = state.playing ? 'Playing' : 'Paused';
    mpPlayState.classList.toggle('active', state.playing);
    mpPlayBtn.textContent = state.playing ? 'Pause' : 'Play';
  }

  renderControlsState();
  renderTimer();
}

function renderMotionValues(sc, tVal) {
  const digits = sc === 4 ? 3 : 2;
  mpT.textContent = formatTimeSec(tVal, digits);
  mpX.textContent = formatSigned(posX(tVal), 2);
  mpY.textContent = formatSigned(posY(tVal), 2);
  mpVx.textContent = formatSigned(VX, 1);
  mpVy.textContent = formatSigned(velY(tVal), 1);

  const activeChip = getActiveJumpIndex(sc, tVal);
  for (let i = 0; i < chipBtns.length; i++) {
    chipBtns[i].classList.toggle('on', Number(chipBtns[i].dataset.jump) === activeChip);
  }
}

function renderControlsState() {
  const online = canControl();
  btnPrev.disabled = !online || state.prevDisabled;
  btnNext.disabled = !online || state.nextDisabled;
  nextLabelEl.textContent = state.nextLabel || 'Completed';

  timerResetBtn.disabled = !online;
  mpPlayBtn.disabled = !online;
  mpResetBtn.disabled = !online;
  for (let i = 0; i < chipBtns.length; i++) {
    chipBtns[i].disabled = !online;
  }
}

function renderTimer() {
  const elapsedSec = timerAnchorLocal ? Math.max(0, Math.floor((Date.now() - timerAnchorLocal) / 1000)) : 0;
  const mins = Math.floor(elapsedSec / 60);
  const secs = String(elapsedSec % 60).padStart(2, '0');
  timerEl.textContent = `${mins}:${secs} / 3:00`;
  timerEl.classList.toggle('over', elapsedSec > TOTAL_PLAN_SECONDS);
}

/* ---------- Smooth Local Parameter Display Between Throttled Sync Ticks ---------- */
setInterval(() => {
  renderTimer();
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastMotionTick) / 1000);
  lastMotionTick = now;
  if (isMotionEnabled(state.sc, state.st) && state.playing && stageOnline && connStatus === 'connected') {
    const tMax = getTimeMax(state.sc);
    state.t = clamp(state.t + dt * getPlaybackRate(state.sc), 0, tMax);
    renderMotionValues(state.sc, state.t);
  }
}, 100);

/* ---------- Remote Command Dispatch ---------- */
let sync = null;

function sendCmd(action, value = undefined) {
  if (!canControl() || !sync) return;
  sync.sendCommand(action, value);
}

btnPrev.addEventListener('click', () => sendCmd('prev'));
btnNext.addEventListener('click', () => sendCmd('next'));
mpPlayBtn.addEventListener('click', () => sendCmd('play'));
mpResetBtn.addEventListener('click', () => sendCmd('reset'));
timerResetBtn.addEventListener('click', () => sendCmd('resetTimer'));
claimBtn.addEventListener('click', () => sync && sync.claimPrimaryStage());

mpChips.addEventListener('click', e => {
  const btn = e.target.closest('[data-jump]');
  if (!btn) return;
  sendCmd('jump', Number(btn.dataset.jump));
});

/* ---------- Authentication & Session Bootstrap ---------- */
function startSync() {
  authScreen.hidden = true;
  appEl.hidden = false;
  renderState(state);

  if (sync) sync.stop();
  sync = new SyncClient({
    role: 'presenter',
    onStatus: s => {
      connStatus = s.status;
      stageOnline = s.stageOnline;
      stageCount = s.stageCount;
      renderConnection();
    },
    onState: incoming => {
      renderState(incoming);
    },
    onAuthFailure: () => {
      showAuth('Session expired. Please sign in again.');
    }
  });
  sync.start();
}

function showAuth(errorMessage = '') {
  if (sync) {
    sync.stop();
    sync = null;
  }
  appEl.hidden = true;
  authScreen.hidden = false;
  if (errorMessage) {
    authErr.textContent = errorMessage;
    authErr.hidden = false;
  } else {
    authErr.hidden = true;
  }
  setTimeout(() => authPin.focus(), 50);
}

authForm.addEventListener('submit', async e => {
  e.preventDefault();
  const pin = authPin.value.trim();
  if (!pin) return;
  authSubmit.disabled = true;
  authErr.hidden = true;

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ pin })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.authenticated) {
      authErr.textContent = data.error || 'Invalid passcode.';
      authErr.hidden = false;
      authPin.select();
      return;
    }
    authPin.value = '';
    startSync();
  } catch (_) {
    authErr.textContent = 'Network error. Please check your connection.';
    authErr.hidden = false;
  } finally {
    authSubmit.disabled = false;
  }
});

logoutBtn.addEventListener('click', async () => {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } catch (_) {}
  showAuth();
});

async function bootstrap() {
  try {
    const res = await fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' });
    const data = await res.json();
    if (data && data.authenticated) {
      startSync();
      return;
    }
  } catch (_) {}
  showAuth();
}

bootstrap();
