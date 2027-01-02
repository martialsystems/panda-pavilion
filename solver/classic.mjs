// Classic pair-matching engine: layouts, reverse peeling, fast uniqueness counter,
// single-solution board builder (distinct-pair construction + verified merges), rerolls.
//
// "Single solution" = exactly one pairing of positions clears the board. Orders that differ
// only by swapping independent pairs are the same solution. Blanks only hide faces; they never
// change which pairs are legal, so the count is the same with or without blanks.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const randInt = (rng, n) => Math.floor(rng() * n);
export function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) { const j = randInt(rng, i + 1); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}

// ---------- Layouts (coordinates in half-tile units; each tile spans 2x2) ----------
function grid(layer, cols, rows, ox, oy, out) {
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push({ layer, x: ox + 2 * c, y: oy + 2 * r });
}
// Sculpted formations with half-tile offsets between layers.
function rect(layer, c0, c1, r0, r1, out, ox = 0, oy = 0) { for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push({ layer, x: ox + 2 * c, y: oy + 2 * r }); }
function row(layer, r, c0, c1, out) { for (let c = c0; c <= c1; c++) out.push({ layer, x: 2 * c, y: 2 * r }); }
function put(layer, c, r, out) { out.push({ layer, x: 2 * c, y: 2 * r }); }
const LAYOUTS = {
  // Tier 1 Courtyard: 6x5 base, 3x2 raised pad straddling the seams.
  1: () => { const o = []; rect(0, 0, 5, 0, 4, o); rect(1, 1, 3, 1, 2, o, 1, 1); return o; },
  // Tier 2 Bamboo Bridge: 8x6 base, 4x2 bridge deck offset by half a tile.
  2: () => { const o = []; rect(0, 0, 7, 0, 5, o); rect(1, 2, 5, 1, 2, o, 1, 1); return o; },
  // Tier 3 Twin Pavilions: two mirror-symmetric stepped wings joined by a low bridge.
  3: () => { const o = [];
    rect(0, 0, 3, 0, 5, o); rect(0, 7, 10, 0, 5, o); rect(0, 4, 6, 2, 3, o);
    put(0, -1, 2.5, o); put(0, 11, 2.5, o);
    rect(1, 0, 2, 1, 3, o, 1, 1); rect(1, 7, 9, 1, 3, o, 1, 1);
    rect(1, 4, 5, 2, 2, o, 1, 1);
    put(2, 1.5, 2, o); put(2, 1.5, 3, o); put(2, 8.5, 2, o); put(2, 8.5, 3, o);
    return o; },
  // Tier 4 Jade Pagoda: wide base, stepped tiers, small cap.
  4: () => { const o = [];
    rect(0, 1, 10, 0, 0, o); rect(0, 0, 11, 1, 4, o); rect(0, 1, 10, 5, 5, o); put(0, -1, 2.5, o); put(0, 12, 2.5, o); put(0, 5.5, 6, o);
    rect(1, 2, 9, 1, 3, o, 1, 1); rect(2, 4, 7, 2, 3, o); put(3, 5.5, 2.5, o);
    return o; },
  // Tier 5 Dragon Gate: gate towers at both ends, lintel across the top rows, raised tower caps.
  5: () => { const o = [];
    rect(0, 0, 1, 0, 7, o); rect(0, 10, 11, 0, 7, o); rect(0, 2, 9, 0, 6, o);
    rect(1, 0, 1, 2, 5, o, 1, 1); rect(1, 10, 11, 2, 5, o, 1, 1); rect(1, 4, 7, 2, 4, o, 1, 1);
    rect(2, 0, 1, 3, 4, o); rect(2, 10, 11, 3, 4, o);
    put(3, 0.5, 3.5, o); put(3, 10.5, 3.5, o);
    return o; },
  // Tier 6 Classic Shanghai Turtle: 87 + 36 + 16 + 4 + 1 = 144.
  6: () => { const o = [];
    const rows = [[1, 12], [3, 10], [2, 11], [1, 12], [1, 12], [2, 11], [3, 10], [1, 12]];
    rows.forEach(([a, b], r) => row(0, r, a, b, o));
    put(0, 0, 3.5, o);
    put(0, 13, 3.5, o);
    put(0, 14, 3.5, o);
    rect(1, 4, 9, 1, 6, o);
    rect(2, 5, 8, 2, 5, o);
    rect(3, 6, 7, 3, 4, o);
    put(4, 6.5, 3.5, o);
    return o; },
};

