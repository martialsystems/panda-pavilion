// Board generation for both modes, with exact solution-count caps and real dead-end branches.
import { makeLayout, fullMask, mulberry32, peelOrder, placeBlanks, TIERS, popcount, has } from "./classic.mjs?v=feel42";
import { countClassic, classicWitness, probeTraps } from "./solver.mjs?v=feel42";
import { buildTrayDeal, verifyTraySeq, trayFacesPaired } from "./tray.mjs?v=feel42";

export const MERGE_BUDGET = { nodes: 450, attempts: 120 };

export function maxSolutionsFor(n) {
  if (n <= 64) return 1;
  if (n <= 120) return 2;
  return 3;
}

// Check whether two peel steps are structurally coupled (one blocks/neighbors the other)
// so merging them into a 4-of-a-kind quad is likely to create a genuine 3-tile trap choice.
function isCoupled(L, stepA, stepB) {
  for (const p of stepA) {
    for (const q of stepB) {
      if (L.above[p].includes(q) || L.above[q].includes(p)) return true;
      if (L.left[p].includes(q) || L.right[p].includes(q)) return true;
    }
  }
  return false;
}

// Classic: peeled pairing then targeted quad merges that create real dead-end branches
// while keeping the exact number of winning solutions within 1..maxSolutionsFor(L.n).
export function buildClassic(tier, seed, opts = {}) {
  const L = makeLayout(tier, !!opts.portrait);
  const maxSol = opts.maxSolutions ?? maxSolutionsFor(L.n);
  const t0 = performance.now();
  const candidates = L.n <= 64 ? 5 : L.n <= 144 ? 2 : 1;
  let best = null;

  for (let cand = 0; cand < candidates; cand++) {
    const rng = mulberry32((seed + Math.imul(cand, 0x9e3779b1)) >>> 0);
    let steps = null;
    for (let k = 0; k < 20 && !steps; k++) steps = peelOrder(L, fullMask(L), rng, opts.deepBias ?? 0.55);
    const blanks = placeBlanks(L, TIERS[tier].blankPairs, rng) ?? new Uint8Array(L.n);
    const kk = steps.length;
    const group = steps.map((_, i) => i);
    const build = () => {
      const f = new Int16Array(L.n).fill(-1);
      steps.forEach(([a, b], i) => { f[a] = group[i]; f[b] = group[i]; });
      return f;
    };
    const size = g => { let s = 0; for (let q = 0; q < kk; q++) if (group[q] === g) s++; return s; };

    // Build candidate merge list: strongly prefer structurally coupled pairs first (they make real traps!),
    // followed by nearby peel-order pairs, then random pairs.
    const pairs = [];
    for (let i = 0; i < kk; i++) {
      for (let j = i + 1; j < kk; j++) {
        const coupled = isCoupled(L, steps[i], steps[j]);
        const nearOrder = (j - i) <= Math.max(4, Math.floor(kk * 0.25));
        if (coupled) pairs.push([i, j, 0]);
        else if (nearOrder && rng() < 0.45) pairs.push([i, j, 1]);
      }
    }
    // Shuffle within each priority tier
    for (let i = pairs.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
    }
    pairs.sort((a, b) => a[2] - b[2]);

    const attempts = opts.attempts ?? (L.n <= 64 ? 90 : L.n <= 120 ? 45 : 35);
    const nodeLimit = opts.nodes ?? (L.n <= 64 ? 320 : L.n <= 120 ? 180 : 120);
    const maxQuads = Math.min(36, Math.floor(kk * 0.46)); // up to ~92% tiles in quads, <= 38 distinct faces on <=144
    let accepted = 0, budgetHits = 0, calls = 0;

    for (let t = 0; t < pairs.length && calls < attempts && accepted < maxQuads; t++) {
      const [i, j] = pairs[t];
      const gi = group[i], gj = group[j];
      if (gi === gj || size(gi) + size(gj) > 2) continue;
      const saved = group.slice();
      for (let q = 0; q < kk; q++) if (group[q] === gj) group[q] = gi;
      calls++;
      const r = countClassic(L, build(), fullMask(L), nodeLimit, maxSol + 1);
      if (r.count === -1) budgetHits++;
      if (r.count >= 1 && r.count <= maxSol) accepted++;
      else for (let q = 0; q < kk; q++) group[q] = saved[q];
    }

    const face = build();
    const check = countClassic(L, face, fullMask(L), L.n <= 64 ? 12000 : L.n <= 120 ? 4000 : 1500, maxSol + 1);
    const solCount = check.count;
    const valid = solCount >= 1 && solCount <= maxSol;
    const trap = probeTraps(L, face, fullMask(L), L.n > 144 ? 12 : 20, rng);
    const sizes = new Map(); for (const g of group) sizes.set(g, (sizes.get(g) || 0) + 1);
    const quads = [...sizes.values()].filter(v => v === 2).length;
    const result = {
      mode: "classic", tier, seed, L, face, blanks,
      witness: null, unique: solCount === 1, solCount, maxSol, valid,
      trapRate: trap.lossRate, trapLosses: trap.losses, trapTrials: trap.trials,
      quads, accepted, budgetHits, calls, ms: performance.now() - t0
    };
    // Prefer valid boards with strong dead-end trap rate (ideal: 0.35..0.85 random loss rate)
    const score = (valid ? 100 : 0) + Math.min(trap.lossRate, 0.85) * 40 + (solCount === 1 ? 3 : 0);
    if (!best || score > best._score) { result._score = score; best = result; }
    if (valid && trap.lossRate >= 0.35) break;
  }

  best.witness = best.valid && L.n <= 108 ? classicWitness(L, best.face, fullMask(L), 3000) : null;
  best.ms = performance.now() - t0;
  delete best._score;
  return best;
}

