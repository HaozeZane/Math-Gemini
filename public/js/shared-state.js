// Shared projectile motion physics, presentation constants, and state validation
// Single Source of Truth for Tablet Stage, Mobile Presenter, and WebSocket Server

export const PI = Math.PI;
export const S3 = Math.sqrt(3);

/* ---------- Physics Model ---------- */
export const VX = 21;                                // m/s (constant horizontal velocity)
export const VY0 = 21 * S3;                          // m/s (initial vertical velocity, ~36.373)
export const V0 = Math.hypot(VX, VY0);               // 42 m/s (exact initial speed)
export const GRAVITY = 10;                           // m/s^2
export const LAUNCH_ANGLE_DEG = 60;                  // degrees above horizontal
export const LAUNCH_X = 0;                           // m
export const LAUNCH_Y = 3;                           // m (cliff height)
export const TARGET_X = 5;                           // m
export const TARGET_Y = 6;                           // m (3 m above launch point)

export const posX = t => VX * t;
export const posY = t => LAUNCH_Y + VY0 * t - 0.5 * GRAVITY * t * t;
export const velY = t => VY0 - GRAVITY * t;

export const TA = VY0 / GRAVITY;                     // Apex time (~3.6373 s), y(TA) = 69.15 m
export const MAX_HEIGHT = posY(TA);                  // 69.15 m
export const TL = (VY0 + Math.sqrt(VY0 * VY0 + 2 * GRAVITY * LAUNCH_Y)) / GRAVITY; // Landing time (~7.3562 s)
export const T5 = TARGET_X / VX;                     // Time when x = 5 m (5/21 s, ~0.2381 s)
export const Y5 = posY(T5);                          // Stone height at x = 5 m (~11.3768 m)
export const GAP = Y5 - TARGET_Y;                    // Vertical separation above target (~5.3768 m)

/* ---------- Presentation Structure (6 Scenes, 30 States) ---------- */
export const SCENE_COUNT = 6;
export const MAX_SCENE = SCENE_COUNT - 1;
export const MAX = [3, 4, 2, 6, 4, 5];

export const TITLES = [
  'From velocity to trajectory.',
  'What is the initial speed?',
  'What is the launch angle?',
  'From velocity to position.',
  'Will it hit the target?',
  'Four answers, one path.'
];

export const LAB = [
  ['Split Components', 'Show Launch', 'Ask Questions'],
  ['Show Horizontal', 'Show Vertical', 'Combine Vectors', 'Reveal Speed'],
  ['Reveal Angle', 'Launch Direction'],
  ['Build Axes', 'Split Velocity', 'Integrate', 'Show Position', 'Draw Path', 'Play Trajectory'],
  ['Show Target', 'Launch Stone', 'Compare Positions', 'Reveal Conclusion'],
  ['Reveal Speed', 'Reveal Angle', 'Reveal Position', 'Reveal Target', 'Closing Line']
];

// Cumulative step index (0..29 across all 6 scenes)
const SCENE_OFFSETS = [0, 4, 9, 12, 19, 24];
export const TOTAL_STATES = 30; // indices 0..29

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function isMotionEnabled(sc, st) {
  return (sc === 3 && st === 6) || (sc === 4 && st === 2) || (sc === 5 && st === 5);
}

export function getTimeMax(sc) {
  return sc === 4 ? T5 : TL;
}

export function getPlaybackRate(sc) {
  if (sc === 4) return T5 / 2.4; // Slow motion over ~2.4 s real time
  if (sc === 5) return 1.8;      // Slightly faster closing sweep
  return 1;                      // Real-time 1x in Scene 4
}

export function getJumpTargets(sc) {
  if (sc === 4) {
    return [
      { idx: 0, label: 'Launch', t: 0 },
      { idx: 1, label: 'Target', t: T5 }
    ];
  }
  if (sc === 3 || sc === 5) {
    return [
      { idx: 0, label: 'Launch', t: 0 },
      { idx: 1, label: 'Target', t: T5 },
      { idx: 2, label: 'Apex', t: TA },
      { idx: 3, label: 'Landing', t: TL }
    ];
  }
  return [];
}