// Portrait formations: same tile counts as the wide tiers, near-square footprint for phones held upright.
const PORTRAIT = {
  // Courtyard 36: 5x6 base, 2x3 raised pad straddling the seams.
  1: () => { const o = []; rect(0, 0, 4, 0, 5, o); rect(1, 1, 2, 1, 3, o, 1, 1); return o; },
  // Bamboo Bridge 56: 6x7 base, 4x3 deck offset by half a tile, 2-tile ridge.
  2: () => { const o = []; rect(0, 0, 5, 0, 6, o); rect(1, 1, 4, 2, 4, o, -1, -1); rect(2, 1.5, 2.5, 3, 3, o); return o; },
  // Twin Pavilions 80: two stepped towers side by side joined by a low bridge.
  3: () => { const o = [];
    rect(0, 0, 2, 0, 7, o); rect(0, 4, 6, 0, 7, o); rect(0, 3, 3, 2, 5, o);
    rect(1, 0, 1, 0, 5, o, 1, 1); rect(1, 4, 5, 0, 5, o, 1, 1);
    put(2, 1, 3, o); put(2, 1, 4, o); put(2, 5, 3, o); put(2, 5, 4, o);
    return o; },
  // Jade Pagoda 104: 8x9 base with trimmed corners, stepped tiers, a ridge of four on top.
  4: () => { const o = [];
    rect(0, 1, 6, 0, 0, o); rect(0, 0, 7, 1, 7, o); rect(0, 1, 6, 8, 8, o);
    rect(1, 1, 6, 1, 4, o, 0, 1); rect(2, 2, 5, 2, 3, o, 0, 1); rect(3, 2, 5, 3, 3, o);
    return o; },
  // Dragon Gate 126: solid 8x9 gate, an offset wall across it, two raised gate towers.
  5: () => { const o = [];
    rect(0, 0, 7, 0, 8, o);
    rect(1, 0, 6, 1, 6, o, 1, 1);
    rect(2, 1, 2, 3, 5, o); rect(2, 5, 6, 3, 5, o);
    return o; },
  // Shanghai Turtle 144: squared shell with three-tile flippers, pyramid of four tiers.
  6: () => { const o = [];
    rect(0, 0, 8, 0, 8, o);
    for (const r of [3, 4, 5]) { put(0, -1, r, o); put(0, 9, r, o); }
    rect(1, 0, 5, 0, 5, o, 3, 3); rect(2, 0, 3, 0, 3, o, 5, 5); rect(3, 0, 1, 0, 1, o, 7, 7); put(4, 4, 4, o);
    return o; },
};

function ringCross() {
  const R = rect;
  const o = [];
  // outer ring, two tiles thick: rows 0..9, cols 0..15 minus the 12x6 courtyard
  for (let r = 0; r <= 9; r++) for (let c = 0; c <= 15; c++) {
    const inner = c >= 2 && c <= 13 && r >= 2 && r <= 7;
    if (!inner) o.push({ layer: 0, x: 2 * c, y: 2 * r });
  }
  // second ring layer, offset half a tile, sitting over the ring
  for (let r = 0; r <= 8; r++) for (let c = 0; c <= 14; c++) {
    const inner = c >= 2 && c <= 12 && r >= 2 && r <= 6;
    if (!inner) o.push({ layer: 1, x: 1 + 2 * c, y: 1 + 2 * r });
  }
  // cross tower: horizontal arm rows and vertical arm columns inside the courtyard
  // layer 0 cross in courtyard
  R(0, 2, 13, 4, 5, o); // horizontal bar 12x2
  R(0, 7, 8, 2, 3, o); R(0, 7, 8, 6, 7, o); // vertical bar ends 2x2 + 2x2
  // upper cross, offset
  R(1, 3, 12, 4, 5, o, 1, 1);
  R(1, 7, 8, 3, 3, o, 1, 1); R(1, 7, 8, 6, 6, o, 1, 1);
  // layer 2 cross aligned with layer 0
  R(2, 4, 11, 4, 5, o);
  R(2, 7, 8, 3, 3, o); R(2, 7, 8, 6, 6, o);
  // layer 3 center
  R(3, 6, 9, 4, 5, o, 1, 1);
  // layer 4 cap
  R(4, 7, 8, 4, 5, o);
  return o;
}

