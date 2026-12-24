// 4-Box tray mode.
// Rules: a free board tile moves into the 4-slot tray; if the tray already holds a tile of the same
// face the two clear at once; a pick that leaves four unmatched tiles in the tray loses.
//
// Single solution in tray mode: every face appears exactly twice across board + tray, so each tile
// has exactly one partner and the pairing of positions is fixed. "One solution" means one pairing,
// as in classic mode. The tray adds order risk: parking tiles that do not match the tray can fill it.
//
// Deals are built forwards along a pick order: the generator picks free positions one by one and
// assigns faces as it goes, clearing the tray first and then parking one tile and immediately
// taking its partner. That order is the witness, so every deal, including rerolls on any remaining
// shape, is solvable, and the fixed pairing makes it the only pairing.
import { popcount, has, clearBit, isFree, freeList, mulberry32, randInt } from "./classic.mjs?v=77443d75";

export function trayPick(face, tray, t) {
  const k = tray.findIndex(u => face[u] === face[t]);
  if (k >= 0) { const nt = tray.slice(); const u = nt.splice(k, 1)[0]; return { tray: nt, pair: [Math.min(u, t), Math.max(u, t)], overflow: false }; }
  const nt = [...tray, t];
  return { tray: nt, pair: null, overflow: nt.length >= 4 };
}

export function buildTrayDeal(L, m0, tray0, face0, seed) {
  const t0 = performance.now();
  const rng = mulberry32(seed);
  const ids = []; for (let i = 0; i < L.n; i++) if (has(m0, i)) ids.push(i);
  if ((ids.length + tray0.length) % 2) return { face: null, tries: 0, ms: performance.now() - t0 };
  const face = new Int16Array(L.n).fill(-1);
  const used = new Set();
  for (const u of tray0) { face[u] = face0[u]; used.add(face0[u]); }
  let next = 0; const fresh = () => { while (used.has(next)) next++; used.add(next); return next; };
  const m = m0.slice();
  let tray = tray0.slice();
  const witness = [];
  const pickFree = () => { const f = freeList(L, m); return f.length ? f[randInt(rng, f.length)] : -1; };
  // clear the tray
  while (tray.length) {
    const p = pickFree();
    if (p < 0) return { face: null, tries: 1, ms: performance.now() - t0 };
    const k = randInt(rng, tray.length);
    const u = tray[k];
    face[p] = face[u];
    tray = tray.filter((_, i) => i !== k);
    clearBit(m, p); witness.push(p);
  }
  // park one tile, then take its partner
  while (popcount(m) > 0) {
    const a = pickFree();
    if (a < 0) return { face: null, tries: 1, ms: performance.now() - t0 };
    const f = fresh();
    face[a] = f; clearBit(m, a); witness.push(a);
    if (popcount(m) === 0) return { face: null, tries: 1, ms: performance.now() - t0 };
    const b = pickFree();
    face[b] = f; clearBit(m, b); witness.push(b);
  }
  return { face, witness, tries: 1, ms: performance.now() - t0 };
}

export function verifyTraySeq(L, face, m0, tray0, seq) {
  const m = m0.slice(); let tray = tray0.slice();
  for (const t of seq) {
    if (!has(m, t) || !isFree(L, m, t)) return false;
    const r = trayPick(face, tray, t);
    if (r.overflow) return false;
    tray = r.tray; clearBit(m, t);
  }
  return popcount(m) === 0 && tray.length === 0;
}

// Check that every face has exactly two copies across board + tray.
export function trayFacesPaired(L, face, m0, tray0) {
  const cnt = new Map();
  for (let i = 0; i < L.n; i++) if (has(m0, i) || tray0.includes(i)) cnt.set(face[i], (cnt.get(face[i]) || 0) + 1);
  return [...cnt.values()].every(v => v === 2);
}