export function getJumpTime(sc, idx) {
  const targets = getJumpTargets(sc);
  if (!targets.length) return 0;
  const clamped = clamp(idx | 0, 0, targets.length - 1);
  return targets[clamped].t;
}

export function getActiveJumpIndex(sc, t) {
  if (!Number.isFinite(t)) return -1;
  const targets = getJumpTargets(sc);
  const tol = sc === 4 ? 0.002 : 0.03;
  for (let i = 0; i < targets.length; i++) {
    if (Math.abs(t - targets[i].t) < tol) return targets[i].idx;
  }
  return -1;
}

export function formatSigned(val, digits = 2) {
  const n = Number.isFinite(val) ? val : 0;
  const threshold = 0.5 * Math.pow(10, -digits);
  if (Math.abs(n) < threshold) return (0).toFixed(digits);
  return (n < 0 ? '−' : '') + Math.abs(n).toFixed(digits);
}

export function formatTimeSec(t, digits = 2) {
  const val = Number.isFinite(t) ? Math.max(0, t) : 0;
  return `${val.toFixed(digits)} s`;
}

export function getStepLabel(sc, st) {
  const s = clamp(sc | 0, 0, MAX_SCENE);
  const k = clamp(st | 0, 0, MAX[s]);
  if (k < MAX[s]) return LAB[s][k];
  return s < MAX_SCENE ? 'Next Scene ›' : '';
}

export function getStageActLabel(sc, st) {
  return getStepLabel(sc, st);
}

export function isPrevDisabled(sc, st) {
  return sc <= 0 && st <= 0;
}

export function isNextDisabled(sc, st) {
  return sc >= MAX_SCENE && st >= MAX[MAX_SCENE];
}

export function getGlobalStepIndex(sc, st) {
  const s = clamp(sc | 0, 0, MAX_SCENE);
  const k = clamp(st | 0, 0, MAX[s]);
  return SCENE_OFFSETS[s] + k;
}

export function createInitialState() {
  return {
    sc: 0,
    st: 0,
    t: 0,
    playing: false,
    motionEnabled: false,
    nextLabel: getStepLabel(0, 0),
    prevDisabled: true,
    nextDisabled: false,
    startedAt: null,
    elapsedMs: 0,
    version: 0
  };
}

export function sanitizeState(raw, fallback = createInitialState()) {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const sc = clamp(Number.isInteger(raw.sc) ? raw.sc : fallback.sc, 0, MAX_SCENE);
  const st = clamp(Number.isInteger(raw.st) ? raw.st : 0, 0, MAX[sc]);
  const motionEnabled = isMotionEnabled(sc, st);
  const tMax = getTimeMax(sc);
  const defaultT = sc === 4 && st >= 3 ? T5 : 0;
  const t = Number.isFinite(raw.t) ? clamp(raw.t, 0, tMax) : defaultT;
  const playing = motionEnabled ? Boolean(raw.playing) : false;
  const nextLabel = getStepLabel(sc, st);
  const prevDisabled = isPrevDisabled(sc, st);
  const nextDisabled = isNextDisabled(sc, st);
  const startedAt = Number.isFinite(raw.startedAt) && raw.startedAt > 0 ? raw.startedAt : null;
  const elapsedMs = Number.isFinite(raw.elapsedMs) && raw.elapsedMs >= 0 ? Math.floor(raw.elapsedMs) : 0;
  const version = Number.isInteger(raw.version) && raw.version >= 0 ? raw.version : fallback.version;
  return {
    sc,
    st,
    t,
    playing,
    motionEnabled,
    nextLabel,
    prevDisabled,
    nextDisabled,
    startedAt,
    elapsedMs,
    version
  };
}

export const VALID_ACTIONS = new Set(['prev', 'next', 'play', 'reset', 'jump', 'resetTimer']);
