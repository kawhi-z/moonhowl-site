/**
 * Pure Night Guide step generator matching MoonhowlEngine/Sources/MoonhowlEngine/Game.swift.
 * Strictly operates on aggregate role counts only — never receives seat assignments or tokens.
 *
 * Canonical night order (7 classic roles):
 *   dusk -> [cupid (Night 1 only)] -> [bodyguard] -> [wolves] -> [witch] -> [seer] -> dawn
 */

export function buildNightGuideSteps(counts, nightNumber = 1) {
  const n = Math.max(1, Math.floor(Number(nightNumber) || 1));
  const c = counts || {};
  const steps = [{ kind: 'dusk', night: n }];

  if (n === 1 && Number(c.cupid) > 0) {
    steps.push({ kind: 'cupid', night: n, roleKey: 'cupid' });
  }
  if (Number(c.bodyguard) > 0) {
    steps.push({ kind: 'bodyguard', night: n, roleKey: 'bodyguard' });
  }
  if (Number(c.werewolf) > 0) {
    steps.push({ kind: 'wolves', night: n, roleKey: 'werewolf', wolfCount: Number(c.werewolf) });
  }
  if (Number(c.witch) > 0) {
    steps.push({ kind: 'witch', night: n, roleKey: 'witch' });
  }
  if (Number(c.seer) > 0) {
    steps.push({ kind: 'seer', night: n, roleKey: 'seer' });
  }

  steps.push({
    kind: 'dawn',
    night: n,
    hasHunter: Number(c.hunter) > 0,
    hasCupid: Number(c.cupid) > 0,
    hasBodyguard: Number(c.bodyguard) > 0,
    hasWitch: Number(c.witch) > 0,
  });

  return steps;
}
