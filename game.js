// Panda Pavilion test build: six modes on top of the verified single-solution solvers.
import * as C from "./solver/classic.mjs?v=feel43";
import * as G from "./solver/gen.mjs?v=feel43";
import { countClassic, classicWitness } from "./solver/solver.mjs?v=feel43";
import { rerollClassic } from "./solver/reroll.mjs?v=feel43";
import { trayPick, buildTrayDeal } from "./solver/tray.mjs?v=feel43";
import { newPlayer, scoreBoard, updatePlayer } from "./solver/engine.mjs?v=feel43";
import { assignVisualFaces } from "./solver/visual.mjs?v=feel43";
import { loadDDA, saveDDA, recordBoard, ddaLevers, telemetrySummary } from "./dda.js?v=feel43";
import { faceSVG, faceName, backSVG, FACE_COUNT } from "./faces.js?v=feel43";

const MODES = {
  classic: { label: "Classic", kind: "pair", note: "Match two identical free tiles. Every tile is face-up." },
  tray: { label: "4-Box", kind: "tray", note: "Tap a free tile to move it into the four-slot tray. Two matching tiles in the tray clear together, and four unmatched tiles in the tray fill it. Every tile is face-up." },
  unlimited: { label: "Unlimited", kind: "pair", endless: true, note: "A never-ending rising board. Match free tiles across any visible layer to dig down through the stacks. Once the top layer is completely cleared, the whole board rises up one level and a fresh staggered layer spawns underneath." },
  memory: { label: "Memory Table", kind: "pair", note: "Every tile starts face-down. Select a free tile to flip it; it stays face-up until you pick a second tile. A matching pair clears, and a mismatch stays visible for a moment before both flip back." },
  wax: { label: "Wax Seal", kind: "pair", note: "Sealed tiles carry a wax stamp and cannot be matched until enough pairs have been cleared. The count on each seal shows how many more pairs are needed." },
  curtain: { label: "Curtain Layers", kind: "pair", note: "Every tile under another tile starts face-down and stays face-down after it is uncovered, until you select it." },
};
const TIER_NAMES = { 1: "Courtyard", 2: "Bamboo Bridge", 3: "Twin Pavilions", 4: "Jade Pagoda", 5: "Dragon Gate", 6: "Shanghai Turtle", 7: "Ring & Cross" };
function chosenLayout(tier) {
  if (layoutChoice !== "auto") return Number(layoutChoice);
  return isEndless() ? 7 : tier;
}
const PEEK_MS = 1400;
const MISMATCH_MS = 650;
const NEXT_BOARD_MS = 2200;

const $ = (id) => document.getElementById(id);
const table = $("table");

// ---------- persistence ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const players = {};
function player(mode) {
  if (!players[mode]) players[mode] = Object.assign(newPlayer(), { tier: 3 }, store.get("heirloom.player." + mode, {}));
  return players[mode];
}
function savePlayer(mode) { store.set("heirloom.player." + mode, players[mode]); }

let run = Object.assign({ streak: 0, best: 0, pairs: 0, boards: 0, rises: 0 }, store.get("heirloom.unlimited", {}));
const highScores = store.get("heirloom.highscores", {});
function saveRun() { store.set("heirloom.unlimited", run); }
function saveHighScore(mode, val) {
  if (val > (highScores[mode] || 0)) { highScores[mode] = val; store.set("heirloom.highscores", highScores); }
}

// Classic Mahjong Solitaire scoring: base points by suit x consecutive same-suit chain multiplier.
const SUIT_INFO = {
  char:   { label: "Characters", base: 20 },
  dots:   { label: "Dots",       base: 40 },
  bamboo: { label: "Bamboo",     base: 60 },
  wind:   { label: "Winds",      base: 80 },
  dragon: { label: "Dragons",    base: 100 },
  season: { label: "Seasons",    base: 140 },
};
function faceSuit(f) {
  const k = ((f % 38) + 38) % 38;
  if (k < 9)  return "dots";
  if (k < 18) return "bamboo";
  if (k < 27) return "char";
  if (k < 31) return "wind";
  if (k < 34) return "dragon";
  return "season";
}
function spawnScoreFloat(x, y, pts, tag, isChain) {
  const pop = document.createElement("div");
  pop.className = "score-float" + (isChain ? " chain" : "");
  pop.style.left = Math.round(x) + "px";
  pop.style.top = Math.round(y) + "px";
  pop.innerHTML = '<span class="pts">+' + pts.toLocaleString() + '</span>' + (tag ? '<span class="tag">' + tag + '</span>' : '');
  table.appendChild(pop);
  setTimeout(() => pop.remove(), 1000);
}
function pulseScore() {
  for (const id of ["scoreOut", "smScore"]) {
    const el = $(id);
    if (!el) continue;
    el.classList.remove("score-pop");
    void el.offsetWidth;
    el.classList.add("score-pop");
  }
}
function tileCenter(p) {
  const el = tileEls[p];
  if (!el) return { x: table.clientWidth / 2, y: table.clientHeight / 2 };
  return { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2 };
}
function awardMatch(face, pA, pB) {
  const suit = faceSuit(face);
  const info = SUIT_INFO[suit];
  if (S.lastSuit === suit) S.suitChain++;
  else { S.lastSuit = suit; S.suitChain = 1; }
  const pts = info.base * S.suitChain;
  S.score += pts;
  saveHighScore(S.mode, S.score);
  const cA = tileCenter(pA);
  const cB = pB !== undefined ? tileCenter(pB) : cA;
  const tag = S.suitChain >= 2 ? (info.label + " ×" + S.suitChain) : "";
  spawnScoreFloat((cA.x + cB.x) / 2, (cA.y + cB.y) / 2, pts, tag, S.suitChain >= 2);
  pulseScore();
}
function awardBonus(pts, tag) {
  S.score += pts;
  saveHighScore(S.mode, S.score);
  spawnScoreFloat(table.clientWidth / 2, table.clientHeight * 0.22, pts, tag, true);
  pulseScore();
}

// ---------- dynamic difficulty (pressure shaping only; deals stay guaranteed solvable) ----------
let dda = loadDDA(store);
const DDA_MODES = new Set(["classic", "tray", "memory", "wax", "curtain"]);
function ddaActive() { return DDA_MODES.has(S.mode); }
function levers() { return ddaActive() ? ddaLevers(dda, S.mode) : { pressure: 0.5, deepBias: 0.5, curtainShare: 1, sealScale: 1, promoteShift: 0, demoteShift: 0, relief: 0 }; }
function boardProgress() { return S.L ? 1 - C.popcount(S.m) / S.L.n : 0; }
function noteAbandon(earlyQuit) {
  if (!ddaActive() || !S.L || S.over || !S.touched) return;
  const pairs = Math.max(1, S.clearedPairs);
  const secs = (S.elapsed + (S.running ? performance.now() - S.started : 0)) / 1000;
  recordBoard(dda, { mode: S.mode, cleared: false, earlyQuit, stalled: !earlyQuit, progress: boardProgress(), secPerPair: secs / pairs, hints: S.hints, undos: S.undos, rerolls: S.rerolls });
  saveDDA(store, dda);
  S.touched = false; // count each abandoned board once
}
// Layout picker: "auto" follows the skill tier, except Unlimited, which defaults to Ring & Cross.
let layoutChoice = store.get("heirloom.layout", "auto");
if (!(layoutChoice === "auto" || (Number(layoutChoice) >= 1 && Number(layoutChoice) <= 7))) layoutChoice = "auto";

// Tray mode uses lighter promotion thresholds, because the sandbox showed it promotes slowly.
function updateTrayPlayer(p, x, shift = {}) {
  const a = p.boards < 5 ? 0.35 : 0.2;
  p.skill = (1 - a) * p.skill + a * x;
  p.recent.push(x); if (p.recent.length > 4) p.recent.shift();
  p.boards++; p.boardsAtTier++;
  if (p.hold > 0) p.hold--;
  const avg = p.recent.reduce((s, v) => s + v, 0) / p.recent.length;
  let next = p.tier;
  if (p.hold === 0 && p.boardsAtTier >= 3) {
    if (p.tier < 6 && p.skill >= 0.66 + (shift.promote ?? 0) && avg >= 0.62 + (shift.promote ?? 0)) next = p.tier + 1;
    else if (p.tier > 1 && p.recent.length >= 4 && p.skill <= 0.34 + (shift.demote ?? 0) && avg <= 0.34 + (shift.demote ?? 0)) next = p.tier - 1;
  }
  if (next !== p.tier) { p.changes.push({ board: p.boards, from: p.tier, to: next }); p.tier = next; p.boardsAtTier = 0; p.hold = 2; p.recent = []; }
  p.history.push(p.tier);
}

// ---------- sound ----------
let soundOn = store.get("heirloom.sound", true);
let actx = null;
function tone(freq, dur, type = "triangle", gain = 0.08, delay = 0) {
  if (!soundOn) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime + delay;
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur);
  } catch {}
}
const sfx = {
  click: () => tone(880, 0.05, "square", 0.03),
  peek: () => tone(520, 0.07, "triangle", 0.04),
  match: () => { tone(660, 0.12, "triangle", 0.07); tone(990, 0.18, "sine", 0.05, 0.05); },
  bad: () => tone(180, 0.12, "sawtooth", 0.03),
  rise: () => { [392, 523, 659].forEach((f, i) => tone(f, 0.18, "triangle", 0.05, i * 0.06)); },
  win: () => { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, "triangle", 0.06, i * 0.11)); },
};

// ---------- game state ----------
const S = {
  mode: store.get("heirloom.mode", "classic"),
  fresh: [], arrived: [], bounds: null, topLayer: 0, baseLayer0: [], rises: 0, riseTimer: 0,
  board: null, L: null, face: null, m: null, tray: [],
  down: null, peek: -1, peekTimer: 0, selected: -1,
  shown: [], lock: false, mismatchTimer: 0, nextTimer: 0, touched: false, hintTimer: 0, dealTimer: 0, deals: 0,
  seals: null, witness: null, trayWitness: null,
  history: [], hints: 0, undos: 0, rerolls: 0, mistakes: 0,
  started: 0, elapsed: 0, running: false, clearedPairs: 0, over: false,
  stats: { buildMs: 0, verifyMs: 0, unique: false, rerollMs: 0, rerollOk: 0, rerollFail: 0, lastScore: null },
};

