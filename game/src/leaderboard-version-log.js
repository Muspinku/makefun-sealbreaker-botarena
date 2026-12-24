(function () {
'use strict';
const { runDuel, hashDuelLog, flatEvents, BOTS, botById, botVersion } = window.SEALBREAKER;
// Duel-log JSON export / import (hash-verified) + leaderboard + version comparison.
function exportDuelLogJson(log) { return JSON.stringify(log, null, 2); }
function importDuelLogJson(text) {
  const log = JSON.parse(text);
  if (!log || log.app !== 'SEALBREAKER' || !Array.isArray(log.legs) || log.legs.length !== 2)
    throw new Error('Not a SEALBREAKER duel log (need app, seed, two legs).');
  if (log.legs.some((l) => !Array.isArray(l.events) || l.events.length !== 30))
    throw new Error('Each leg must hold exactly 30 order events.');
  const recomputed = hashDuelLog(log);
  if (log.hash && log.hash !== recomputed)
    throw new Error(`Hash mismatch: file says ${log.hash}, recomputed ${recomputed}. Log was altered.`);
  log.hash = recomputed;
  return log;
}
function roundRobinLeaderboard(seedsPerPair = 20) {
  const rows = new Map(BOTS.map((b) => [b.id, { id: b.id, name: b.name, character: b.character, w: 0, d: 0, l: 0, pts: 0, score: 0, matches: 0, ordersWon: 0, bids: 0, bidSum: 0, invalid: 0, passes: 0, capLeft: 0, legs: 0 }]));
  let duels = 0;
  for (let i = 0; i < BOTS.length; i++) for (let j = i + 1; j < BOTS.length; j++) {
    for (const [x, y] of [[BOTS[i], BOTS[j]], [BOTS[j], BOTS[i]]]) { // both seat orders
      for (let s = 1; s <= seedsPerPair; s++) {
        const log = runDuel(x, y, 'league-' + s); duels++;
        const rx = rows.get(x.id), ry = rows.get(y.id);
        rx.matches++; ry.matches++; rx.score += log.totals[x.id]; ry.score += log.totals[y.id];
        if (log.winner === 'draw') { rx.d++; ry.d++; rx.pts++; ry.pts++; }
        else if (log.winner === x.id) { rx.w++; ry.l++; rx.pts += 3; } else { ry.w++; rx.l++; ry.pts += 3; }
        for (const leg of log.legs) for (const seat of ['seatA', 'seatB']) {
          const r = rows.get(leg[seat === 'seatA' ? 'seatA' : 'seatB']); r.legs++;
          r.capLeft += seat === 'seatA' ? leg.capLeftA : leg.capLeftB;
        }
        for (const e of flatEvents(log)) {
          if (e.winnerBot) rows.get(e.winnerBot).ordersWon++;
          for (const side of [e.seatA, e.seatB]) { const r = rows.get(side.bot); if (side.bid === null) r.passes++; else { r.bids++; r.bidSum += side.bid; if (!side.valid) r.invalid++; } }
        }
      }
    }
  }
  const table = [...rows.values()].map((r) => ({ ...r, avgScore: r.score / r.matches, avgBid: r.bids ? r.bidSum / r.bids : 0, avgCapLeft: r.capLeft / r.legs }))
    .sort((a, b) => b.pts - a.pts || b.avgScore - a.avgScore);
  return { table, duels, seedsPerPair };
}
function compareVersions(baseId, opponentIds, seeds) {
  const v1 = botVersion(baseId, 'v1'), v2 = botVersion(baseId, 'v2');
  const perOpponent = [], changedOrders = [];
  let totalV1 = 0, totalV2 = 0, w1 = 0, d1 = 0, l1 = 0, w2 = 0, d2 = 0, l2 = 0;
  for (const oppId of opponentIds) {
    const opp = botById(oppId); let s1 = 0, s2 = 0;
    for (const seed of seeds) {
      const log1 = runDuel(v1, opp, seed), log2 = runDuel(v2, opp, seed);
      s1 += log1.totals[v1.id]; s2 += log2.totals[v2.id];
      if (log1.winner === v1.id) w1++; else if (log1.winner === 'draw') d1++; else l1++;
      if (log2.winner === v2.id) w2++; else if (log2.winner === 'draw') d2++; else l2++;
      const e1 = flatEvents(log1), e2 = flatEvents(log2);
      e1.forEach((a, k) => { const b = e2[k];
        const outcome = (e, selfId) => e.winnerBot === selfId ? `won +${e.profit}` : e.winnerBot ? `lost (${e.winnerBot} +${e.profit})` : 'nobody';
        const o1 = outcome(a, v1.id), o2 = outcome(b, v2.id);
        if (o1 !== o2) changedOrders.push({ opponent: opp.name, seed: String(seed), leg: a.leg, index: a.index, size: a.size, ceiling: a.ceiling, v1: o1, v2: o2 });
      });
    }
    perOpponent.push({ opponent: opp.name, v1Score: s1, v2Score: s2, delta: s2 - s1, duels: seeds.length });
    totalV1 += s1; totalV2 += s2;
  }
  return { base: botById(baseId).name, v1Name: v1.name, v2Name: v2.name, perOpponent, totalV1, totalV2, delta: totalV2 - totalV1, recordV1: { w: w1, d: d1, l: l1 }, recordV2: { w: w2, d: d2, l: l2 }, changedOrders, seeds: seeds.map(String) };
}

window.SEALBREAKER = Object.assign(window.SEALBREAKER || {}, { exportDuelLogJson, importDuelLogJson, roundRobinLeaderboard, compareVersions });
})();