export function buildTray(tier, seed, opts = {}) {
  const L = makeLayout(tier, !!opts.portrait);
  const rng = mulberry32(seed ^ 0x5bd1e995);
  const t0 = performance.now();
  const steps = peelOrder(L, fullMask(L), rng, opts.deepBias ?? 0.5);
  const blanks = placeBlanks(L, TIERS[tier].blankPairs, rng) ?? new Uint8Array(L.n);
  const r = buildTrayDeal(L, fullMask(L), [], new Int16Array(L.n), seed);
  const ok = !!r.face && verifyTraySeq(L, r.face, fullMask(L), [], r.witness) && trayFacesPaired(L, r.face, fullMask(L), []);
  return { mode: "tray", tier, seed, L, face: r.face, blanks, witness: r.witness, unique: ok, ms: performance.now() - t0 };
}

// Classic reroll on remaining positions: keep the multiset of remaining faces, redeal so the
// remaining board stays within 1..maxSolutionsFor(remaining).
export function rerollClassic(L, present, face, seed) {
  const t0 = performance.now();
  const rng = mulberry32(seed);
  const ids = []; for (let i = 0; i < L.n; i++) if (has(present, i)) ids.push(i);
  const maxSol = maxSolutionsFor(ids.length);
  const counts = new Map();
  for (const p of ids) counts.set(face[p], (counts.get(face[p]) || 0) + 1);
  const units = [];
  for (const [f, c] of counts) for (let k = 0; k < Math.floor(c / 2); k++) units.push(f);
  let steps = null;
  for (let k = 0; k < 30 && !steps; k++) steps = peelOrder(L, present, rng);
  if (!steps || steps.length !== units.length) {
    const m = present.slice();
    const next = face.slice();
    const pool = units.slice();
    while (popcount(m) > 0) {
      const free = []; for (let i = 0; i < L.n; i++) if (has(m, i)) free.push(i);
      const fr = free.filter(i => isFreeLocal(L, m, i));
      const a = fr[Math.floor(rng() * fr.length)];
      clearBitLocal(m, a);
      const fr2 = free.filter(i => i !== a && has(m, i) && isFreeLocal(L, m, i));
      const b = fr2[Math.floor(rng() * fr2.length)];
      clearBitLocal(m, b);
      const f = pool.pop();
      next[a] = f; next[b] = f;
    }
    const cnt = countClassic(L, next, present, 20000, maxSol + 1).count;
    return { face: next, fallback: true, unique: cnt >= 1 && cnt <= maxSol, solCount: cnt, ms: performance.now() - t0 };
  }
  const pool = units.slice();
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const next = face.slice();
  steps.forEach(([a, b], k) => { next[a] = pool[k]; next[b] = pool[k]; });
  let cnt = countClassic(L, next, present, 20000, maxSol + 1).count;
  let fallback = false;
  if (!(cnt >= 1 && cnt <= maxSol)) {
    let found = false;
    for (let t = 0; t < 40 && !found; t++) {
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      steps.forEach(([a, b], k) => { next[a] = pool[k]; next[b] = pool[k]; });
      const c2 = countClassic(L, next, present, 3000, maxSol + 1).count;
      if (c2 >= 1 && c2 <= maxSol) found = true;
    }
    if (!found) fallback = true;
    cnt = countClassic(L, next, present, 20000, maxSol + 1).count;
  }
  return { face: next, fallback, unique: cnt >= 1 && cnt <= maxSol, solCount: cnt, ms: performance.now() - t0 };
}
function isFreeLocal(L, m, p) {
  for (const q of L.above[p]) if (has(m, q)) return false;
  let lb = false; for (const q of L.left[p]) if (has(m, q)) { lb = true; break; }
  if (!lb) return true;
  for (const q of L.right[p]) if (has(m, q)) return false;
  return true;
}
function clearBitLocal(m, i) { m[i >> 5] &= ~(1 << (i & 31)); }

export function rerollTray(L, present, tray, face, seed) {
  const r = buildTrayDeal(L, present, tray, face, seed);
  const ok = !!r.face && verifyTraySeq(L, r.face, present, tray, r.witness) && trayFacesPaired(L, r.face, present, tray);
  return { face: r.face, unique: ok, ms: r.ms };
}