function isTray() { return MODES[S.mode].kind === "tray"; }
// Face-down tiles belong only to the hide modes.
const HIDE_MODES = new Set(["memory", "curtain"]);
function isEndless() { return !!MODES[S.mode].endless; }

function makeFaceDown(mode, L, tier, blanks, curtainShare = 1) {
  const down = new Uint8Array(L.n);
  const start = C.fullMask(L);
  if (mode === "memory") down.fill(1);
  else if (mode === "curtain") {
    // DDA sets how many of the covered tiles start face-down; the deepest covered tiles hide first.
    const cand = [];
    for (let p = 0; p < L.n; p++) if (L.positions[p].layer < Math.max(...L.positions.map(q => q.layer)) && C.covered(L, start, p)) cand.push(p);
    cand.sort((a, b) => L.positions[a].layer - L.positions[b].layer || a - b);
    const keep = Math.round(cand.length * curtainShare);
    for (let k = 0; k < keep; k++) down[cand[k]] = 1;
  }
  return down;
}

function makeSeals(L, witness, tier, sealScale = 1) {
  const seals = new Int16Array(L.n);
  if (!witness) return seals;
  const count = Math.max(1, Math.min(witness.length - 2, Math.round((2 + tier) * sealScale)));
  const picks = [];
  for (let k = Math.floor(witness.length * 0.35); k < witness.length; k++) picks.push(k);
  const chosen = picks.filter((_, i) => i % Math.max(1, Math.floor(picks.length / count)) === 0).slice(0, count);
  for (const k of chosen) { const [a, b] = witness[k]; const need = Math.max(1, Math.floor(k * 0.6)); seals[a] = need; seals[b] = need; }
  return seals;
}
const sealed = (p) => S.seals && S.seals[p] > S.clearedPairs;

// Leaving an unfinished Unlimited board ends the streak.
function abandonCheck() {
  if (isEndless() && S.L && !S.over && S.touched && run.streak > 0) { run.streak = 0; saveRun(); }
}

// ---------- timer: waits for Start, can be paused, and can be switched off ----------
let timerOn = store.get("heirloom.timer", false) === true;
function stopClock() {
  if (S.running) S.elapsed += performance.now() - S.started;
  S.running = false;
}
function resumeClock() {
  if (!timerOn || !S.clockStarted || S.running || S.over) return;
  S.started = performance.now(); S.running = true;
}
function toggleClock() {
  if (!timerOn || S.over) return;
  if (S.running) stopClock();
  else { S.clockStarted = true; S.started = performance.now(); S.running = true; }
  renderClockControls();
}
function clockLabel() {
  if (S.running) return "Pause";
  return S.clockStarted ? "Resume" : "Start";
}
function renderClockControls() {
  const t = S.elapsed + (S.running ? performance.now() - S.started : 0);
  $("timeOut").textContent = fmt(t);
  $("smTime").textContent = fmt(t);
  for (const id of ["startBtn", "smStart"]) { $(id).textContent = clockLabel(); $(id).disabled = S.over; }
  $("timeStat").hidden = !timerOn;
  $("smTimeGroup").hidden = !timerOn;
  for (const id of ["timerBtn", "smTimer"]) { $(id).textContent = timerOn ? "Timer: On" : "Timer: Off"; $(id).setAttribute("aria-pressed", String(timerOn)); }
  const gate = $("startGate");
  if (gate) {
    const gated = timerOn && !S.running && !S.over;
    gate.hidden = !gated;
    $("startGateBtn").textContent = S.clockStarted ? "Resume Timer" : "Start Timer";
  }
}
function setTimerOn(on) {
  timerOn = on; store.set("heirloom.timer", on);
  if (!on) stopClock();
  renderClockControls();
}

function newBoard(tierOverride) {
  noteAbandon(true);
  abandonCheck();
  clearTimeout(S.nextTimer); S.nextTimer = 0;
  clearTimeout(S.hintTimer); S.hintTimer = 0;
  clearMismatch();
  endPeek();
  S.selected = -1;
  const p = player(S.mode);
  const skillTier = tierOverride ?? p.tier;
  const tier = chosenLayout(skillTier);
  const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
  const t0 = performance.now();
  const lv = levers(); S.levers = lv;
  const portrait = !isEndless() && window.innerWidth < 760 && window.innerHeight > window.innerWidth;
  const b = isTray() ? G.buildTray(tier, seed, { deepBias: lv.deepBias, portrait }) : G.buildClassic(tier, seed, { deepBias: lv.deepBias, portrait });
  const buildMs = performance.now() - t0;
  let nextUid = (S.nextUid || 1);
  const initPos = b.L.positions.map(q => ({ ...q, uid: nextUid++ }));
  S.nextUid = nextUid;
  S.L = isEndless() ? C.buildLayoutGraph(initPos, tier) : b.L;
  if (!isEndless()) S.L.positions.forEach((q, i) => { q.uid = initPos[i].uid; });
  S.face = b.face.slice(); S.m = C.fullMask(S.L); S.tray = [];
  const xs0 = S.L.positions.map(q => q.x), ys0 = S.L.positions.map(q => q.y);
  S.topLayer = Math.max(...S.L.positions.map(q => q.layer));
  S.bounds = {
    minX: Math.min(...xs0),
    maxX: Math.max(...xs0) + 2 + (isEndless() ? 1 : 0),
    minY: Math.min(...ys0),
    maxY: Math.max(...ys0) + 2 + (isEndless() ? 1 : 0),
    maxLayer: S.topLayer,
  };
  const rawBase0 = S.L.positions.filter(q => q.layer === 0).map(({ x, y }) => ({ x, y }));
  if (rawBase0.length % 2 === 1) rawBase0.pop();
  S.baseLayer0 = rawBase0;
  S.rises = 0;
  S.board = b; S.tier = tier; S.seed = seed;
  S.down = makeFaceDown(S.mode, b.L, tier, b.blanks, lv.curtainShare);
  S.witness = null; S.trayWitness = null;
  const v0 = performance.now();
  if (isTray()) { S.face = assignVisualFaces(b.L, S.face, null, seed ^ 0x9e3779b9).face; S.trayWitness = b.witness; S.stats.unique = b.unique; }
  else {
    const vf = assignVisualFaces(b.L, S.face, null, seed ^ 0x9e3779b9);
    S.face = vf.face;
    S.stats.solCount = b.solCount;
    S.stats.maxSol = b.maxSol;
    S.stats.trapRate = b.trapRate;
    if (vf.oneToOne && b.L.n <= 108) {
      S.stats.unique = b.valid;
      S.witness = b.witness || classicWitness(b.L, S.face, S.m, 3000);
    } else {
      S.stats.unique = b.valid && vf.oneToOne;
      S.stats.solvableWitness = b.valid;
      S.witness = b.witness || null;
    }
  }
  S.stats.verifyMs = performance.now() - v0;
  S.stats.buildMs = buildMs;
  S.seals = S.mode === "wax" ? makeSeals(b.L, S.witness, tier, lv.sealScale) : null;
  S.fresh = []; S.arrived = [];
  S.history = []; S.hints = 0; S.undos = 0; S.rerolls = 0; S.mistakes = 0; S.clearedPairs = 0; S.score = 0; S.lastSuit = null; S.suitChain = 0; S.stallNoted = false;
  S.selected = -1; endPeek(); S.over = false; S.touched = false;
  S.elapsed = 0; S.started = performance.now(); S.running = false; S.clockStarted = false; // the clock waits for Start
  stopFireworks(); clearTrayVfx();
  hideBanner();
  buildTiles();
  render();
  dealAnimation();
}

function snapshot() {
  S.history.push({ L: S.L, rises: S.rises, m: S.m.slice(), face: S.face.slice(), tray: S.tray.slice(), down: S.down.slice(), clearedPairs: S.clearedPairs, score: S.score, lastSuit: S.lastSuit, suitChain: S.suitChain, witness: S.witness, trayWitness: S.trayWitness, fresh: S.fresh.slice(), runPairs: run.pairs, runStreak: run.streak, runRises: run.rises || 0 });
  if (S.history.length > 200) S.history.shift();
}

// ---------- tiles ----------
let tileEls = [];
let shadowEls = [];
let shadowGroups = new Map();

function ensureShadowGroup(layer) {
  let grp = shadowGroups.get(layer);
  if (!grp) {
    grp = document.createElement("div");
    grp.className = "layer-shadow-group";
    grp.dataset.shadowLayer = String(layer);
    grp.style.zIndex = String(layer * 1000 - 1);
    table.appendChild(grp);
    shadowGroups.set(layer, grp);
  }
  return grp;
}

function buildTiles() {
  table.innerHTML = "";
  tileEls = [];
  shadowEls = [];
  shadowGroups = new Map();
  const order = S.L.positions.map((q, p) => p).sort((a, b) => {
    const A = S.L.positions[a], B = S.L.positions[b];
    return A.layer - B.layer || A.y - B.y || A.x - B.x;
  });
  for (const p of order) {
    const el = document.createElement("button");
    el.type = "button"; el.className = "tile"; el.dataset.p = String(p); el.dataset.uid = String(S.L.positions[p].uid || p); el.dataset.layer = String(S.L.positions[p].layer);
    el.innerHTML = '<span class="base"></span><span class="body"></span><span class="back">' + backSVG() + '</span><span class="seal" aria-hidden="true"></span>';
    el.addEventListener("click", (e) => { e.preventDefault(); onTile(Number(el.dataset.p)); });
    el.addEventListener("dblclick", (e) => e.preventDefault());
    table.appendChild(el);
  }
  tileEls = S.L.positions.map((_, p) => table.querySelector('.tile[data-p="' + p + '"]'));
  layout();
}

