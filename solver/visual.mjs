// Visual face mapping with 3-tile spatial repulsion across all layers.
// Ids are mapped onto a shuffled 38-face palette with balanced counts, then greedily placed and
// swapped to push identical faces far apart across the whole board (3-tile radius, all layers).
// Every position with the same pair id still receives the exact same visual face, keeping
// solvability and small-board uniqueness 100% intact.
export const VISUAL_FACES = 38;

function shuffle(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function makeRng(seed) {
  let a = (seed >>> 0) || ((Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0);
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildRepulsion(L) {
  const pos = L.positions;
  const n = pos.length;
  // Store [neighborIndex, weight] for every tile within 3 full tiles (6 half-tile units), any layer.
  const near = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    const a = pos[i];
    for (let j = i + 1; j < n; j++) {
      const b = pos[j];
      const dx = a.x - b.x, dy = a.y - b.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= 36) {
        // Strongest repulsion when touching (d2 <= 8), still strong up to 3 tiles away (d2 <= 36)
        const w = 120 / (d2 + 1);
        near[i].push(j, w);
        near[j].push(i, w);
      }
    }
  }
  return near;
}

export function assignVisualFaces(L, face, present, seed = 0) {
  const rand = makeRng(seed);
  const posById = new Map();
  for (let p = 0; p < face.length; p++) {
    const id = face[p];
    if (id < 0) continue;
    if (!posById.has(id)) posById.set(id, []);
    posById.get(id).push(p);
  }
  const ids = shuffle([...posById.keys()], rand);
  const palette = shuffle(Array.from({ length: VISUAL_FACES }, (_, i) => i), rand);
  const map = new Map();

  if (ids.length <= VISUAL_FACES) {
    ids.forEach((id, i) => map.set(id, palette[i]));
    return { face: Int16Array.from(face, v => (v < 0 ? v : map.get(v))), ok: true, oneToOne: true };
  }

  const near = buildRepulsion(L);
  const maxUse = Math.ceil(ids.length / VISUAL_FACES);
  const useCount = new Int16Array(VISUAL_FACES);
  const assigned = new Int16Array(face.length).fill(-1);

  const conflictScore = (id, vf) => {
    let score = 0;
    const ps = posById.get(id);
    for (const p of ps) {
      const arr = near[p];
      let hits = 0, wSum = 0;
      for (let k = 0; k < arr.length; k += 2) {
        const q = arr[k];
        if (face[q] === id) continue;
        if (assigned[q] === vf) { hits++; wSum += arr[k + 1]; }
      }
      if (hits > 0) score += wSum * (1 + hits);
    }
    return score;
  };

  for (const id of ids) {
    let bestVf = palette[0], bestCost = Infinity;
    for (const vf of palette) {
      if (useCount[vf] >= maxUse) continue;
      const c = conflictScore(id, vf) + useCount[vf] * 0.15;
      if (c < bestCost) {
        bestCost = c;
        bestVf = vf;
        if (c === 0) break;
      }
    }
    map.set(id, bestVf);
    useCount[bestVf]++;
    for (const p of posById.get(id)) assigned[p] = bestVf;
  }

  // 4-pass local swap optimization to minimize 3-tile-radius repulsion across the whole board.
  for (let pass = 0; pass < 4; pass++) {
    let improved = false;
    for (const idA of ids) {
      const vfA = map.get(idA);
      const cA = conflictScore(idA, vfA);
      if (cA < 1) continue;
      let bestSwap = null, bestDelta = -0.5;
      for (const idB of ids) {
        const vfB = map.get(idB);
        if (vfA === vfB) continue;
        const before = cA + conflictScore(idB, vfB);
        for (const p of posById.get(idA)) assigned[p] = vfB;
        for (const p of posById.get(idB)) assigned[p] = vfA;
        const after = conflictScore(idA, vfB) + conflictScore(idB, vfA);
        for (const p of posById.get(idA)) assigned[p] = vfA;
        for (const p of posById.get(idB)) assigned[p] = vfB;
        const delta = after - before;
        if (delta < bestDelta) {
          bestDelta = delta;
          bestSwap = idB;
          if (after === 0) break;
        }
      }
      if (bestSwap !== null) {
        const vfB = map.get(bestSwap);
        map.set(idA, vfB);
        map.set(bestSwap, vfA);
        for (const p of posById.get(idA)) assigned[p] = vfB;
        for (const p of posById.get(bestSwap)) assigned[p] = vfA;
        improved = true;
      }
    }
    if (!improved) break;
  }

  return { face: Int16Array.from(face, v => (v < 0 ? v : map.get(v))), ok: true, oneToOne: false };
}
