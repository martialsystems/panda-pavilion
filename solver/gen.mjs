// Board generation for both modes, with verification.
import { makeLayout, fullMask, mulberry32, peelOrder, placeBlanks, TIERS, popcount, has } from "./classic.mjs?v=77443d75";
import { countClassic, classicWitness } from "./solver.mjs?v=77443d75";
import { buildTrayDeal, verifyTraySeq, trayFacesPaired } from "./tray.mjs?v=77443d75";

export const MERGE_BUDGET = { nodes: 300, attempts: 40 };

// Classic: peeled pairing with one face per pair (unique by construction), then verified merges that
// give two pairs the same face while the exact counter still proves one pairing.
export function buildClassic(tier, seed, opts = {}) {
  const L = makeLayout(tier);
  const rng = mulberry32(seed);
  const t0 = performance.now();
  let steps = null;
  for (let k = 0; k < 20 && !steps; k++) steps = peelOrder(L, fullMask(L), rng, opts.deepBias ?? 0.5);
  const blanks = placeBlanks(L, TIERS[tier].blankPairs, rng) ?? new Uint8Array(L.n);
  const kk = steps.length;
  const group = steps.map((_, i) => i);
  const build = () => { const f = new Int16Array(L.n).fill(-1); steps.forEach(([a, b], i) => { f[a] = group[i]; f[b] = group[i]; }); return f; };
  const size = g => group.reduce((s, x) => s + (x === g ? 1 : 0), 0);
  let accepted = 0, budgetHits = 0, calls = 0;
  const attempts = opts.attempts ?? (L.n > 144 ? 0 : MERGE_BUDGET.attempts);
  for (let t = 0; t < attempts; t++) {
    const i = Math.floor(rng() * kk), j = Math.floor(rng() * kk);
    const gi = group[i], gj = group[j];
    if (gi === gj || size(gi) + size(gj) > 2) continue;
    const saved = group.slice();
    for (let q = 0; q < kk; q++) if (group[q] === gj) group[q] = gi;
    calls++;
    const r = countClassic(L, build(), fullMask(L), opts.nodes ?? MERGE_BUDGET.nodes);
    if (r.count === -1) budgetHits++;
    if (r.count === 1) accepted++; else for (let q = 0; q < kk; q++) group[q] = saved[q];
  }
  const face = build();
  const check = countClassic(L, face, fullMask(L), 20000);
  const witness = check.count === 1 ? classicWitness(L, face, fullMask(L)) : null;
  const sizes = new Map(); for (const g of group) sizes.set(g, (sizes.get(g) || 0) + 1);
  const quads = [...sizes.values()].filter(v => v === 2).length;
  return { mode: "classic", tier, seed, L, face, blanks, witness, unique: check.count === 1, quads, accepted, budgetHits, calls, ms: performance.now() - t0 };
}

export function buildTray(tier, seed, opts = {}) {
  const L = makeLayout(tier);
  const rng = mulberry32(seed ^ 0x5bd1e995);
  const t0 = performance.now();
  const steps = peelOrder(L, fullMask(L), rng, opts.deepBias ?? 0.5);
  const blanks = placeBlanks(L, TIERS[tier].blankPairs, rng) ?? new Uint8Array(L.n);
  const r = buildTrayDeal(L, fullMask(L), [], new Int16Array(L.n), seed);
  const ok = !!r.face && verifyTraySeq(L, r.face, fullMask(L), [], r.witness) && trayFacesPaired(L, r.face, fullMask(L), []);
  return { mode: "tray", tier, seed, L, face: r.face, blanks, witness: r.witness, unique: ok, ms: performance.now() - t0 };
}

// Classic reroll on remaining positions: keep the multiset of remaining faces, redeal so the
// remaining board has exactly one pairing. Distinct-pair construction first, then verified merges.
export function rerollClassic(L, present, face, seed) {
  const t0 = performance.now();
  const rng = mulberry32(seed);
  const ids = []; for (let i = 0; i < L.n; i++) if (has(present, i)) ids.push(i);
  const counts = new Map();
  for (const p of ids) counts.set(face[p], (counts.get(face[p]) || 0) + 1);
  // pair units: each face contributes count/2 pairs
  const units = [];
  for (const [f, c] of counts) for (let k = 0; k < Math.floor(c / 2); k++) units.push(f);
  let steps = null;
  for (let k = 0; k < 30 && !steps; k++) steps = peelOrder(L, present, rng);
  if (!steps || steps.length !== units.length) {
    // fallback: forward construction along free positions, pairing consecutive picks
    const m = present.slice();
    const next = face.slice();
    const pool = units.slice();
    const { freeList } = L;
    while (popcount(m) > 0) {
      const free = []; for (let i = 0; i < L.n; i++) if (has(m, i)) free.push(i);
      // pick any free tile and any other free tile after removing it
      const fr = free.filter(i => isFreeLocal(L, m, i));
      const a = fr[Math.floor(rng() * fr.length)];
      clearBitLocal(m, a);
      const fr2 = free.filter(i => i !== a && has(m, i) && isFreeLocal(L, m, i));
      const b = fr2[Math.floor(rng() * fr2.length)];
      clearBitLocal(m, b);
      const f = pool.pop();
      next[a] = f; next[b] = f;
    }
    return { face: next, fallback: true, unique: countClassic(L, next, present, 20000).count === 1, ms: performance.now() - t0 };
  }
  const kk = steps.length;
  // start with distinct unit faces mapped onto peeled pairs, but keep the face multiset: units are faces
  const pool = units.slice();
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const next = face.slice();
  steps.forEach(([a, b], k) => { next[a] = pool[k]; next[b] = pool[k]; });
  let unique = countClassic(L, next, present, 20000).count;
  let fallback = false;
  if (unique !== 1) {
    // merges or collisions made it non-unique? peeled assignment with duplicated faces can be non-unique.
    // try other shuffles
    let found = false;
    for (let t = 0; t < 40 && !found; t++) {
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      steps.forEach(([a, b], k) => { next[a] = pool[k]; next[b] = pool[k]; });
      if (countClassic(L, next, present, 3000).count === 1) found = true;
    }
    if (!found) {
      // deterministic: give pairs faces so that each step uses a face, and if duplicates exist, verify;
      // last resort: keep current deal if unique else report
      fallback = true;
    }
    unique = countClassic(L, next, present, 20000).count;
  }
  return { face: next, fallback, unique: unique === 1, ms: performance.now() - t0 };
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
