// Lightweight dynamic difficulty controller for Panda Pavilion, ported from the pressure-shaping
// idea in sudoku47's dda_core.py.
//
// Invariant kept from dda_core: the controller only shapes pressure. It never manufactures a loss.
// Every lever below changes how a guaranteed-solvable deal is arranged (peel depth, hidden-tile
// share, seal count) or when Auto moves between layouts; none of them can make a deal unsolvable.
//
// Telemetry is a rolling window of recent boards kept in localStorage. Nothing leaves the browser.

const KEY = "heirloom.dda";
const WINDOW = 8;            // boards kept in the rolling window
export const RELIEF_BOARDS = 2;  // boards of eased pressure after a stall or early quit
const START_PRESSURE = 0.35;

const clamp01 = (v) => Math.max(0, Math.min(1, v));

function fresh() {
  return { boards: [], pressure: START_PRESSURE, relief: 0, streakClears: 0, streakStalls: 0, updated: 0 };
}

export function loadDDA(store) {
  const d = Object.assign(fresh(), store.get(KEY, {}));
  if (!Array.isArray(d.boards)) d.boards = [];
  d.boards = d.boards.slice(-WINDOW);
  d.pressure = clamp01(Number(d.pressure) || START_PRESSURE);
  return d;
}
export function saveDDA(store, d) { store.set(KEY, d); }

// Record one finished or abandoned board.
// b: { mode, cleared, secPerPair, hints, undos, rerolls, earlyQuit, stalled, progress }
export function recordBoard(d, b) {
  d.boards.push({
    mode: b.mode, cleared: !!b.cleared, secPerPair: Math.round((b.secPerPair || 0) * 100) / 100,
    hints: b.hints | 0, undos: b.undos | 0, rerolls: b.rerolls | 0,
    earlyQuit: !!b.earlyQuit, stalled: !!b.stalled, progress: Math.round(clamp01(b.progress ?? (b.cleared ? 1 : 0)) * 100) / 100,
  });
  d.boards = d.boards.slice(-WINDOW);
  const bad = b.stalled || b.earlyQuit || !b.cleared;
  if (bad) { d.streakStalls++; d.streakClears = 0; d.relief = RELIEF_BOARDS; }
  else { d.streakClears++; d.streakStalls = 0; if (d.relief > 0) d.relief--; }
  d.pressure = computePressure(d);
  d.updated = Date.now();
  return d;
}

// Target pressure from the rolling window, then eased toward it so it moves smoothly.
export function computePressure(d) {
  const w = d.boards;
  if (!w.length) return START_PRESSURE;
  const n = w.length;
  const clearRate = w.filter(b => b.cleared).length / n;
  const assists = w.reduce((s, b) => s + b.hints + b.undos + b.rerolls, 0) / n;
  const quits = w.filter(b => b.earlyQuit || b.stalled).length / n;
  const speeds = w.filter(b => b.cleared && b.secPerPair > 0).map(b => b.secPerPair);
  const pace = speeds.length ? speeds.reduce((s, v) => s + v, 0) / speeds.length : 4;
  // fast clears (under ~2 s per pair) push up, slow clears (over ~6 s per pair) ease down
  const speedScore = clamp01((6 - pace) / 4);
  let target = 0.15 + 0.45 * clearRate + 0.35 * speedScore - 0.06 * Math.min(assists, 4) - 0.35 * quits;
  target += 0.04 * Math.min(d.streakClears, 3) - 0.06 * Math.min(d.streakStalls, 3);
  target = clamp01(target);
  if (d.relief > 0) target = Math.min(target, 0.3) * (d.relief === RELIEF_BOARDS ? 0.8 : 1);
  // smooth ramp: move at most 0.12 per board toward the target, relief drops faster
  const cur = clamp01(d.pressure);
  const step = d.relief > 0 ? 0.2 : 0.12;
  const next = cur + Math.max(-step, Math.min(step, target - cur));
  return Math.round(clamp01(next) * 1000) / 1000;
}

// Levers derived from pressure for the next deal.
export function ddaLevers(d, mode) {
  const p = clamp01(d.pressure);
  return {
    pressure: p,
    // peelOrder deepBias: low pressure favours surface pairs, high pressure buries pairs deeper
    deepBias: Math.round((0.15 + 1.05 * p) * 100) / 100,
    // Curtain Layers: share of covered tiles that start face-down
    curtainShare: Math.round((0.55 + 0.45 * p) * 100) / 100,
    // Wax Seal: multiplier on the number of sealed pairs
    sealScale: Math.round((0.6 + 0.8 * p) * 100) / 100,
    // Auto tier thresholds: skilled players under high pressure promote a bit sooner,
    // struggling players under low pressure step back a bit sooner
    promoteShift: Math.round((0.5 - p) * 0.08 * 1000) / 1000,
    demoteShift: Math.round((0.5 - p) * 0.06 * 1000) / 1000,
    relief: d.relief,
    mode,
  };
}

export function telemetrySummary(d) {
  const w = d.boards;
  if (!w.length) return "no boards recorded yet";
  const n = w.length;
  const cleared = w.filter(b => b.cleared).length;
  const speeds = w.filter(b => b.cleared && b.secPerPair > 0).map(b => b.secPerPair);
  const pace = speeds.length ? (speeds.reduce((s, v) => s + v, 0) / speeds.length).toFixed(1) + " s/pair" : "n/a";
  const assists = w.reduce((s, b) => s + b.hints + b.undos + b.rerolls, 0);
  const quits = w.filter(b => b.earlyQuit).length, stalls = w.filter(b => b.stalled).length;
  return "last " + n + " boards: " + cleared + " cleared, " + pace + ", " + assists + " hints/undos/rerolls, " + stalls + " stalls, " + quits + " early quits, clear streak " + d.streakClears;
}
