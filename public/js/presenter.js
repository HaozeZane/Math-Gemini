import {
  PI, TAU, MAX, TITLES, SN, TOTAL_STATES, clamp,
  getGlobalStepIndex, formatParamT, getActiveChipIndex,
  createInitialState, sanitizeState
} from '/js/shared-state.js';
import { NOTES, TOTAL_PLAN_SECONDS } from '/js/notes-data.js';
import { SyncClient } from '/js/sync-client.js';

const $ = s => document.querySelector(s);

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
const stageSubtitle = $('#stage-subtitle');
const sayText = $('#say-text');
const cueStepTag = $('#cue-step-tag');
const cueFocus = $('#cue-focus');
const cueWrite = $('#cue-write');
const cueAct = $('#cue-act');
const cueNote = $('#cue-note');
const cueSummary = $('#cue-summary');
const logoutBtn = $('#logout-btn');

const motionPanel = $('#motion-panel');
const mpT = $('#mp-t');
const mpDeg = $('#mp-deg');
const mpPlayState = $('#mp-play-state');
const mpMergeState = $('#mp-merge-state');
const mpPlayBtn = $('#mp-play');
const mpResetBtn = $('#mp-reset');
const mpMergeBtn = $('#mp-merge');
const mpChips = $('#mp-chips');

const btnPrev = $('#btn-prev');
const btnNext = $('#btn-next');
const nextLabelEl = $('#next-label');

/* ---------- Build Static Sub-Elements Once ---------- */
overallBar.innerHTML = NOTES.map(
  n => `<div class="prog-seg" style="flex:${n.p}"><div class="prog-fill"></div></div>`
).join('');
const progFills = Array.from(overallBar.querySelectorAll('.prog-fill'));

mpChips.innerHTML = SN.map(
  (label, idx) => `<button type="button" class="btn chip-btn" data-jump="${idx}">${label}</button>`
).join('');
const chipBtns = Array.from(mpChips.querySelectorAll('.chip-btn'));

/* ---------- Presenter State ---------- */
let state = createInitialState();
let connStatus = 'connecting'; // 'connected' | 'connecting' | 'disconnected'
let stageOnline = false;
let stageCount = 0;
let lastRenderedSc = -1;
let lastRenderedSt = -1;
let timerAnchorLocal = null; // Local Date.now() corresponding to elapsed = 0
let lastMotionTick = performance.now();

function canControl() {
  return connStatus === 'connected' && stageOnline;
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
  scNumEl.textContent = `${state.sc + 1} / 5`;
  scNameEl.textContent = note.n;
  stProgEl.textContent = maxSt > 0 ? `Step ${state.st} / ${maxSt}` : 'Motion Stage';
  const gIdx = getGlobalStepIndex(state.sc, state.st);
  ovProgEl.textContent = `Overall ${gIdx + 1} / ${TOTAL_STATES}`;
  scPlanEl.textContent = `Plan ${note.p}s`;

  progFills.forEach((fill, idx) => {
    let pct = 0;
    if (idx < state.sc) pct = 100;
    else if (idx === state.sc) {
      pct = MAX[idx] > 0 ? Math.round((state.st / MAX[idx]) * 100) : (state.playing || state.t > 0.01 ? 65 : 30);
    }
    fill.style.width = `${pct}%`;
  });

  // Script Updates (only on scene change, preserving scroll during within-scene sync)
  if (sceneChanged) {
    stageSubtitle.textContent = TITLES[state.sc] || 'Opening';
    sayText.textContent = note.say;
    cueSummary.textContent = note.cue;
    scriptScroll.scrollTop = 0;
    lastRenderedSc = state.sc;
  }

  // Step Cue Updates (only on scene or step change)
  if (stepChanged) {
    const stepCue = note.steps[Math.min(state.st, note.steps.length - 1)];
    cueStepTag.textContent = maxSt > 0 ? `Step ${state.st} / ${maxSt}` : 'Interactive';
    cueFocus.textContent = stepCue.focus;
    cueWrite.textContent = stepCue.write;
    cueAct.textContent = stepCue.act;
    cueNote.textContent = stepCue.note;
    lastRenderedSt = state.st;
  }

  // Scene 4 Exclusive Panel
  motionPanel.hidden = state.sc !== 3;
  if (state.sc === 3) {
    renderMotionValues(state.t);
    mpPlayState.textContent = state.playing ? 'Playing' : 'Paused';
    mpPlayState.classList.toggle('active', state.playing);
    mpMergeState.textContent = state.merged ? 'Merged' : 'Split';
    mpMergeState.classList.toggle('active', state.merged);

    mpPlayBtn.textContent = state.playing ? 'Pause' : 'Play';
    mpMergeBtn.textContent = state.merged ? 'Split' : 'Merge';
    mpMergeBtn.classList.toggle('on', state.merged);
  }

  renderControlsState();
  renderTimer();
}

function renderMotionValues(tVal) {
  mpT.textContent = formatParamT(tVal);
  const deg = ((tVal * 180) / PI).toFixed(1);
  mpDeg.textContent = `(${deg}°)`;
  const activeChip = getActiveChipIndex(tVal);
  chipBtns.forEach((b, idx) => b.classList.toggle('on', idx === activeChip));
}

function renderControlsState() {
  const online = canControl();
  btnPrev.disabled = !online || state.prevDisabled;
  btnNext.disabled = !online || state.nextDisabled;
  nextLabelEl.textContent = state.nextLabel || 'Completed';

  timerResetBtn.disabled = !online;
  mpPlayBtn.disabled = !online;
  mpResetBtn.disabled = !online;
  mpMergeBtn.disabled = !online;
  chipBtns.forEach(b => (b.disabled = !online));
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
  if (state.sc === 3 && state.playing && stageOnline && connStatus === 'connected') {
    state.t = clamp(state.t + dt * 0.9, 0, TAU);
    renderMotionValues(state.t);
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
mpMergeBtn.addEventListener('click', () => sendCmd('merge'));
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