export const TIERS = {
  1: { name: "Courtyard", tiles: 36, layers: 2, blankPairs: 0, build: LAYOUTS[1] },
  2: { name: "Bamboo Bridge", tiles: 56, layers: 2, blankPairs: 0, build: LAYOUTS[2] },
  3: { name: "Twin Pavilions", tiles: 80, layers: 3, blankPairs: 0, build: LAYOUTS[3] },
  4: { name: "Jade Pagoda", tiles: 104, layers: 4, blankPairs: 2, build: LAYOUTS[4] },
  5: { name: "Dragon Gate", tiles: 126, layers: 4, blankPairs: 4, build: LAYOUTS[5] },
  6: { name: "Shanghai Turtle", tiles: 144, layers: 5, blankPairs: 6, build: LAYOUTS[6] },
  7: { name: "Ring & Cross", tiles: 256, layers: 5, blankPairs: 0, build: ringCross },
};
const overlap = (a, b) => Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2;
export function buildLayoutGraph(rawPositions, tier = 0) {
  const positions = rawPositions.map((p, id) => ({ ...p, id }));
  const n = positions.length;
  const above = Array.from({ length: n }, () => []), left = Array.from({ length: n }, () => []);
  const right = Array.from({ length: n }, () => []), below = Array.from({ length: n }, () => []);
  for (const p of positions) for (const q of positions) {
    if (p.id === q.id) continue;
    if (q.layer === p.layer + 1 && overlap(p, q)) { above[p.id].push(q.id); below[q.id].push(p.id); }
    if (q.layer === p.layer && Math.abs(q.y - p.y) < 2) {
      if (q.x === p.x - 2) left[p.id].push(q.id);
      if (q.x === p.x + 2) right[p.id].push(q.id);
    }
  }
  // bitmask of tiles that must be gone before p is free is state-dependent; store neighbours only
  return { tier, n, positions, above, left, right, below, words: Math.ceil(n / 32) };
}
const layoutCache = new Map();
// portrait: near-square formation for phones held upright (same tile count and blanks as the tier).
export function makeLayout(tier, portrait = false) {
  const tall = portrait && !!PORTRAIT[tier];
  const key = tier + (tall ? "p" : "");
  if (layoutCache.has(key)) return layoutCache.get(key);
  const spec = TIERS[tier];
  const raw = tall ? PORTRAIT[tier]() : spec.build();
  if (raw.length !== spec.tiles) throw new Error("tier " + key + " has " + raw.length + " tiles");
  const L = buildLayoutGraph(raw, tier);
  L.portrait = tall;
  layoutCache.set(key, L);
  return L;
}

// ---------- bitsets ----------
export const fullMask = (L) => { const m = new Uint32Array(L.words); for (let i = 0; i < L.n; i++) m[i >> 5] |= 1 << (i & 31); return m; };
export const has = (m, i) => (m[i >> 5] & (1 << (i & 31))) !== 0;
export const setBit = (m, i) => { m[i >> 5] |= 1 << (i & 31); };
export const clearBit = (m, i) => { m[i >> 5] &= ~(1 << (i & 31)); };
export function popcount(m) { let c = 0; for (let w = 0; w < m.length; w++) { let v = m[w]; v = v - ((v >> 1) & 0x55555555); v = (v & 0x33333333) + ((v >> 2) & 0x33333333); c += (((v + (v >> 4)) & 0x0f0f0f0f) * 0x01010101) >> 24; } return c; }
export const keyOf = (m) => { let s = ""; for (let w = 0; w < m.length; w++) s += (m[w] >>> 0).toString(36) + "."; return s; };
export const idsOf = (m, L) => { const o = []; for (let i = 0; i < L.n; i++) if (has(m, i)) o.push(i); return o; };
export const maskOf = (ids, L) => { const m = new Uint32Array(L.words); for (const i of ids) setBit(m, i); return m; };
export const sameMask = (a, b) => { for (let w = 0; w < a.length; w++) if (a[w] !== b[w]) return false; return true; };

