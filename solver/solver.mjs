// Exact counters of distinct solutions (up to cap) + fast random-playout trap probe.
import { popcount, has, clearBit, setBit, freeList, keyOf } from "./classic.mjs?v=feel42";

function mixPair(a, b, salt) {
  let h = Math.imul(a + 1 + salt, 0x9e3779b1) ^ Math.imul(b + 1 + 3 * salt, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return (h ^ (h >>> 16)) >>> 0;
}

// Classic mode. A solution is a set of position pairs.
// Forced reduction: a face with exactly two copies left on the board must pair those two with each
// other. Removing tiles only ever frees other tiles, so taking that pair as soon as both are free
// never loses a solution, and the forced pairs collapse all order permutations between them.
// The remaining branching uses a commutative hash so orders of the same pairing collapse too.
export function countClassic(L, face, m0, nodeBudget = 15000, cap = 2) {
  const memo = new Map();
  const n = L.n;
  let nodes = 0, hit = false;
  const m = m0.slice();
  const copies = new Int16Array(256);
  function forced() {
    const undone = [];
    let changed = true;
    while (changed) {
      changed = false;
      copies.fill(0);
      for (let i = 0; i < n; i++) if (has(m, i)) copies[face[i]]++;
      const free = freeList(L, m);
      for (let i = 0; i < free.length && !changed; i++) {
        const a = free[i];
        if (copies[face[a]] !== 2) continue;
        for (let j = i + 1; j < free.length; j++) {
          const b = free[j];
          if (face[b] === face[a]) { clearBit(m, a); clearBit(m, b); undone.push(a, b); changed = true; break; }
        }
      }
    }
    return undone;
  }
  function dfs() {
    const undone = forced();
    let res;
    if (popcount(m) === 0) res = [[0, 0]];
    else {
      const key = keyOf(m);
      const got = memo.get(key);
      if (got) res = got;
      else if (++nodes > nodeBudget) { hit = true; res = []; }
      else {
        const free = freeList(L, m);
        const out = [], seen = new Set();
        outer:
        for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) {
          const a = free[i], b = free[j];
          if (face[a] !== face[b]) continue;
          clearBit(m, a); clearBit(m, b);
          const sub = dfs();
          setBit(m, a); setBit(m, b);
          if (hit) { res = []; break outer; }
          const h1 = mixPair(a, b, 1), h2 = mixPair(a, b, 2);
          for (const [x, y] of sub) {
            const k1 = (x + h1) >>> 0, k2 = (y ^ h2) >>> 0, kk = k1 + ":" + k2;
            if (!seen.has(kk)) { seen.add(kk); out.push([k1, k2]); if (out.length >= cap) break outer; }
          }
        }
        if (res === undefined) { res = out; if (!hit) memo.set(key, out); }
      }
    }
    for (let k = 0; k < undone.length; k += 2) { setBit(m, undone[k]); setBit(m, undone[k + 1]); }
    return res;
  }
  const r = dfs();
  return { count: hit ? -1 : r.length, nodes };
}

// Fast random-playout probe: measures how often greedy/random legal moves hit a dead end.
// A board with real losing branches has losses > 0 while still having 1..maxSol exact wins.
export function probeTraps(L, face, m0, trials = 24, rng = Math.random) {
  let losses = 0, wins = 0;
  for (let t = 0; t < trials; t++) {
    const m = m0.slice();
    let stuck = false;
    while (popcount(m) > 0) {
      const free = freeList(L, m);
      const pairs = [];
      for (let i = 0; i < free.length; i++) {
        const a = free[i], fa = face[a];
        for (let j = i + 1; j < free.length; j++) {
          if (face[free[j]] === fa) pairs.push(a, free[j]);
        }
      }
      if (pairs.length === 0) { stuck = true; break; }
      const pick = Math.floor(rng() * (pairs.length >> 1)) << 1;
      clearBit(m, pairs[pick]);
      clearBit(m, pairs[pick + 1]);
    }
    if (stuck) losses++; else wins++;
  }
  return { losses, wins, trials, lossRate: trials ? losses / trials : 0 };
}

// Extract one classic solution (list of pairs) by greedy replay using the counter.
export function classicWitness(L, face, m0, budget = 15000) {
  const m = m0.slice();
  const pairs = [];
  while (popcount(m) > 0) {
    const free = freeList(L, m);
    let took = false;
    for (let i = 0; i < free.length && !took; i++) for (let j = i + 1; j < free.length && !took; j++) {
      const a = free[i], b = free[j];
      if (face[a] !== face[b]) continue;
      clearBit(m, a); clearBit(m, b);
      const r = countClassic(L, face, m, budget, 1);
      if (r.count >= 1) { pairs.push([a, b]); took = true; }
      else { setBit(m, a); setBit(m, b); }
    }
    if (!took) return null;
  }
  return pairs;
}
