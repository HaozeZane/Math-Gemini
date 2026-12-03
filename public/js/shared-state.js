// Shared presentation constants and pure navigation/state helpers
export const PI = Math.PI;
export const TAU = 2 * PI;
export const MAX = [4, 1, 2, 0, 5];

export const TITLES = [
  '',
  'Where do they move?',
  'Where do they start?',
  'How do they move?',
  'How do the paths differ?'
];

export const LAB = [
  ['Add r₂', 'Question 1', 'Question 2', 'Question 3'],
  ['Show the circle'],
  ['Reveal r₁(0)', 'Reveal r₂(0)'],
  [],
  ['Same path', 'Starts', 'Directions', 'The link', 'Conclusion']
];

export const SN = ['0', 'π/2', 'π', '3π/2', '2π'];

// Cumulative step index (0..16 across all 5 scenes)
const SCENE_OFFSETS = [0, 5, 7, 10, 11];
export const TOTAL_STATES = 17; // indices 0..16

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function getStepLabel(sc, st) {
  if (st < MAX[sc]) return LAB[sc][st];
  return sc < 4 ? 'Next scene' : '';
}

export function getStageActLabel(sc, st) {
  return sc === 3 ? '' : getStepLabel(sc, st);
}

export function isPrevDisabled(sc, st) {
  return sc === 0 && st === 0;
}

export function isNextDisabled(sc, st) {
  return sc === 4 && st >= MAX[4];
}

export function getGlobalStepIndex(sc, st) {
  const s = clamp(sc | 0, 0, 4);
  const k = clamp(st | 0, 0, MAX[s]);
  return SCENE_OFFSETS[s] + k;
}

export function formatParamT(t) {
  const val = Number.isFinite(t) ? clamp(t, 0, TAU) : 0;
  const kk = Math.round(val / (PI / 2));
  if (Math.abs(val - kk * (PI / 2)) < 0.002) return SN[kk];
  return Math.abs(val) < 5e-4 ? '0.000' : val.toFixed(3);
}

export function getActiveChipIndex(t) {
  if (!Number.isFinite(t)) return -1;
  const kk = Math.round(t / (PI / 2));
  return kk >= 0 && kk <= 4 && Math.abs(t - kk * (PI / 2)) < 0.004 ? kk : -1;
}

export function createInitialState() {
  return {
    sc: 0,
    st: 0,
    t: 0,
    playing: false,
    merged: false,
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
  const sc = clamp(Number.isInteger(raw.sc) ? raw.sc : fallback.sc, 0, 4);
  const st = clamp(Number.isInteger(raw.st) ? raw.st : 0, 0, MAX[sc]);
  const t = Number.isFinite(raw.t) ? clamp(raw.t, 0, TAU) : 0;
  const playing = sc === 3 ? Boolean(raw.playing) : false;
  const merged = sc === 3 ? Boolean(raw.merged) : false;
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
    merged,
    nextLabel,
    prevDisabled,
    nextDisabled,
    startedAt,
    elapsedMs,
    version
  };
}

export const VALID_ACTIONS = new Set(['prev', 'next', 'play', 'reset', 'merge', 'jump', 'resetTimer']);
