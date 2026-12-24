// Classic reroll: redeal the remaining faces on the remaining positions so the board has exactly
// one pairing again. Candidate deals come from reverse peeling; if none is unique, deals are
// improved by swapping faces between positions (hill climbing on a witness-deviation score).
import { has, clearBit, setBit, isFree, freeList, popcount, peelOrder, mulberry32, legalPairs } from "./classic.mjs?v=77443d75";
import { countClassic, classicWitness } from "./solver.mjs?v=77443d75";

// number of solution pairs outside the witness pairing found by a bounded DFS (0 means the witness
// pairing is the only one, unless the search is cut off)
function deviationScore(L, face, m0, budget = 4000) {
  const r = countClassic(L, face, m0, budget);
  if (r.count === 1) return 0;
  if (r.count === 0) return 50;
  if (r.count === -1) return 20;
  return 5;
}

export function rerollClassic(L, present, face, seed, opts = {}) {
  const t0 = performance.now();
  const rng = mulberry32(seed);
  const ids = []; for (let i = 0; i < L.n; i++) if (has(present, i)) ids.push(i);
  const counts = new Map();
  for (const p of ids) counts.set(face[p], (counts.get(face[p]) || 0) + 1);
  const units = [];
  for (const [f, c] of counts) for (let k = 0; k < Math.floor(c / 2); k++) units.push(f);
  let best = null, bestScore = Infinity, tries = 0;
  const maxPeel = opts.maxPeel ?? 60;
  if (ids.length > 80) {
    // Large boards: one reverse-peel deal of the same faces. The peel order is a clearing order, so
    // the result is guaranteed solvable, and it returns in milliseconds.
    for (let t = 0; t < 20; t++) {
      const steps = peelOrder(L, present, rng);
      if (!steps) break;
      const pool = units.slice();
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      const cand = face.slice();
      steps.forEach(([a, b], k) => { cand[a] = pool[k]; cand[b] = pool[k]; });
      let same = true; for (const p of ids) if (cand[p] !== face[p]) { same = false; break; }
      if (!same || t === 19) return { face: cand, unique: false, solvable: true, method: "peel-solvable", tries: t + 1, ms: performance.now() - t0 };
    }
    return { face: face.slice(), unique: false, solvable: false, method: "failed", tries: 0, ms: performance.now() - t0 };
  }
  for (let t = 0; t < maxPeel; t++) {
    const steps = peelOrder(L, present, rng);
    if (!steps) break;
    tries++;
    const pool = units.slice();
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const cand = face.slice();
    steps.forEach(([a, b], k) => { cand[a] = pool[k]; cand[b] = pool[k]; });
    let same = true; for (const p of ids) if (cand[p] !== face[p]) { same = false; break; }
    const c = countClassic(L, cand, present, 3000).count;
    if (c === 1 && !same) return { face: cand, unique: true, method: "peel", tries, ms: performance.now() - t0 };
    const sc = c === 1 ? 0.5 : deviationScore(L, cand, present);
    if (sc < bestScore) { bestScore = sc; best = cand; }
  }
  // hill climbing by swapping faces of two positions, starting from the current deal when it still
  // has exactly one pairing, otherwise from the best candidate
  const curCount = countClassic(L, face, present, 20000).count;
  let cur = curCount === 1 ? face.slice() : best ? best.slice() : face.slice();
  let curScore = curCount === 1 ? 0.5 : bestScore === Infinity ? deviationScore(L, cur, present) : bestScore;
  const maxSwaps = opts.maxSwaps ?? 400;
  for (let t = 0; t < maxSwaps; t++) {
    const a = ids[Math.floor(rng() * ids.length)], b = ids[Math.floor(rng() * ids.length)];
    if (a === b || cur[a] === cur[b]) continue;
    const tmp = cur[a]; cur[a] = cur[b]; cur[b] = tmp;
    const c = countClassic(L, cur, present, 3000).count;
    let same = true; for (const p of ids) if (cur[p] !== face[p]) { same = false; break; }
    if (c === 1 && !same) return { face: cur, unique: true, method: "swap", tries: tries + t + 1, ms: performance.now() - t0 };
    const sc = c === 0 ? 50 : c === -1 ? 20 : 5;
    if (sc <= curScore) curScore = sc; else { cur[b] = cur[a]; cur[a] = tmp; }
  }
  const final = countClassic(L, cur, present, 20000).count;
  return { face: cur, unique: final === 1, method: "failed", tries, ms: performance.now() - t0 };
}
