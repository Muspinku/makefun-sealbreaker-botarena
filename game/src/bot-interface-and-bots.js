(function () {
'use strict';
const { seededPrng } = window.SEALBREAKER;
// Bot interface + example bot: add a bot in 30 seconds, one function.
// create(seed, seat, leg) returns bid(visibleState) -> integer bid or null to pass.
function defineBot(id, name, character, create) { return { id, name, character, create }; }
const EXAMPLE_BOT_CODE = `const myBot = { create: () => (s) =>
  s.capacity >= s.size && s.ceiling > s.cost
    ? Math.min(s.ceiling, s.cost + 2)   // bid above cost, at most ceiling
    : null };      // pass`;
// Duel-log JSON export/import (hash-verified): exportDuelLogJson / importDuelLogJson
// in leaderboard-version-log.js. Register a bot in BOTS below and it plays everywhere.
const room = (s) => s.ceiling - s.cost; // headroom above cost; a valid bid needs room >= 1
const fits = (s) => s.capacity >= s.size && room(s) >= 1;

const BOTS = [
  defineBot('undercut', 'UNDERCUT', 'Volume hunter — low bid at cost + 36% of headroom, wins often, burns capacity fast.',
    () => (s) => (fits(s) ? Math.min(s.ceiling, s.cost + Math.max(2, Math.round(room(s) * 0.36))) : null)),
  defineBot('vaultmargin', 'VAULTMARGIN', 'Margin keeper — only bids when headroom ≥ 5, then at 80% of headroom; passes thin orders.',
    () => (s) => (fits(s) && room(s) >= 5 ? s.cost + Math.ceil(room(s) * 0.8) : null)),
  defineBot('taktik', 'TAKTIK', 'Adaptive — margin target moves with capacity left vs orders left; spends late, guards early.',
    () => (s) => {
      if (!fits(s)) return null;
      const scarcity = s.capacity / Math.max(1, s.ordersLeft); // capacity per remaining order
      const share = scarcity >= 1.2 ? 0.34 : scarcity >= 0.8 ? 0.46 : scarcity >= 0.5 ? 0.6 : 0.78;
      const late = s.ordersLeft <= 5 && s.capacity >= s.size * 2 ? -0.15 : 0;
      return Math.min(s.ceiling, s.cost + Math.max(1, Math.round(room(s) * Math.max(0.08, share + late))));
    }),
  defineBot('dicelock', 'DICELOCK', 'Seeded-random — uniform valid bid from cost+1 to ceiling; the dice never bid at cost.',
    (seed, seat, leg) => { const rnd = seededPrng(`dicelock:${seed}:${seat}:${leg}`); return (s) => {
      if (s.capacity < s.size || room(s) < 1) return null; // no valid bid exists -> pass
      if (rnd() < 0.12) return null;
      return s.cost + 1 + Math.floor(rnd() * room(s)); // uniform valid bid cost+1..ceiling, never at cost
    }; }),
  defineBot('ceilingsniper', 'CEILINGSNIPER', 'Sniper — ceiling−1 only on small, rich orders (size ≤ 2, ceiling ≥ 18); silent otherwise.',
    () => (s) => (fits(s) && s.size <= 2 && s.ceiling >= 18 ? s.ceiling - 1 : null)),
  defineBot('hoardguard', 'HOARDGUARD', 'Capacity conservative — small rich orders only (size ≤ 2, headroom ≥ 6), high bid, never runs dry.',
    () => (s) => (fits(s) && s.size <= 2 && room(s) >= 6 ? s.cost + Math.ceil(room(s) * 0.8) : null)),
];
const botById = (id) => BOTS.find((b) => b.id === id) || BOTS[0];

// Version comparison pairs: v1 is the shipped bot, v2 is a tuned revision of the same idea.
function botVersion(baseId, version) {
  const base = botById(baseId);
  if (version === 'v1') return { ...base, id: base.id + '-v1', name: base.name + ' v1' };
  const tuned = {
    undercut: () => (s) => (fits(s) ? Math.min(s.ceiling, s.cost + Math.max(2, Math.round(room(s) * (s.size >= 4 ? 0.55 : 0.44)))) : null), // v2 charges more, esp. for big capacity bites
    vaultmargin: () => (s) => (fits(s) && room(s) >= 4 ? s.cost + Math.ceil(room(s) * 0.68) : null), // v2 enters more, bids to actually win
    taktik: () => (s) => { if (!fits(s)) return null; const sc = s.capacity / Math.max(1, s.ordersLeft); const share = sc >= 1.2 ? 0.46 : sc >= 0.8 ? 0.58 : sc >= 0.5 ? 0.7 : 0.86; return Math.min(s.ceiling, s.cost + Math.max(1, Math.round(room(s) * share))); },
    dicelock: (seed, seat, leg) => { const rnd = seededPrng(`dicelock:${seed}:${seat}:${leg}`); return (s) => { if (!fits(s)) return null; if (rnd() < 0.06) return null; return s.cost + 1 + Math.floor(rnd() * room(s)); }; }, // v2 halves the pass rate 12% -> 6%, still never at cost
    ceilingsniper: () => (s) => (fits(s) && s.size <= 3 && s.ceiling >= 15 ? s.ceiling - 2 : null), // v2 widens the target window
    hoardguard: () => (s) => (fits(s) && s.size <= 3 && room(s) >= 5 ? s.cost + Math.ceil(room(s) * 0.65) : null), // v2 spends a little capacity
  };
  return { ...base, id: base.id + '-v2', name: base.name + ' v2', create: tuned[base.id] || base.create };
}

window.SEALBREAKER = Object.assign(window.SEALBREAKER || {}, { defineBot, EXAMPLE_BOT_CODE, BOTS, botById, botVersion });
})();