export function isFree(L, m, p) {
  const ab = L.above[p]; for (let k = 0; k < ab.length; k++) if (has(m, ab[k])) return false;
  let lb = false, rb = false;
  const lf = L.left[p]; for (let k = 0; k < lf.length; k++) if (has(m, lf[k])) { lb = true; break; }
  if (!lb) return true;
  const rt = L.right[p]; for (let k = 0; k < rt.length; k++) if (has(m, rt[k])) { rb = true; break; }
  return !rb;
}
export function freeList(L, m) { const o = []; for (let i = 0; i < L.n; i++) if (has(m, i) && isFree(L, m, i)) o.push(i); return o; }
export const covered = (L, m, p) => L.above[p].some(q => has(m, q));

// ---------- Reverse peeling ----------
export function peelOrder(L, m0, rng, deepBias = 0.5) {
  const m = m0.slice();
  const steps = [];
  while (popcount(m) > 0) {
    const free = freeList(L, m);
    if (free.length < 2) return null;
    const pick = () => {
      const weights = free.map(p => 1 + deepBias * (L.positions[p].layer * 2 + (L.below[p].some(q => has(m, q)) ? 1 : 0)));
      let total = 0; for (const w of weights) total += w;
      let r = rng() * total;
      for (let i = 0; i < free.length; i++) { r -= weights[i]; if (r <= 0) return i; }
      return free.length - 1;
    };
    const ia = pick(); const a = free[ia]; free.splice(ia, 1);
    // Prefer pairing with a free tile at least 3 full tiles away so identical pairs don't clump together.
    const pa = L.positions[a];
    const farWeights = free.map(p => {
      const pb = L.positions[p];
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      const d2 = dx * dx + dy * dy;
      const base = 1 + deepBias * (pb.layer * 2 + (L.below[p].some(q => has(m, q)) ? 1 : 0));
      const distMult = d2 >= 36 ? 12 : d2 >= 16 ? 3 : 0.12;
      return base * distMult;
    });
    let ft = 0; for (const w of farWeights) ft += w;
    let fr = rng() * ft, ib = free.length - 1;
    for (let i = 0; i < free.length; i++) { fr -= farWeights[i]; if (fr <= 0) { ib = i; break; } }
    const b = free[ib];
    steps.push([a, b]);
    clearBit(m, a); clearBit(m, b);
  }
  return steps;
}

// ---------- Blanks ----------
// A blank is covered at the start; once uncovered its face stays visible. Blanks never sit on blanks.
export function placeBlanks(L, pairs, rng) {
  const blanks = new Uint8Array(L.n);
  if (pairs === 0) return blanks;
  const start = fullMask(L);
  const cand = [];
  for (let p = 0; p < L.n; p++) if (covered(L, start, p)) cand.push(p);
  shuffle(cand, rng);
  cand.sort((a, b) => L.positions[a].layer - L.positions[b].layer);
  const chosen = [];
  for (const p of cand) {
    if (chosen.length >= pairs * 2) break;
    if (L.below[p].some(q => blanks[q]) || L.above[p].some(q => blanks[q])) continue;
    const near = chosen.some(q => L.positions[q].layer === L.positions[p].layer && Math.abs(L.positions[q].x - L.positions[p].x) <= 2 && Math.abs(L.positions[q].y - L.positions[p].y) <= 2);
    if (near) continue;
    blanks[p] = 1; chosen.push(p);
  }
  return chosen.length < pairs * 2 ? null : blanks;
}
export function checkBlankRules(L, blanks) {
  const start = fullMask(L); const issues = []; let count = 0;
  for (let p = 0; p < L.n; p++) if (blanks[p]) {
    count++;
    if (!covered(L, start, p)) issues.push("blank " + p + " uncovered at start");
    for (const q of L.below[p]) if (blanks[q]) issues.push("blank " + p + " sits on blank " + q);
  }
  if (count % 2) issues.push("odd blank count");
  return issues;
}