// Portrait phones: let the felt run down to the bottom of the screen instead of a fixed box.
let phoneUI = false;
function applyPhoneUI() {
  const on = window.innerWidth < 760 && window.innerHeight > window.innerWidth;
  if (on === phoneUI) return;
  phoneUI = on;
  document.body.classList.toggle("phone-ui", on);
  if (on) $("sideMenu").hidden = false;
  else { closePhoneMenu(); $("sideMenu").hidden = !document.body.classList.contains("fullscreen-mode"); }
}
function closePhoneMenu() {
  document.body.classList.remove("phone-menu-open");
  $("phoneMenuBtn").setAttribute("aria-expanded", "false");
}
function sizeFelt() {
  applyPhoneUI();
  const wrap = table.parentElement;
  if (phoneUI) { wrap.style.minHeight = ""; return; }
  const tall = window.innerWidth < 760 && window.innerHeight > window.innerWidth && !document.body.classList.contains("fullscreen-mode");
  if (!tall) { wrap.style.minHeight = ""; return; }
  const top = wrap.getBoundingClientRect().top + window.scrollY;
  wrap.style.minHeight = Math.max(380, Math.round(window.innerHeight - top - 10)) + "px";
}
function layout() {
  if (!S.L) return;
  sizeFelt();
  const pos = S.L.positions;
  const bnd = fitBounds() || S.bounds;
  const maxLayer = bnd ? bnd.maxLayer : Math.max(...pos.map(q => q.layer));
  const xs = pos.map(q => q.x), ys = pos.map(q => q.y);
  const minX = bnd ? bnd.minX : Math.min(...xs);
  const maxX = bnd ? bnd.maxX : Math.max(...xs) + 2;
  const minY = bnd ? bnd.minY : Math.min(...ys);
  const maxY = bnd ? bnd.maxY : Math.max(...ys) + 2;
  const W = table.clientWidth, H = Math.max(120, table.clientHeight);
  const spanX = (maxX - minX) / 2, spanY = (maxY - minY) / 2;
  const depthX = 0.1, depthY = 0.16; // side wall thickness, in tile widths
  const lift = 0.07; // diagonal offset per layer so lower tiles peek out
  const narrow = W < 480;
  const padX = narrow ? 8 + maxLayer * 2 : 16 + maxLayer * 3;
  const padY = narrow ? 8 + maxLayer * 2 : 16 + maxLayer * 3;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const snap = (v) => Math.round(v * dpr) / dpr;

  const trayOn = isTray();
  // Dock the 4-Box beside the board or under it, whichever leaves bigger tiles (always beside on wide screens).
  const twIf = (side) => {
    const ux = spanX + depthX + maxLayer * lift + 0.14 + (side ? 2.0 : 0);
    const uy = spanY + depthY + maxLayer * lift + 0.14 + (side ? 0 : 2.0);
    const aw = W - padX * 2 - (side ? 44 + 32 : 0);
    const ah = H - padY * 2 - (side ? 0 : 14 + 52) - (phoneUI ? 40 : 0);
    return Math.min(aw / ux, (ah / Math.max(uy, side ? 2.15 : 0)) * 0.76);
  };
  const sideTray = trayOn && (W >= 620 || twIf(true) > twIf(false));
  const bottomTray = trayOn && !sideTray;
  const unitsX = spanX + depthX + maxLayer * lift + 0.14;
  const unitsY = spanY + depthY + maxLayer * lift + 0.14;

  // Reserve exact 2x2 full-size tile space for the 4-Box dock (side on desktop/tablet, bottom on portrait mobile)
  const gapBetween = sideTray ? (W >= 1024 ? 86 : 44) : 14;
  const dockChromeW = 32; // padding + 8px grid gap + border
  const dockChromeH = 52; // header + padding + 8px grid gap + border
  const availW = sideTray ? (W - padX * 2 - gapBetween - dockChromeW) : (W - padX * 2);
  const topInset = phoneUI ? 40 : 0; // keep tiles clear of the corner menu button
  const availH = (bottomTray ? (H - padY * 2 - gapBetween - dockChromeH) : (H - padY * 2)) - topInset;
  const effUnitsX = sideTray ? (unitsX + 2.0) : unitsX;
  const effUnitsY = bottomTray ? (unitsY + 2.0) : Math.max(unitsY, sideTray ? 2.15 : 0);

  const tw = snap(Math.min(availW / effUnitsX, (availH / effUnitsY) * 0.76, 104));
  const th = snap(tw / 0.76);
  const totalW = (spanX + depthX + maxLayer * lift) * tw;
  const totalH = (spanY + depthY + maxLayer * lift) * th;

  const dockW = 2 * tw + dockChromeW;
  const dockH = 2 * th + dockChromeH;

  let boardLeft, boardTop;
  if (sideTray) {
    const groupW = totalW + gapBetween + dockW;
    boardLeft = snap(Math.max(padX, (W - groupW) / 2 - 14));
    boardTop = snap((H - totalH) / 2);
  } else if (bottomTray) {
    const groupH = totalH + gapBetween + dockH;
    boardLeft = snap((W - totalW) / 2);
    boardTop = snap((H - groupH) / 2);
  } else {
    boardLeft = snap((W - totalW) / 2);
    boardTop = snap((H - totalH) / 2);
  }

  boardTop = snap(boardTop + topInset / 2);
  const offX = snap(boardLeft + maxLayer * lift * tw);
  const offY = snap(boardTop + maxLayer * lift * th);
  table.style.setProperty("--tw", tw + "px");
  table.style.setProperty("--th", th + "px");

  const dock = $("fsTrayDock");
  if (dock) {
    dock.style.setProperty("--tw", tw + "px");
    dock.style.setProperty("--th", th + "px");
    if (sideTray) {
      // Shift dock ~1 inch further right (clamped inside felt border) and align 2x2 grid midline with middle board row
      const desiredLeft = boardLeft + totalW + gapBetween + 26;
      const maxLeft = W - dockW - 22;
      const dockLeft = snap(table.offsetLeft + Math.min(desiredLeft, maxLeft));
      const boardMidY = offY + (spanY * th) / 2;
      const gridMidFromDockTop = 32 + th + 4; // 10px top pad + 14px header + 8px gap + 1 tile + half 8px grid gap
      const dockTop = snap(table.offsetTop + Math.max(8, Math.min(H - dockH - 8, boardMidY - gridMidFromDockTop)));
      dock.style.left = dockLeft + "px";
      dock.style.top = dockTop + "px";
    } else if (bottomTray) {
      dock.style.left = snap(table.offsetLeft + (W - dockW) / 2) + "px";
      dock.style.top = snap(table.offsetTop + boardTop + totalH + gapBetween) + "px";
    }
  }

  for (let p = 0; p < pos.length; p++) {
    const q = pos[p];
    const left = snap(offX + ((q.x - minX) / 2) * tw - q.layer * lift * tw);
    const top = snap(offY + ((q.y - minY) / 2) * th - q.layer * lift * th);
    const el = tileEls[p];
    el.style.left = left + "px"; el.style.top = top + "px";
    el.dataset.layer = String(q.layer); el.style.zIndex = String(q.layer * 1000 + Math.round((q.x + q.y) * 4));
    if (q.layer >= 1) {
      const grp = ensureShadowGroup(q.layer);
      let sh = shadowEls[p];
      if (!sh) {
        sh = document.createElement("div");
        sh.className = "tile-cast";
        shadowEls[p] = sh;
      }
      if (sh.parentNode !== grp) grp.appendChild(sh);
      sh.style.left = snap(left - tw * 0.055) + "px";
      sh.style.top = snap(top + th * 0.045) + "px";
      sh.style.width = snap(tw * 1.24) + "px";
      sh.style.height = snap(th * 1.18) + "px";
      sh.classList.toggle("gone", !C.has(S.m, p));
    } else if (shadowEls[p]) {
      shadowEls[p].remove();
      shadowEls[p] = null;
    }
  }
}
window.addEventListener("resize", () => { layout(); });

// Portrait phones: size the board to the tiles still in play, so tiles grow as the board clears.
function fitMode() {
  return !isEndless() && window.innerWidth < 760 && window.innerHeight > window.innerWidth;
}
function fitBounds() {
  if (!fitMode()) return null;
  const pos = S.L.positions;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, maxLayer = 0, any = false;
  for (let p = 0; p < pos.length; p++) {
    if (!C.has(S.m, p)) continue;
    const q = pos[p]; any = true;
    if (q.x < minX) minX = q.x; if (q.x + 2 > maxX) maxX = q.x + 2;
    if (q.y < minY) minY = q.y; if (q.y + 2 > maxY) maxY = q.y + 2;
    if (q.layer > maxLayer) maxLayer = q.layer;
  }
  if (!any) return null;
  return { minX, maxX, minY, maxY, maxLayer };
}
let fitKey = "", fitTimer = 0;
function refitSoon() {
  if (!fitMode()) { fitKey = ""; return; }
  const b = fitBounds();
  const key = b ? [b.minX, b.maxX, b.minY, b.maxY, b.maxLayer].join(",") : "";
  if (key === fitKey) return;
  const first = fitKey === "";
  fitKey = key;
  clearTimeout(fitTimer);
  if (first || reduceMotion.matches) { layout(); return; }
  fitTimer = setTimeout(() => {
    table.classList.add("refit");
    layout();
    setTimeout(() => table.classList.remove("refit"), 480);
  }, 240);
}

function isDown(p) {
  if (!S.down || S.down[p] !== 1) return false;
  if (!HIDE_MODES.has(S.mode)) return false;
  if (isTray()) return S.peek !== p;
  return S.selected !== p && !S.shown.includes(p);
}

function popTiles(ids) {
  if (reduceMotion.matches) return;
  for (const p of ids) {
    const el = tileEls[p];
    if (!el) continue;
    const sh = shadowEls[p];
    el.classList.remove("selected", "hint", "shake", "gone");
    el.classList.add("popping");
    if (sh) { sh.classList.remove("shake", "gone"); sh.classList.add("popping"); }
    setTimeout(() => {
      el.classList.remove("popping");
      if (!C.has(S.m, p)) el.classList.add("gone");
      if (sh) {
        sh.classList.remove("popping");
        if (!C.has(S.m, p)) sh.classList.add("gone");
      }
    }, 220);
  }
}
function shakeTile(p) {
  const el = tileEls[p];
  if (!el || reduceMotion.matches) return;
  const sh = shadowEls[p];
  el.classList.remove("shake");
  if (sh) sh.classList.remove("shake");
  void el.offsetWidth;
  el.classList.add("shake");
  if (sh) sh.classList.add("shake");
  setTimeout(() => {
    el.classList.remove("shake");
    if (sh) sh.classList.remove("shake");
  }, 250);
}

