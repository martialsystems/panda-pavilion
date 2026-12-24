// Adaptive skill placement shared by both modes.
export function newPlayer() { return { tier: 1, skill: 0.5, recent: [], boardsAtTier: 0, hold: 0, boards: 0, history: [], changes: [] }; }

export function scoreBoard(r, tier, mode) {
  if (!r.cleared) return Math.max(0, 0.25 * r.progress - 0.05 * r.rerolls);
  const par = (mode === "tray" ? 2.6 : 1.9) * r.tiles;
  const pace = Math.max(0, Math.min(1, 1.25 - r.time / par));
  const pairs = r.tiles / 2;
  const accuracy = Math.max(0, 1 - r.mistakes / (pairs * (mode === "tray" ? 0.6 : 0.35)));
  let x = 0.6 * accuracy + 0.4 * pace;
  x -= 0.05 * r.hints + 0.02 * r.undos + 0.06 * r.rerolls;
  return Math.max(0, Math.min(1, x));
}

// Update rating and tier after a board. Returns the new tier.
export const UP = 0.8;
export function updatePlayer(p, x, cleared, shift = {}) {
  const a = p.boards < 5 ? 0.35 : 0.2;
  p.skill = (1 - a) * p.skill + a * x;
  p.recent.push(x); if (p.recent.length > 4) p.recent.shift();
  p.boards++; p.boardsAtTier++;
  if (p.hold > 0) p.hold--;
  const avg = p.recent.reduce((s, v) => s + v, 0) / p.recent.length;
  const minRecent = Math.min(...p.recent);
  let next = p.tier;
  const canChange = p.hold === 0;
  if (p.tier === 1) {
    if (canChange && p.boardsAtTier >= 3 && p.skill >= 0.62 + (shift.promote ?? 0) && avg >= 0.62 + (shift.promote ?? 0)) next = 2;
  } else if (canChange && p.recent.length >= 4 && p.boardsAtTier >= 3) {
    if (p.tier < 6 && p.skill >= UP + (shift.promote ?? 0) && avg >= UP + (shift.promote ?? 0) && minRecent >= 0.55) next = p.tier + 1;
    else if (p.skill <= 0.38 + (shift.demote ?? 0) && avg <= 0.38 + (shift.demote ?? 0)) next = p.tier - 1;
  }
  if (next === p.tier && canChange && p.tier > 1 && p.recent.length >= 2 && p.recent.slice(-2).every(v => v <= 0.25)) next = p.tier - 1;
  if (next !== p.tier) { p.changes.push({ board: p.boards, from: p.tier, to: next }); p.tier = next; p.boardsAtTier = 0; p.hold = 2; p.recent = []; }
  p.history.push(p.tier);
  return p.tier;
}