// ---------- Fast uniqueness counter for classic mode ----------
// Canonical search: branch only on pairs that contain the lowest-numbered free tile that has a
// free partner of its face. Every solution removes that tile in some pair, and the tile is free
// exactly while it is still on the board and free, so each pairing is generated once.
// Forced reduction: if the pivot's face has exactly two copies left on the board, the pivot must
// pair with that copy, so there is one branch. States are memoised on the remaining-tile mask
// with count capped at 2. Returns count -1 when the node budget runs out.
export function countClassic(L, face, m0, nodeBudget = 20000) {
  const memo = new Map();
  let nodes = 0, budgetHit = false;
  const n = L.n;
  function dfs(m) {
    const key = keyOf(m);
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    if (++nodes > nodeBudget) { budgetHit = true; return 0; }
    const free = freeList(L, m);
    if (free.length === 0) { const r = popcount(m) === 0 ? 1 : 0; memo.set(key, r); return r; }
    // remaining copies per face
    const copies = new Int16Array(256);
    for (let i = 0; i < n; i++) if (has(m, i)) copies[face[i]]++;
    let pivot = -1, partners = null;
    for (const p of free) {
      const ps = [];
      for (const q of free) if (q !== p && face[q] === face[p]) ps.push(q);
      if (ps.length) { pivot = p; partners = ps; break; }
    }
    if (pivot === -1) { const r = popcount(m) === 0 ? 1 : 0; memo.set(key, r); return r; }
    let count = 0; let witnessFirst = null;
    if (copies[face[pivot]] === 2) {
      // forced: the only remaining copy of this face must be the partner, and it must be free now
      // (partners lists free ones). If the partner is not free, no solution goes through here? It may
      // become free later, but then the pivot might get covered? No: removal only frees. If the partner
      // is not free now, the pivot can wait. But the partner is the only copy, so if it is not free now
      // it becomes free only after removals; the pivot stays free unless covered, and nothing covers.
      // So we may still pair them later. BUT: if the partner is not free, the pivot has no free partner,
      // so it would not have been chosen as pivot unless... we skip pivots without free partners. So if
      // chosen, partner is free. Only one partner exists on the board.
      const q = partners[0];
      clearBit(m, pivot); clearBit(m, q);
      count = dfs(m);
      setBit(m, pivot); setBit(m, q);
      witnessFirst = [pivot, q];
    } else {
      for (const q of partners) {
        clearBit(m, pivot); clearBit(m, q);
        const c = dfs(m);
        setBit(m, pivot); setBit(m, q);
        if (c > 0 && witnessFirst === null) witnessFirst = [pivot, q];
        count = Math.min(2, count + c);
        if (count >= 2 || budgetHit) break;
      }
    }
    if (budgetHit) return 0;
    memo.set(key, count);
    if (witnessFirst) witnessMap.set(key, witnessFirst);
    return count;
  }
  const witnessMap = new Map();
  const start = m0.slice();
  const count = dfs(start);
  if (budgetHit) return { count: -1, witness: null, nodes };
  let witness = null;
  if (count >= 1) {
    witness = [];
    const m = start.slice();
    while (popcount(m) > 0) {
      const k = keyOf(m);
      const pr = witnessMap.get(k);
      if (!pr) break;
      witness.push(pr);
      clearBit(m, pr[0]); clearBit(m, pr[1]);
    }
  }
  return { count, witness, nodes };
}

export function verifyWitness(L, face, m0, witness) {
  if (!witness) return false;
  const m = m0.slice();
  for (const [a, b] of witness) {
    if (!has(m, a) || !has(m, b) || face[a] !== face[b]) return false;
    if (!isFree(L, m, a) || !isFree(L, m, b)) return false;
    clearBit(m, a); clearBit(m, b);
  }
  return popcount(m) === 0;
}

export function legalPairs(L, face, m) {
  const free = freeList(L, m); const out = [];
  for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) if (face[free[i]] === face[free[j]]) out.push([free[i], free[j]]);
  return out;
}