function render() {
  const L = S.L;
  for (let p = 0; p < L.n; p++) {
    const el = tileEls[p];
    const present = C.has(S.m, p);
    if (present) el.classList.remove("popping");
    el.classList.toggle("gone", !present && !el.classList.contains("popping"));
    if (shadowEls[p]) {
      if (present) shadowEls[p].classList.remove("popping");
      shadowEls[p].classList.toggle("gone", !present && !el.classList.contains("popping"));
    }
    if (!present) continue;
    const body = el.querySelector(".body");
    const f = S.face[p] % FACE_COUNT;
    if (body.dataset.f !== String(f)) { body.innerHTML = faceSVG(f); body.dataset.f = String(f); }
    const free = C.isFree(L, S.m, p);
    el.classList.toggle("down", !!isDown(p));
    el.classList.toggle("peek", isTray() && S.peek === p);
    el.classList.toggle("blocked", !free);
    el.classList.toggle("selected", S.selected === p || S.shown.includes(p));
    el.classList.toggle("mismatch", S.lock && S.shown.includes(p));
    el.classList.toggle("sealed", !!sealed(p));
    el.classList.toggle("fresh-bottom", S.arrived.includes(p));
    if (sealed(p)) el.querySelector(".seal").textContent = String(S.seals[p] - S.clearedPairs);
    el.setAttribute("aria-label", (isDown(p) ? "Face-down tile" : faceName(f)) + (free ? "" : ", blocked") + (sealed(p) ? ", sealed" : ""));
  }
  $("tierOut").textContent = TIER_NAMES[S.tier] + " · " + S.L.n + (isEndless() ? " tiles" : "");
  $("tierOut").closest(".hud-item").querySelector(".hud-label").textContent = "Layout";
  $("leftOut").textContent = String(availableMoves());
  const trayMode = isTray();
  const prevTrayActive = document.body.classList.contains("tray-active");
  document.body.classList.toggle("tray-active", trayMode);
  $("trayStat").hidden = true;
  $("fsTrayDock").hidden = !trayMode;
  if (trayMode) renderTray();
  else $("fsTray").innerHTML = "";
  if (prevTrayActive !== trayMode && document.body.classList.contains("fullscreen-mode")) {
    requestAnimationFrame(() => layout());
  }
  refitSoon();
  $("scoreOut").textContent = S.score.toLocaleString();
  const chainText = S.suitChain >= 2 && S.lastSuit ? (SUIT_INFO[S.lastSuit].label + " ×" + S.suitChain) : "";
  $("chainOut").textContent = chainText;
  $("chainOut").hidden = !chainText;
  $("undoBtn").disabled = S.history.length === 0 || S.over;
  syncSideMenu();
  renderClockControls();
  renderLab();
}

function availableMoves() {
  if (!S.L) return 0;
  if (isTray()) return C.freeList(S.L, S.m).filter((t) => !trayPick(S.face, S.tray, t).overflow).length;
  return C.legalPairs(S.L, S.face, S.m).filter(([a, b]) => !sealed(a) && !sealed(b)).length;
}

function renderTray() {
  const tray = $("tray");
  tray.innerHTML = "";
  for (let i = 0; i < 4; i++) {
    const s = document.createElement("span");
    s.className = "slot";
    if (i < S.tray.length) { s.classList.add("filled"); s.innerHTML = faceSVG(S.face[S.tray[i]] % FACE_COUNT); }
    tray.appendChild(s);
  }
  const fsTray = $("fsTray");
  if (fsTray) fsTray.innerHTML = tray.innerHTML;
}

// ---------- peek (4-Box only) ----------
function endPeek() { if (S.peekTimer) clearTimeout(S.peekTimer); S.peekTimer = 0; S.peek = -1; }
function startPeek(p) {
  endPeek();
  S.peek = p;
  sfx.peek();
  S.peekTimer = setTimeout(() => { S.peek = -1; S.peekTimer = 0; render(); }, PEEK_MS);
  render();
}

// ---------- mismatch reveal (pair modes) ----------
function clearMismatch() {
  if (S.mismatchTimer) clearTimeout(S.mismatchTimer);
  S.mismatchTimer = 0; S.shown = []; S.lock = false;
}

// ---------- interaction ----------
function onTile(p) {
  if (S.over || S.lock || (timerOn && !S.running) || !C.has(S.m, p)) return;
  if (!C.isFree(S.L, S.m, p)) { sfx.bad(); shakeTile(p); return; }
  if (sealed(p)) { sfx.bad(); shakeTile(p); const left = S.seals[p] - S.clearedPairs; flash("This tile is sealed until " + left + " more pair" + (left === 1 ? " is" : "s are") + " cleared."); return; }
  S.touched = true;
  if (isTray()) {
    if (S.down[p] === 1 && S.peek !== p) {
      if (S.peek !== -1) endPeek();
      startPeek(p);
      return;
    }
    if (S.peek !== -1 && S.peek !== p) endPeek();
    trayTake(p);
    return;
  }
  classicTap(p);
}

function classicTap(p) {
  const faceDownBefore = isDown(p);
  if (S.selected === -1) { S.selected = p; sfx.click(); render(); return; }
  if (S.selected === p) { S.selected = -1; render(); return; }
  const a = S.selected;
  if (S.face[a] === S.face[p]) {
    snapshot();
    C.clearBit(S.m, a); C.clearBit(S.m, p);
    const matchedFace = S.face[a];
    S.clearedPairs++;
    S.selected = -1;
    sfx.match();
    popTiles([a, p]);
    awardMatch(matchedFace, a, p);
    if (isEndless()) { run.pairs++; run.streak++; if (run.streak > run.best) run.best = run.streak; saveRun(); if (topLayerEmpty()) raiseBoard(); }
    render();
    afterMove();
  } else if (HIDE_MODES.has(S.mode) && faceDownBefore) {
    // A face-down tile was just revealed and does not match: show both briefly, then turn them back.
    S.mistakes++;
    sfx.bad();
    S.selected = -1;
    S.shown = [a, p];
    S.lock = true;
    render();
    S.mismatchTimer = setTimeout(() => { clearMismatch(); render(); }, MISMATCH_MS);
  } else {
    // Face-up tiles that do not match: the second tile simply becomes the selected tile.
    S.selected = p;
    sfx.click();
    render();
  }
}


const REDUCE_MOTION = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
let trayVfxAnims = [];
let trayVfxTimers = [];

function clearTrayVfx() {
  for (const t of trayVfxTimers) clearTimeout(t);
  trayVfxTimers = [];
  for (const a of trayVfxAnims) { try { a.cancel(); } catch {} }
  trayVfxAnims = [];
  const layer = $("trayVfx");
  if (layer) layer.innerHTML = "";
}

function trackTrayAnim(anim, onDone) {
  if (!anim) return;
  trayVfxAnims.push(anim);
  const done = () => {
    trayVfxAnims = trayVfxAnims.filter((x) => x !== anim);
    if (onDone) onDone();
  };
  anim.onfinish = done;
  anim.oncancel = done;
}

function activeTrayEl() {
  return $("fsTray");
}

function makeTrayFlyCard(faceId, rect) {
  const card = document.createElement("div");
  card.className = "tray-fly";
  card.style.width = rect.width + "px";
  card.style.height = rect.height + "px";
  card.innerHTML = faceSVG(faceId);
  return card;
}

function animateTrayPark(faceId, fromRect, slotIdx) {
  if (REDUCE_MOTION && REDUCE_MOTION.matches) return;
  const layer = $("trayVfx");
  const trayEl = activeTrayEl();
  const slot = trayEl && trayEl.children[slotIdx];
  if (!layer || !slot || !fromRect || !fromRect.width) return;
  const toRect = slot.getBoundingClientRect();
  if (!toRect.width) return;

  const sx = toRect.width / fromRect.width;
  const sy = toRect.height / fromRect.height;
  const dx = (toRect.left + toRect.width / 2) - (fromRect.left + fromRect.width / 2);
  const dy = (toRect.top + toRect.height / 2) - (fromRect.top + fromRect.height / 2);

  const img = slot.querySelector("img");
  if (img) img.style.visibility = "hidden";

  const card = makeTrayFlyCard(faceId, fromRect);
  card.style.left = fromRect.left + "px";
  card.style.top = fromRect.top + "px";
  layer.appendChild(card);

  const anim = card.animate([
    { transform: "translate3d(0, 0, 0) scale(1) rotate(0deg)", offset: 0 },
    { transform: `translate3d(${(dx * 0.35).toFixed(1)}px, ${(dy * 0.35 - 18).toFixed(1)}px, 0) scale(${((1 + sx) * 0.55).toFixed(3)}, ${((1 + sy) * 0.55).toFixed(3)}) rotate(-4deg)`, offset: 0.38 },
    { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)}) rotate(0deg)`, offset: 1 }
  ], { duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" });

  trackTrayAnim(anim, () => {
    card.remove();
    if (img) img.style.visibility = "";
    const settle = slot.animate([
      { transform: "scale(1.13)" },
      { transform: "scale(1)" }
    ], { duration: 130, easing: "ease-out" });
    trackTrayAnim(settle);
  });
}

function animateTrayMatch(faceId, fromRect, slotRect) {
  if (REDUCE_MOTION && REDUCE_MOTION.matches) return;
  const layer = $("trayVfx");
  if (!layer || !fromRect || !slotRect || !fromRect.width || !slotRect.width) return;

  const cx = slotRect.left + slotRect.width / 2;
  const cy = slotRect.top + slotRect.height / 2;
  const sx = slotRect.width / fromRect.width;
  const sy = slotRect.height / fromRect.height;
  const dx = cx - (fromRect.left + fromRect.width / 2);
  const dy = cy - (fromRect.top + fromRect.height / 2);

  // 1. Keep the parked tile visibly waiting in its 4-Box slot until impact
  const parked = makeTrayFlyCard(faceId, slotRect);
  parked.style.left = slotRect.left + "px";
  parked.style.top = slotRect.top + "px";
  layer.appendChild(parked);

  // 2. Swoop the incoming board tile straight down into the parked tile
  const fly = makeTrayFlyCard(faceId, fromRect);
  fly.style.left = fromRect.left + "px";
  fly.style.top = fromRect.top + "px";
  layer.appendChild(fly);

  const flyDur = 235;
  const tilt = dx >= 0 ? 7 : -7;
  const flyAnim = fly.animate([
    { transform: "translate3d(0, 0, 0) scale(1.06) rotate(0deg)", offset: 0 },
    { transform: `translate3d(${(dx * 0.35).toFixed(1)}px, ${(dy * 0.35 - 24).toFixed(1)}px, 0) scale(${((1 + sx) * 0.58).toFixed(3)}, ${((1 + sy) * 0.58).toFixed(3)}) rotate(${tilt}deg)`, offset: 0.36 },
    { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${(sx * 1.12).toFixed(3)}, ${(sy * 1.12).toFixed(3)}) rotate(${(-tilt * 0.4).toFixed(1)}deg)`, offset: 1 }
  ], { duration: flyDur, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" });
  trackTrayAnim(flyAnim);

  // 3. Impact clash burst right when the incoming tile hits the parked tile
  const timerId = setTimeout(() => {
    trayVfxTimers = trayVfxTimers.filter((t) => t !== timerId);
    parked.classList.add("clash");
    fly.classList.add("clash");

    const pPop = parked.animate([
      { transform: "translate3d(0, 0, 0) scale(1.14) rotate(-5deg)", opacity: 1 },
      { transform: "translate3d(-10px, -14px, 0) scale(1.26) rotate(-12deg)", opacity: 0 }
    ], { duration: 210, easing: "cubic-bezier(0.2, 0.85, 0.3, 1)", fill: "forwards" });
    trackTrayAnim(pPop, () => parked.remove());

    const fPop = fly.animate([
      { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${(sx * 1.16).toFixed(3)}, ${(sy * 1.16).toFixed(3)}) rotate(5deg)`, opacity: 1 },
      { transform: `translate3d(${(dx + 10).toFixed(1)}px, ${(dy - 14).toFixed(1)}px, 0) scale(${(sx * 1.28).toFixed(3)}, ${(sy * 1.28).toFixed(3)}) rotate(12deg)`, opacity: 0 }
    ], { duration: 210, easing: "cubic-bezier(0.2, 0.85, 0.3, 1)", fill: "forwards" });
    trackTrayAnim(fPop, () => fly.remove());

    // Golden shockwave ring
    const ring = document.createElement("div");
    ring.className = "tray-vfx-ring";
    ring.style.left = cx + "px";
    ring.style.top = cy + "px";
    layer.appendChild(ring);
    const rAnim = ring.animate([
      { transform: "scale(0.35)", opacity: 0.95 },
      { transform: "scale(1.9)", opacity: 0 }
    ], { duration: 300, easing: "ease-out", fill: "forwards" });
    trackTrayAnim(rAnim, () => ring.remove());

    // 6-spark radial gold burst
    for (let i = 0; i < 6; i++) {
      const ang = (Math.PI * 2 * i) / 6 + 0.3;
      const dist = 30 + (i % 2) * 10;
      const sp = document.createElement("div");
      sp.className = "tray-vfx-spark";
      sp.style.left = cx + "px";
      sp.style.top = cy + "px";
      layer.appendChild(sp);
      const sAnim = sp.animate([
        { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 },
        { transform: `translate3d(${(Math.cos(ang) * dist).toFixed(1)}px, ${(Math.sin(ang) * dist).toFixed(1)}px, 0) scale(0.25)`, opacity: 0 }
      ], { duration: 270, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" });
      trackTrayAnim(sAnim, () => sp.remove());
    }
  }, flyDur - 15);
  trayVfxTimers.push(timerId);
}

function trayTake(p) {
  const fromRect = tileEls[p] ? tileEls[p].getBoundingClientRect() : null;
  const faceId = S.face[p] % FACE_COUNT;
  const matchIdx = S.tray.findIndex((u) => S.face[u] === S.face[p]);
  const trayEl = activeTrayEl();
  const matchSlotRect = matchIdx >= 0 && trayEl && trayEl.children[matchIdx]
    ? trayEl.children[matchIdx].getBoundingClientRect()
    : null;

  const r = trayPick(S.face, S.tray, p);
  snapshot();
  endPeek();
  C.clearBit(S.m, p);
  S.tray = r.tray;
  if (r.overflow) {
    sfx.bad(); render();
    if (ddaActive() && !S.stallNoted) {
      S.stallNoted = true;
      recordBoard(dda, { mode: S.mode, cleared: false, stalled: true, progress: boardProgress(), secPerPair: S.elapsed / 1000 / Math.max(1, S.clearedPairs), hints: S.hints, undos: S.undos, rerolls: S.rerolls });
      saveDDA(store, dda);
    }
    trayFull();
    return;
  }
  if (r.pair) { S.clearedPairs++; sfx.match(); awardMatch(S.face[p], p); } else sfx.click();
  render();
  if (r.pair && fromRect && matchSlotRect) {
    animateTrayMatch(faceId, fromRect, matchSlotRect);
  } else if (!r.pair && fromRect) {
    animateTrayPark(faceId, fromRect, S.tray.length - 1);
  }
  afterMove();
}

function trayFull() {
  S.over = true; stopClock();
  showBanner("<h3>Game Over</h3><p>The 4-Box is full and no more moves are available. Start a new game, undo the last tile, or reroll the remaining board.</p>", [
    ["New game", () => newBoard()],
    ["Undo", () => { S.over = false; resumeClock(); undo(); }],
    ["Reroll", () => { S.over = false; resumeClock(); reroll(); }],
  ]);
}

// ---------- Unlimited rising layers ----------
// Players match free tiles across any visible layer without instant top-slot refills.
// Only once the highest occupied layer (S.topLayer) is completely empty does the whole board
// lift up by +1 layer and spawn a fresh half-tile-staggered layer underneath at layer 0.
function topLayerEmpty() {
  for (let i = 0; i < S.L.n; i++) {
    if (C.has(S.m, i) && S.L.positions[i].layer >= S.topLayer) return false;
  }
  return true;
}

function raiseBoard() {
  // Capture existing DOM elements by uid so surviving tiles glide smoothly up +1 layer.
  const oldElsByUid = new Map();
  for (let i = 0; i < S.L.n; i++) {
    const q = S.L.positions[i];
    if (C.has(S.m, i) && tileEls[i]) oldElsByUid.set(q.uid, tileEls[i]);
  }
  const rng = C.mulberry32((Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0);
  // Keep all surviving tiles and raise them up until the top layer is occupied (normally +1 layer).
  let survivors = [];
  for (let i = 0; i < S.L.n; i++) {
    if (!C.has(S.m, i)) continue;
    const q = S.L.positions[i];
    survivors.push({ x: q.x, y: q.y, layer: q.layer, uid: q.uid, face: S.face[i] });
  }
  const maxSurv = survivors.length ? Math.max(...survivors.map(s => s.layer)) : -1;
  const liftSteps = Math.max(1, S.topLayer - maxSurv);
  const newBottomIndices = [];
  let nextUid = S.nextUid || 1;
  let allPos = [];
  let allFaces = [];

  for (const s of survivors) {
    allPos.push({ x: s.x, y: s.y, layer: s.layer + liftSteps, uid: s.uid });
    allFaces.push(s.face);
  }
  // Spawn a fresh staggered layer for each lifted level (0 .. liftSteps - 1).
  for (let step = 0; step < liftSteps; step++) {
    S.rises++;
    run.rises = (run.rises || 0) + 1;
    const parity = S.rises % 2;
    const z = liftSteps - 1 - step;
    const slots = [];
    for (const b of S.baseLayer0) {
      const nx = b.x + parity, ny = b.y + parity;
      if (S.bounds && (nx + 2 > S.bounds.maxX || ny + 2 > S.bounds.maxY)) continue;
      slots.push({ x: nx, y: ny, layer: z, uid: nextUid++ });
    }
    if (slots.length % 2 === 1) slots.pop();
    for (const sl of slots) {
      newBottomIndices.push(allPos.length);
      allPos.push(sl);
      allFaces.push(-1);
    }
  }
  S.nextUid = nextUid;
  saveRun();

  const newL = C.buildLayoutGraph(allPos, S.tier);
  const newM = C.fullMask(newL);
  const newFace = Int16Array.from(allFaces);

  // Pair up the newly spawned bottom tiles in reverse-peel order so they remain solvable
  // while favoring faces already on the board for cross-layer matches.
  const bottomMask = new Uint32Array(newL.words);
  for (const idx of newBottomIndices) C.setBit(bottomMask, idx);
  const pairs = C.peelOrder(newL, bottomMask, rng, 0.3) || [];
  const paired = new Set();
  for (const [u, v] of pairs) { paired.add(u); paired.add(v); }
  const leftover = newBottomIndices.filter(idx => !paired.has(idx));
  C.shuffle(leftover, rng);
  for (let k = 0; k + 1 < leftover.length; k += 2) pairs.push([leftover[k], leftover[k + 1]]);

  const counts = new Array(FACE_COUNT).fill(0);
  for (let i = 0; i < newL.n; i++) if (newFace[i] >= 0) counts[newFace[i] % FACE_COUNT]++;
  const nearSame = (idx, f) => {
    const a = newL.positions[idx];
    for (let j = 0; j < newL.n; j++) {
      if (j === idx || newFace[j] !== f) continue;
      const b = newL.positions[j];
      const dx = a.x - b.x, dy = a.y - b.y; if (dx * dx + dy * dy <= 36) return true;
    }
    return false;
  };
  const pickFace = (u, v) => {
    let fallback = Math.floor(rng() * FACE_COUNT);
    for (let k = 0; k < 24; k++) {
      const f = Math.floor(rng() * FACE_COUNT);
      if (counts[f] < 8 && !nearSame(u, f) && !nearSame(v, f)) {
        if (counts[f] > 0 || k >= 12) return f;
        fallback = f;
      }
    }
    return fallback;
  };
  for (const [u, v] of pairs) {
    const f = pickFace(u, v);
    newFace[u] = f; newFace[v] = f;
    counts[f] += 2;
  }

  // Guarantee at least one legal pair is free on the combined rising board.
  if (!C.legalPairs(newL, newFace, newM).length) {
    const free = C.freeList(newL, newM);
    const freeNew = free.filter(i => newBottomIndices.includes(i));
    if (freeNew.length >= 2) {
      newFace[freeNew[1]] = newFace[freeNew[0]];
    } else if (freeNew.length === 1 && free.length >= 2) {
      const other = free.find(i => i !== freeNew[0]);
      newFace[freeNew[0]] = newFace[other];
    }
  }

  S.L = newL;
  S.m = newM;
  S.face = newFace;
  S.down = new Uint8Array(newL.n);
  S.arrived = newBottomIndices.slice();

  // Sync DOM: reuse surviving tile elements so CSS transitions glide them up +1 layer!
  const keepSet = new Set();
  const newTileEls = new Array(newL.n);
  for (let p = 0; p < newL.n; p++) {
    const q = newL.positions[p];
    let el = oldElsByUid.get(q.uid);
    if (el) {
      el.dataset.p = String(p);
      el.classList.remove("gone", "selected", "hint", "fresh-bottom", "deal");
      keepSet.add(el);
    } else {
      el = document.createElement("button");
      el.type = "button"; el.className = "tile fresh-bottom"; el.dataset.p = String(p); el.dataset.uid = String(q.uid);
      el.innerHTML = '<span class="base"></span><span class="body"></span><span class="back">' + backSVG() + '</span><span class="seal" aria-hidden="true"></span>';
      el.addEventListener("click", (e) => { e.preventDefault(); onTile(Number(el.dataset.p)); });
      el.addEventListener("dblclick", (e) => e.preventDefault());
      table.appendChild(el);
      keepSet.add(el);
    }
    newTileEls[p] = el;
  }
  for (const child of Array.from(table.children)) {
    if (!keepSet.has(child)) child.remove();
  }
  tileEls = newTileEls;

  // Trigger smooth rise animation on surviving tiles
  clearTimeout(S.riseTimer);
  if (!reduceMotion.matches) table.classList.add("rising");
  layout();
  sfx.rise();
  awardBonus(250, "Layer Up");
  S.riseTimer = setTimeout(() => {
    table.classList.remove("rising");
    S.arrived = [];
    for (const el of tileEls) el.classList.remove("fresh-bottom");
  }, 460);
}

function afterMove() {
  if (isTray()) {
    if (C.popcount(S.m) === 0 && S.tray.length === 0) return finish();
    if (availableMoves() === 0) {
      S.over = true;
      stopClock();
      sfx.bad();
      if (ddaActive() && !S.stallNoted) {
        S.stallNoted = true;
        recordBoard(dda, { mode: S.mode, cleared: false, stalled: true, progress: boardProgress(), secPerPair: S.elapsed / 1000 / Math.max(1, S.clearedPairs), hints: S.hints, undos: S.undos, rerolls: S.rerolls });
        saveDDA(store, dda);
      }
      showBanner("<h3>Game Over</h3><p>No more moves are left in 4-Box. Start a new game, undo a move, or reroll the remaining tiles.</p>", [
        ["New game", () => newBoard()],
        ["Undo", () => { S.over = false; resumeClock(); undo(); }],
        ["Reroll", () => { S.over = false; resumeClock(); reroll(); }],
      ]);
      render();
    }
    return;
  }
  if (C.popcount(S.m) === 0) return finish();
  const lp = C.legalPairs(S.L, S.face, S.m).filter(([a, b]) => !sealed(a) && !sealed(b));
  if (!lp.length) {
    S.over = true;
    stopClock();
    sfx.bad();
    if (ddaActive() && !S.stallNoted) {
      S.stallNoted = true;
      recordBoard(dda, { mode: S.mode, cleared: false, stalled: true, progress: boardProgress(), secPerPair: S.elapsed / 1000 / Math.max(1, S.clearedPairs), hints: S.hints, undos: S.undos, rerolls: S.rerolls });
      saveDDA(store, dda);
    }
    if (isEndless()) {
      if (run.streak > run.best) run.best = run.streak;
      const done = run.streak; run.streak = 0; saveRun();
      showBanner("<h3>Game Over</h3><p>No more moves. This run ends at " + done + " pair" + (done === 1 ? "" : "s") + " (best: " + run.best + ").</p>", [
        ["New game", () => newBoard()],
        ["Undo", () => { S.over = false; resumeClock(); undo(); }],
        ["Reroll", () => { S.over = false; resumeClock(); reroll(); }],
      ]);
      render();
      return;
    }
    showBanner("<h3>Game Over</h3><p>No more matching pairs are free. Start a new game, undo a move, or reroll the remaining tiles.</p>", [
      ["New game", () => newBoard()],
      ["Undo", () => { S.over = false; resumeClock(); undo(); }],
      ["Reroll", () => { S.over = false; resumeClock(); reroll(); }],
    ]);
    render();
  }
}

// ---------- win fireworks celebration ----------
let fwRaf = 0, fwTimers = [], fwGen = 0;
function stopFireworks() {
  fwGen++;
  if (fwRaf) { cancelAnimationFrame(fwRaf); fwRaf = 0; }
  for (const t of fwTimers) clearTimeout(t);
  fwTimers = [];
  const cv = $("fwCanvas");
  if (cv) {
    const ctx = cv.getContext("2d");
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
    }
    cv.width = 0;
    cv.height = 0;
    cv.hidden = true;
  }
}
function launchFireworks() {
  stopFireworks(); clearTrayVfx();
  if (reduceMotion.matches) return;
  const cv = $("fwCanvas");
  if (!cv) return;
  const gen = fwGen;
  cv.hidden = false;
  const rect = cv.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.max(320, Math.round(rect.width));
  const H = Math.max(240, Math.round(rect.height));
  cv.width = Math.round(W * dpr);
  cv.height = Math.round(H * dpr);
  const ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const PALETTES = [
    ["#ffe694", "#ffd15c", "#fff6d6"],
    ["#6ef0b4", "#2fd189", "#d8ffec"],
    ["#ff7a66", "#ff4f3d", "#ffe0d9"],
    ["#84d2ff", "#4db2ff", "#dff4ff"],
    ["#ff9ed2", "#ff6bb8", "#ffe3f2"],
  ];
  const rockets = [], sparks = [], flashes = [];
  const spawnBurst = (x, y, pal) => {
    flashes.push({ x, y, r: 12, maxR: 78, alpha: 0.92, color: pal[2] });
    const count = 64 + Math.floor(Math.random() * 20);
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.12;
      const spd = (2.4 + Math.random() * 5.2) * (i % 5 === 0 ? 0.55 : 1);
      sparks.push({
        x, y, trail: [[x, y]],
        vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
        life: 1, decay: 0.009 + Math.random() * 0.009,
        size: 2.6 + Math.random() * 2.4,
        color: pal[i % pal.length],
        core: pal[2],
        twinkle: Math.random() * 6.28,
      });
    }
    if (soundOn) {
      try {
        const a = audioCtx();
        const o = a.createOscillator(), g2 = a.createGain();
        o.type = "triangle";
        const f0 = 520 + Math.random() * 340;
        o.frequency.setValueAtTime(f0, a.currentTime);
        o.frequency.exponentialRampToValueAtTime(f0 * 1.45, a.currentTime + 0.12);
        g2.gain.setValueAtTime(0.055, a.currentTime);
        g2.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.16);
        o.connect(g2); g2.connect(a.destination);
        o.start(); o.stop(a.currentTime + 0.17);
      } catch {}
    }
  };
  const scheduleRocket = (delay, xFrac, yFrac) => {
    fwTimers.push(setTimeout(() => {
      if (gen !== fwGen) return;
      const pal = PALETTES[Math.floor(Math.random() * PALETTES.length)];
      const x = W * xFrac, targetY = H * yFrac;
      rockets.push({ x, y: H + 10, px: x, py: H + 10, vx: (Math.random() - 0.5) * 1.2, vy: -(9.5 + Math.random() * 2.8), targetY, pal });
    }, delay));
  };

  // Immediate opening burst + 9 staggered celebratory rockets
  spawnBurst(W * 0.32, H * 0.32, PALETTES[0]);
  spawnBurst(W * 0.68, H * 0.30, PALETTES[1]);
  const waves = [
    [180, 0.50, 0.24], [420, 0.22, 0.36], [640, 0.78, 0.34],
    [980, 0.38, 0.26], [1260, 0.62, 0.28], [1620, 0.26, 0.32],
    [1940, 0.74, 0.30], [2320, 0.48, 0.22], [2680, 0.56, 0.35],
  ];
  for (const [d, xf, yf] of waves) scheduleRocket(d, xf, yf);

  let idleFrames = 0;
  const tick = () => {
    if (gen !== fwGen) return;
    ctx.clearRect(0, 0, W, H);
    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i];
      r.px = r.x; r.py = r.y;
      r.x += r.vx; r.y += r.vy; r.vy += 0.14;
      ctx.strokeStyle = r.pal[2]; ctx.lineWidth = 2.4; ctx.globalAlpha = 0.9;
      ctx.beginPath(); ctx.moveTo(r.px, r.py); ctx.lineTo(r.x, r.y); ctx.stroke();
      if (r.y <= r.targetY || r.vy >= -1.2) {
        spawnBurst(r.x, r.y, r.pal);
        rockets.splice(i, 1);
      }
    }
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i];
      f.r += 4.2; f.alpha *= 0.84;
      const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r);
      grad.addColorStop(0, f.color); grad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.globalAlpha = f.alpha; ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill();
      if (f.alpha < 0.03) flashes.splice(i, 1);
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.x += s.vx; s.y += s.vy;
      s.vx *= 0.965; s.vy = s.vy * 0.965 + 0.062;
      s.trail.push([s.x, s.y]);
      if (s.trail.length > 7) s.trail.shift();
      s.life -= s.decay;
      if (s.life <= 0) { sparks.splice(i, 1); continue; }
      const tw = 0.76 + 0.24 * Math.sin(s.twinkle += 0.36);
      const a = Math.max(0, Math.min(1, s.life * tw));
      // Outer colored glow trail
      ctx.globalAlpha = a * 0.85;
      ctx.strokeStyle = s.color; ctx.lineWidth = s.size; ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(s.trail[0][0], s.trail[0][1]);
      for (let k = 1; k < s.trail.length; k++) ctx.lineTo(s.trail[k][0], s.trail[k][1]);
      ctx.stroke();
      // Bright spark head
      ctx.globalAlpha = a;
      ctx.fillStyle = s.core;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.size * 0.62, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (rockets.length === 0 && sparks.length === 0 && flashes.length === 0) {
      if (++idleFrames > 180) { stopFireworks(); return; }
    } else idleFrames = 0;
    fwRaf = requestAnimationFrame(tick);
  };
  fwRaf = requestAnimationFrame(tick);
}

function finish() {
  stopClock(); S.over = true;
  sfx.win();
  launchFireworks();
  const p = player(S.mode);
  const r = { cleared: true, progress: 1, time: S.elapsed / 1000, tiles: S.L.n, mistakes: S.mistakes, hints: S.hints, undos: S.undos, rerolls: S.rerolls };
  const x = scoreBoard(r, S.tier, isTray() ? "tray" : "classic");
  const before = p.tier;
  if (ddaActive()) {
    recordBoard(dda, { mode: S.mode, cleared: true, secPerPair: S.elapsed / 1000 / Math.max(1, S.L.n / 2), hints: S.hints, undos: S.undos, rerolls: S.rerolls });
    saveDDA(store, dda);
  }
  const lvNow = ddaActive() && layoutChoice === "auto" ? ddaLevers(dda, S.mode) : { promoteShift: 0, demoteShift: 0 };
  const shift = { promote: lvNow.promoteShift, demote: lvNow.demoteShift };
  if (isTray()) updateTrayPlayer(p, x, shift); else updatePlayer(p, x, true, shift);
  S.stats.lastScore = x;
  savePlayer(S.mode);
  const change = p.tier > before ? " Your next board moves up to tier " + p.tier + ", " + TIER_NAMES[p.tier] + "." : p.tier < before ? " Your next board steps back to tier " + p.tier + ", " + TIER_NAMES[p.tier] + "." : "";
  const clearBonus = 500 + (S.rerolls === 0 ? 200 : 0) + (S.undos === 0 ? 100 : 0);
  awardBonus(clearBonus, "Board Clear");
  const bestStr = highScores[S.mode] ? (" (best " + highScores[S.mode].toLocaleString() + ")") : "";
  if (isEndless()) {
    run.boards++; run.pairs += S.L.n / 2; if (run.streak > run.best) run.best = run.streak;
    saveRun();
    showBanner("<p>Board cleared in " + fmt(S.elapsed) + ". Score " + S.score.toLocaleString() + bestStr + "." + change + " The next board arrives in a moment.</p>", [["Next board now", () => newBoard()]]);
    S.nextTimer = setTimeout(() => { S.nextTimer = 0; newBoard(); }, NEXT_BOARD_MS);
  } else {
    showBanner("<p>Board cleared in " + fmt(S.elapsed) + ". Score " + S.score.toLocaleString() + bestStr + "." + change + "</p>", [["Next board", () => newBoard()]]);
  }
  render();
}

// ---------- controls ----------
function undo() {
  clearTrayVfx();
  clearMismatch();
  const h = S.history.pop();
  if (!h) return;
  const layoutChanged = h.L && h.L !== S.L;
  if (h.L) S.L = h.L;
  if (h.rises !== undefined) S.rises = h.rises;
  S.m = h.m; S.face = h.face; S.tray = h.tray; S.down = h.down; S.clearedPairs = h.clearedPairs; if (h.score !== undefined) { S.score = h.score; S.lastSuit = h.lastSuit; S.suitChain = h.suitChain; } S.witness = h.witness; S.trayWitness = h.trayWitness;
  S.fresh = h.fresh ? h.fresh.slice() : []; S.arrived = [];
  if (isEndless() && h.runPairs !== undefined) { run.pairs = h.runPairs; run.streak = h.runStreak; if (h.runRises !== undefined) run.rises = h.runRises; saveRun(); }
  if (layoutChanged) buildTiles();
  S.selected = -1; endPeek(); S.undos++; S.over = false; resumeClock();
  hideBanner();
  render();
}

function hint() {
  if (timerOn && !S.running) return;
  S.hints++;
  clearMismatch();
  for (const el of tileEls) el.classList.remove("hint");
  let ids = [];
  if (isTray()) {
    const w = S.trayWitness || [];
    const next = w.find(t => C.has(S.m, t) && C.isFree(S.L, S.m, t) && !trayPick(S.face, S.tray, t).overflow);
    if (next !== undefined) ids = [next];
    else {
      const t = C.freeList(S.L, S.m).find(t => S.tray.some(u => S.face[u] === S.face[t]));
      if (t !== undefined) ids = [t];
    }
  } else {
    const lp = C.legalPairs(S.L, S.face, S.m).filter(([a, b]) => !sealed(a) && !sealed(b));
    for (const [a, b] of lp) {
      C.clearBit(S.m, a); C.clearBit(S.m, b);
      const r = countClassic(S.L, S.face, S.m, 6000);
      C.setBit(S.m, a); C.setBit(S.m, b);
      if (r.count >= 1) { ids = [a, b]; break; }
    }
    if (!ids.length && lp.length) ids = lp[0];
  }
  const hinted = ids.filter(p => S.down[p] === 1);
  if (isTray()) { if (hinted.length) { S.peek = hinted[0]; } }
  else { S.shown = hinted.slice(); }
  render();
  for (const p of ids) tileEls[p].classList.add("hint");
  clearTimeout(S.hintTimer);
  S.hintTimer = setTimeout(() => {
    S.hintTimer = 0;
    for (const el of tileEls) el.classList.remove("hint");
    if (isTray() && S.peek !== -1 && !S.peekTimer) { S.peek = -1; render(); }
    if (!isTray() && S.shown.length && !S.lock) { S.shown = []; render(); }
  }, 2200);
}

function reroll() {
  clearMismatch();
  const t0 = performance.now();
  const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
  snapshot();
  let ok = false;
  if (isTray()) {
    const r = G.rerollTray(S.L, S.m, S.tray, S.face, seed);
    if (r.face && r.unique) {
      const d = buildTrayDeal(S.L, S.m, S.tray, S.face, seed);
      S.face = Int16Array.from(r.face, v => (v < 0 ? v : v % FACE_COUNT)); S.trayWitness = d.witness; ok = true;
    }
  } else {
    const big = C.popcount(S.m) > 80;
    const r = rerollClassic(S.L, S.m, S.face, seed);
    if (r.unique || (big && r.solvable)) {
      let f = r.face;
      if (Math.max(...f) >= FACE_COUNT) { const vf = assignVisualFaces(S.L, f, S.m, seed ^ 0x9e3779b9); f = vf.face; }
      else f = Int16Array.from(f, v => (v < 0 ? v : v % FACE_COUNT));
      if (isEndless()) {
        // keep any freshly arrived faces within the drawn set
        f = Int16Array.from(f, v => (v < 0 ? v : v % FACE_COUNT));
      }
      S.face = f;
      if (S.L.n > 80) { S.witness = null; if (S.mode === "wax") S.seals = makeSeals(S.L, null, S.tier); ok = true; }
      else { S.witness = classicWitness(S.L, S.face, S.m); if (S.mode === "wax") S.seals = makeSeals(S.L, S.witness, S.tier); ok = countClassic(S.L, S.face, S.m, 30000).count >= 1; }
      if (isEndless() && ok && !C.legalPairs(S.L, S.face, S.m).length) ok = false;
    }
  }
  S.stats.rerollMs = performance.now() - t0;
  if (ok) { S.stats.rerollOk++; S.rerolls++; S.over = false; resumeClock(); } else { S.stats.rerollFail++; S.history.pop(); }
  S.selected = -1; endPeek();
  hideBanner();
  render();
}

// ---------- opening deal animation ----------
const reduceMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
function dealAnimation() {
  clearTimeout(S.dealTimer); S.dealTimer = 0;
  for (const el of tileEls) { el.classList.remove("deal"); el.style.removeProperty("--dx"); el.style.removeProperty("--dy"); el.style.removeProperty("--delay"); }
  for (const sh of shadowEls) { if (!sh) continue; sh.classList.remove("deal"); sh.style.removeProperty("--dx"); sh.style.removeProperty("--dy"); sh.style.removeProperty("--delay"); }
  if (reduceMotion.matches || !S.L) return;
  const W = table.clientWidth;
  const deckX = W / 2, deckY = -10;
  const order = S.L.positions.map((q, i) => i).sort((a, b) => {
    const A = S.L.positions[a], B = S.L.positions[b];
    return A.layer - B.layer || A.y - B.y || A.x - B.x;
  });
  const total = 820, dur = 300;
  const step = order.length > 1 ? (total - dur) / (order.length - 1) : 0;
  order.forEach((p, k) => {
    const el = tileEls[p];
    const cx = el.offsetLeft + el.offsetWidth / 2, cy = el.offsetTop + el.offsetHeight / 2;
    const dxStr = (deckX - cx).toFixed(1) + "px";
    const dyStr = (deckY - cy).toFixed(1) + "px";
    const delayStr = Math.round(k * step) + "ms";
    el.style.setProperty("--dx", dxStr);
    el.style.setProperty("--dy", dyStr);
    el.style.setProperty("--delay", delayStr);
    el.classList.add("deal");
    const sh = shadowEls[p];
    if (sh) {
      sh.style.setProperty("--dx", dxStr);
      sh.style.setProperty("--dy", dyStr);
      sh.style.setProperty("--delay", delayStr);
      sh.classList.add("deal");
    }
  });
  S.deals++;
  for (let t = 0; t < total; t += 70) setTimeout(() => tone(420 + Math.random() * 160, 0.035, "triangle", 0.018), t);
  S.dealTimer = setTimeout(() => {
    S.dealTimer = 0;
    for (const el of tileEls) { el.classList.remove("deal"); el.style.removeProperty("--dx"); el.style.removeProperty("--dy"); el.style.removeProperty("--delay"); }
  for (const sh of shadowEls) { if (!sh) continue; sh.classList.remove("deal"); sh.style.removeProperty("--dx"); sh.style.removeProperty("--dy"); sh.style.removeProperty("--delay"); }
  }, total + 80);
}

// ---------- banner ----------
function showBanner(html, buttons) {
  const b = $("banner");
  b.innerHTML = html;
  for (const [label, fn] of buttons) { const btn = document.createElement("button"); btn.type = "button"; btn.textContent = label; btn.addEventListener("click", fn); b.appendChild(btn); }
  b.hidden = false;
}
function hideBanner() { $("banner").hidden = true; $("banner").innerHTML = ""; }
let flashTimer = 0;
function flash(msg) {
  const note = $("modeNote");
  const prev = MODES[S.mode].note;
  note.textContent = msg;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { note.textContent = prev; }, 1800);
}

// ---------- lab ----------
function fmt(ms) { const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
function renderLab() {
  const p = player(S.mode);
  const up = isTray() ? "0.66 skill and 0.62 average" : "0.80 skill and 0.80 average";
  const rows = [
    ["Mode", MODES[S.mode].label],
    ["Layout", TIER_NAMES[S.tier] + " · " + S.L.n + " tiles · " + (layoutChoice === "auto" ? "auto" : "picked")],
    ["Skill rating", p.skill.toFixed(3)],
    ["Last board score", S.stats.lastScore === null ? "none yet" : S.stats.lastScore.toFixed(3)],
    ["Boards finished in mode", String(p.boards)],
    ["Promotion rule", up],
    ["Demotion rule", isTray() ? "0.34 or lower" : "0.38 or lower"],
    ["Board seed", String(S.seed)],
    ["Build time", S.stats.buildMs.toFixed(2) + " ms"],
    ["Single-solution check", (S.stats.unique ? "one solution" : "not confirmed") + ", " + S.stats.verifyMs.toFixed(2) + " ms"],
    ["Last reroll", S.stats.rerollMs ? S.stats.rerollMs.toFixed(2) + " ms" : "none"],
    ["Rerolls verified / failed", S.stats.rerollOk + " / " + S.stats.rerollFail],
    ["Face-down tiles", String(S.down ? S.down.reduce((a, b) => a + b, 0) : 0)],
    ["Hints / undos / rerolls this board", S.hints + " / " + S.undos + " / " + S.rerolls],
  ];
  rows.push(["Score / suit chain / best", S.score.toLocaleString() + " / " + (S.lastSuit ? SUIT_INFO[S.lastSuit].label + " ×" + S.suitChain : "none") + " / " + (highScores[S.mode] || 0).toLocaleString()]);
  const lv = S.levers || levers();
  rows.push(["DDA pressure", dda.pressure.toFixed(2) + " (0 = gentle, 1 = tight)" + (dda.relief > 0 ? ", relief for " + dda.relief + " more board" + (dda.relief === 1 ? "" : "s") : "")]);
  rows.push(["DDA telemetry", telemetrySummary(dda)]);
  rows.push(["DDA mode bias", ddaActive()
    ? MODES[S.mode].label + ": peel depth bias " + lv.deepBias.toFixed(2) + (S.mode === "curtain" ? ", face-down share " + Math.round(lv.curtainShare * 100) + "%" : "") + (S.mode === "wax" ? ", seal scale " + lv.sealScale.toFixed(2) : "") + ", Auto tier shift " + (layoutChoice === "auto" ? (lv.promoteShift >= 0 ? "+" : "") + lv.promoteShift.toFixed(3) : "off (Position picked)")
    : "Unlimited keeps its own streak rules; DDA steers the other five modes"]);
  $("labGrid").innerHTML = rows.map(([k, v]) => "<div><dt>" + k + "</dt><dd>" + v + "</dd></div>").join("");
}

setInterval(() => { if (timerOn) renderClockControls(); }, 250);

// ---------- wiring ----------
function setMode(mode) {
  if (mode !== S.mode) { noteAbandon(true); abandonCheck(); S.touched = false; }
  S.mode = mode; store.set("heirloom.mode", mode);
  for (const b of $("modes").children) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  for (const b of $("smModes").children) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  $("modeNote").textContent = MODES[mode].note;
  newBoard();
}
for (const [key, m] of Object.entries(MODES)) {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = m.label; b.dataset.mode = key;
  b.addEventListener("click", () => setMode(key));
  $("modes").appendChild(b);
}
$("undoBtn").addEventListener("click", undo);
$("hintBtn").addEventListener("click", hint);
$("rerollBtn").addEventListener("click", reroll);
$("newBtn").addEventListener("click", () => newBoard());
{
  const sel = $("layoutSel");
  const opts = [["auto", "Auto (skill tier)"], ...Object.entries(TIER_NAMES).map(([k, v]) => [k, v + (k === "7" ? " · 256" : "")])];
  for (const [v, label] of opts) { const o = document.createElement("option"); o.value = v; o.textContent = label; sel.appendChild(o); }
  sel.value = layoutChoice;
  sel.addEventListener("change", () => { layoutChoice = sel.value; store.set("heirloom.layout", layoutChoice); newBoard(); });
}
function renderSound() { for (const id of ["soundBtn", "smSound"]) { $(id).textContent = soundOn ? "Sound on" : "Sound off"; $(id).setAttribute("aria-pressed", String(!soundOn)); } }
$("soundBtn").addEventListener("click", () => { soundOn = !soundOn; store.set("heirloom.sound", soundOn); renderSound(); });
renderSound();

// expose a small testing hook
// ---------- side menu and fullscreen ----------
function syncSideMenu() {
  if (!S.L) return;
  $("smTier").textContent = $("tierOut").textContent;
  $("smLeft").textContent = $("leftOut").textContent;
  $("smScore").textContent = $("scoreOut").textContent;
  $("smChain").textContent = $("chainOut").textContent;
  $("smChain").hidden = $("chainOut").hidden;
  $("smTrayStat").hidden = true;
  if (isTray()) $("smTray").innerHTML = $("tray").innerHTML;
  $("smUndo").disabled = $("undoBtn").disabled;
  $("smLayout").value = layoutChoice;
}
for (const [key, m] of Object.entries(MODES)) {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = m.label; b.dataset.mode = key;
  b.addEventListener("click", () => { setMode(key); closeAutoMenu(); });
  $("smModes").appendChild(b);
  b.setAttribute("aria-pressed", String(S.mode === key));
}
{
  const sel = $("smLayout");
  for (const o of $("layoutSel").options) sel.appendChild(o.cloneNode(true));
  sel.value = layoutChoice;
  sel.addEventListener("change", () => { layoutChoice = sel.value; store.set("heirloom.layout", layoutChoice); $("layoutSel").value = layoutChoice; newBoard(); closeAutoMenu(); });
  $("layoutSel").addEventListener("change", () => { sel.value = layoutChoice; });
}
let menuPin = store.get("heirloom.menu", "pin") === "auto" ? "auto" : "pin";
function applyMenuMode() {
  document.body.classList.toggle("menu-pinned", menuPin === "pin");
  document.body.classList.toggle("menu-auto", menuPin === "auto");
  if (menuPin === "pin") document.body.classList.remove("menu-open");
  $("smPin").value = menuPin;
  updateMenuTab();
  requestAnimationFrame(() => layout());
}
function updateMenuTab() {
  const fs = document.body.classList.contains("fullscreen-mode");
  $("menuTab").hidden = !(fs && menuPin === "auto");
}
function closeAutoMenu() { if (menuPin === "auto") document.body.classList.remove("menu-open"); closePhoneMenu(); }
$("phoneMenuBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const open = !document.body.classList.contains("phone-menu-open");
  document.body.classList.toggle("phone-menu-open", open);
  $("phoneMenuBtn").setAttribute("aria-expanded", String(open));
});
$("smModes").addEventListener("click", (e) => { if (e.target.closest("button")) closePhoneMenu(); });
table.addEventListener("pointerdown", () => closePhoneMenu());
$("smPin").addEventListener("change", () => { menuPin = $("smPin").value === "auto" ? "auto" : "pin"; store.set("heirloom.menu", menuPin); applyMenuMode(); });
$("menuTab").addEventListener("click", () => { document.body.classList.toggle("menu-open"); });
$("smClose").addEventListener("click", () => {
  if (phoneUI) { closePhoneMenu(); return; }
  if (menuPin === "pin") { menuPin = "auto"; store.set("heirloom.menu", menuPin); applyMenuMode(); }
  else document.body.classList.remove("menu-open");
});
for (const [sm, main] of [["smUndo", "undoBtn"], ["smHint", "hintBtn"], ["smReroll", "rerollBtn"], ["smNew", "newBtn"], ["smSound", "soundBtn"]]) {
  $(sm).addEventListener("click", () => { $(main).click(); closeAutoMenu(); });
}
$("startBtn").addEventListener("click", toggleClock);
$("startGateBtn").addEventListener("click", toggleClock);
$("smStart").addEventListener("click", toggleClock);
$("timerBtn").addEventListener("click", () => setTimerOn(!timerOn));
$("smTimer").addEventListener("click", () => setTimerOn(!timerOn));

let fsActive = false;
function enterFullscreen() {
  fsActive = true;
  document.body.classList.add("fullscreen-mode");
  $("sideMenu").hidden = false;
  applyMenuMode();
  try {
    const r = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
    if (r && r.catch) r.catch(() => {});
  } catch {}
  requestAnimationFrame(() => layout());
}
function exitFullscreen() {
  fsActive = false;
  document.body.classList.remove("fullscreen-mode", "menu-open");
  $("sideMenu").hidden = true;
  updateMenuTab();
  try { if (document.fullscreenElement && document.exitFullscreen) { const r = document.exitFullscreen(); if (r && r.catch) r.catch(() => {}); } } catch {}
  requestAnimationFrame(() => layout());
}
$("fsBtn").addEventListener("click", enterFullscreen);
$("smExit").addEventListener("click", exitFullscreen);
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && fsActive) exitFullscreen(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && fsActive && !document.fullscreenElement) exitFullscreen(); });
applyMenuMode();
renderClockControls();

window.heirloom = { S, dda: () => dda, reroll, newBoard, setMode, raiseBoard, topLayerEmpty, hint, undo, C, countClassic, run: () => run, dealAnimation };

setMode(MODES[S.mode] ? S.mode : "classic");
