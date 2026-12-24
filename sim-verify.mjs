// Sim verification: determinism + duel rules over thousands of duels. Run: node sim-verify.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
// game/src/*.js are classic scripts (file://-safe): load them in order into the SEALBREAKER namespace.
globalThis.window = globalThis;
for (const f of ['duel-engine', 'bot-interface-and-bots', 'leaderboard-version-log'])
  vm.runInThisContext(readFileSync(new URL(`./game/src/${f}.js`, import.meta.url), 'utf8'), { filename: f + '.js' });
const { runDuel, resolveOrder, generateOrders, flatEvents, marginAudit, START_CAPACITY,
  BOTS, botById, EXAMPLE_BOT_CODE, roundRobinLeaderboard, compareVersions,
  exportDuelLogJson, importDuelLogJson } = window.SEALBREAKER;

let checks = 0, failures = 0;
const ok = (cond, msg) => { checks++; if (!cond) { failures++; console.log('FAIL', msg); } };

// Unit rules
const ord = { index: 0, size: 3, ceiling: 20 }; // cost 9
ok(resolveOrder(ord, 9, 12, 24, 24).validA.reason === 'invalid: at cost', 'bid at cost invalid');
ok(resolveOrder(ord, 9, 12, 24, 24).winnerSeat === 'B', 'only valid bid wins vs at-cost');
ok(resolveOrder(ord, 21, 12, 24, 24).validA.reason === 'invalid: above ceiling', 'above ceiling invalid');
ok(resolveOrder(ord, 8, 12, 24, 24).validA.reason === 'invalid: below cost', 'below cost invalid (exhibition demo)');
ok(resolveOrder(ord, 12, 12, 24, 24).winnerSeat === 'A' && resolveOrder(ord, 12, 12, 24, 24).reason === 'seat priority on tie', 'tie -> seat A');
ok(resolveOrder(ord, 10, 12, 24, 24).winnerSeat === 'A' && resolveOrder(ord, 10, 12, 24, 24).profit === 1, 'lower valid bid, profit bid-cost');
ok(resolveOrder(ord, 10, 12, 2, 24).validA.reason === 'invalid: not enough capacity', 'capacity exhausted invalid');
ok(resolveOrder(ord, null, null, 24, 24).winnerSeat === null, 'both pass -> nobody');
ok(resolveOrder({ index: 0, size: 5, ceiling: 8 }, 15, 8, 24, 24).winnerSeat === null, 'impossible order -> nobody');
const passer = { id: 'passer', name: 'PASSER', create: () => () => null };
const drawLog = runDuel(passer, { ...passer, id: 'passer2' }, 'draw-seed');
ok(drawLog.winner === 'draw' && drawLog.totals.passer === 0, 'all-pass duel is a 0-0 draw');
let sameBotThrew = false;
try { runDuel(BOTS[0], BOTS[0], 'same-bot'); } catch { sameBotThrew = true; }
ok(sameBotThrew, 'same bot on both sides is rejected');
const exampleBot = new Function(EXAMPLE_BOT_CODE + '\n; return myBot;')();
ok(exampleBot.create()({ size: 2, ceiling: 20, cost: 6, capacity: 24, ordersLeft: 30 }) === 8, 'example bot bids cost + 2');
ok(exampleBot.create()({ size: 2, ceiling: 20, cost: 6, capacity: 1, ordersLeft: 30 }) === null, 'example bot passes without capacity');

// Thousands of duels: determinism + invariants
let duels = 0, ties = 0, invalidAtCost = 0, rankedInvalid = 0, nobody = 0, draws = 0, margin1 = 0;
for (let i = 0; i < BOTS.length; i++) for (let j = 0; j < BOTS.length; j++) {
  if (i === j) continue;
  for (let s = 1; s <= 120; s++) {
    const seed = 'sim-' + s;
    const a = runDuel(BOTS[i], BOTS[j], seed), b = runDuel(BOTS[i], BOTS[j], seed);
    duels++;
    ok(a.hash === b.hash && JSON.stringify(a) === JSON.stringify(b), `determinism ${BOTS[i].id} vs ${BOTS[j].id} ${seed}`);
    ok(a.orders.length === 30 && a.legs.length === 2 && a.legs.every((l) => l.events.length === 30), '30 orders x 2 legs');
    ok(a.legs[0].seatA === BOTS[i].id && a.legs[1].seatA === BOTS[j].id, 'seats swapped in leg 2');
    ok(JSON.stringify(a.orders) === JSON.stringify(generateOrders(seed)), 'same order sequence both legs');
    let totA = 0, totB = 0;
    for (const leg of a.legs) {
      ok(leg.events[0].capBefore.capA === START_CAPACITY && leg.events[0].capBefore.capB === START_CAPACITY, 'capacity reset 24 each leg');
      for (const e of leg.events) {
        if (e.winnerBot === a.botA) totA += e.profit; else if (e.winnerBot === a.botB) totB += e.profit;
        ok(e.capAfter.capA >= 0 && e.capAfter.capB >= 0, 'capacity never negative');
        if (e.winnerSeat) { const wb = e.winnerSeat === 'A' ? e.seatA.bid : e.seatB.bid; ok(e.profit === wb - e.cost && wb > e.cost && wb <= e.ceiling, 'winner profit/validity'); }
        if (e.reason === 'seat priority on tie') ties++;
        if (e.seatA.bidReason === 'invalid: at cost' || e.seatB.bidReason === 'invalid: at cost') invalidAtCost++;
        if (e.seatA.bidReason.startsWith('invalid') || e.seatB.bidReason.startsWith('invalid')) rankedInvalid++;
        if (!e.winnerBot) nobody++;
        if (e.margin === 1) margin1++;
      }
    }
    ok(totA === a.totals[a.botA] && totB === a.totals[a.botB], 'totals sum from events');
    ok(a.winner === (totA === totB ? 'draw' : totA > totB ? a.botA : a.botB), 'winner/draw from totals');
    if (a.winner === 'draw') draws++;
  }
}

// Leaderboard coherence + version comparison + export/import round-trip
ok(rankedInvalid === 0 && invalidAtCost === 0, 'ranked invalid bids = 0 across 3600 duels (invalid proof lives in the exhibition demo)');
const lb = roundRobinLeaderboard(25);
ok(lb.table.every((r) => r.w + r.d + r.l === r.matches && r.pts === 3 * r.w + r.d), 'leaderboard W/D/L + points coherent');
ok(lb.table.reduce((n, r) => n + r.w, 0) === lb.table.reduce((n, r) => n + r.l, 0), 'total wins = total losses');
ok(lb.table.every((r) => r.invalid === 0), 'leaderboard invalid column = 0 for every bot');
const cmp = compareVersions('taktik', ['undercut', 'vaultmargin', 'dicelock'], Array.from({ length: 12 }, (_, i) => 'version-' + (i + 1)));
ok(cmp.changedOrders.length > 0 && cmp.delta === cmp.totalV2 - cmp.totalV1, 'version comparison has changed orders');
const rt = importDuelLogJson(exportDuelLogJson(runDuel(botById('taktik'), botById('dicelock'), 'roundtrip')));
ok(rt.hash === runDuel(botById('taktik'), botById('dicelock'), 'roundtrip').hash, 'export/import hash round-trip');

// Margin audit: order-by-order swings must rebuild the final gap in every pairing
for (const a of BOTS) for (const b of BOTS) if (a.id !== b.id) {
  const m = marginAudit(runDuel(a, b, 'margin-' + a.id + '-' + b.id));
  ok(m.consistent && m.decisive.length === 3, `margin audit consistent ${a.id} vs ${b.id}`);
}

// ---- audit test pack (P2-13): one command, every rule named ----
// Bid-at-cost is invalid and loses to the only valid bid.
{
  const r = resolveOrder({ size: 2, ceiling: 20, cost: 6 }, 6, 9, 24, 24);
  ok(!r.validA.valid && /at cost/.test(r.validA.reason) && r.winnerSeat === 'B' && r.profit === 3,
    'bid at cost is invalid, only-valid bid wins');
  const over = resolveOrder({ size: 2, ceiling: 20, cost: 6 }, 21, 9, 24, 24);
  ok(!over.validA.valid && over.winnerSeat === 'B', 'bid above ceiling is invalid');
  const frac = resolveOrder({ size: 2, ceiling: 20, cost: 6 }, 9.5, 9, 24, 24);
  ok(!frac.validA.valid && frac.winnerSeat === 'B', 'non-integer bid is invalid');
  const poor = resolveOrder({ size: 4, ceiling: 30, cost: 12 }, 14, 15, 3, 24);
  ok(!poor.validA.valid && poor.winnerSeat === 'B', 'bid without capacity is invalid');
}
// Equal valid bids go to Seat A (fixed priority), profit = bid - cost.
{
  const r = resolveOrder({ size: 2, ceiling: 20, cost: 6 }, 10, 10, 24, 24);
  ok(r.winnerSeat === 'A' && /seat priority/.test(r.reason) && r.profit === 4 && r.margin === 0,
    'tie goes to Seat A with profit bid-cost');
}
// Seat swap, identical order sequence, capacity never negative, hash patokan.
{
  const log = runDuel(botById('taktik'), botById('dicelock'), 'SEAL-2');
  ok(log.hash === '74788FD7B0B2FE78' && log.totals.taktik === 138 && log.totals.dicelock === 95,
    'hash patokan TAKTIK vs DICELOCK SEAL-2 = 74788FD7B0B2FE78, 138-95');
  ok(log.legs[0].seatA === 'taktik' && log.legs[1].seatA === 'dicelock' &&
     log.legs[0].seatB === 'dicelock' && log.legs[1].seatB === 'taktik', 'seats swapped in leg 2');
  const seq = (leg) => leg.events.map((e) => e.size + '/' + e.ceiling).join(',');
  ok(seq(log.legs[0]) === seq(log.legs[1]), 'same 30 orders in both legs');
  ok(flatEvents(log).every((e) => e.capAfter.capA >= 0 && e.capAfter.capB >= 0 &&
     e.capAfter.capA <= START_CAPACITY && e.capAfter.capB <= START_CAPACITY), 'capacity never negative or above start');
  ok(marginAudit(log).consistent === true, 'margin audit rebuilds the final gap exactly');
}
// A tampered log is rejected on import; the untouched log round-trips.
{
  const log = runDuel(botById('taktik'), botById('dicelock'), 'SEAL-2');
  const tampered = JSON.parse(exportDuelLogJson(log));
  tampered.totals.taktik += 50;
  let rejected = false;
  try { importDuelLogJson(JSON.stringify(tampered)); } catch (e) { rejected = /hash mismatch/i.test(e.message); }
  ok(rejected, 'tampered duel log rejected by hash verification');
  ok(importDuelLogJson(exportDuelLogJson(log)).hash === log.hash, 'untouched log imports with same hash');
}
// Leaderboard coherence at full size: W+D+L, points formula, invalid column.
{
  const lb = roundRobinLeaderboard(25);
  ok(lb.duels === 750 && lb.table.every((r) => r.w + r.d + r.l === 250 && r.pts === 3 * r.w + r.d && r.invalid === 0),
    'leaderboard 750 duels: W+D+L=250, PTS=3W+D, invalid=0');
}
// Bundle loads from file:// offline: classic scripts only, files exist, no network refs.
{
  const html = readFileSync(new URL('./game/index.html', import.meta.url), 'utf8');
  const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  ok(srcs.length === 4 && !html.includes('type="module"'), 'index.html uses 4 classic scripts (file://-safe)');
  ok(srcs.every((s) => { try { return readFileSync(new URL('./game/' + s, import.meta.url), 'utf8').length > 0; } catch { return false; } }),
    'every script file exists beside index.html');
  const app = readFileSync(new URL('./game/src/app.js', import.meta.url), 'utf8');
  ok(!/https?:\/\//.test(html + app) && !/\bfetch\s*\(/.test(app), 'no network references: fully offline');
  ok(app.includes('ArrowLeft') && app.includes('ArrowRight'), 'keyboard arrows step the replay');
  ok(html.includes('prefers-reduced-motion') && html.includes(':focus-visible'), 'reduced-motion + visible focus styles present');
  ok(app.includes('SEAL OPENED') && app.includes('TURNING POINT') && app.includes('HEAD-TO-HEAD MATRIX'),
    'seal stamp, margin waterfall turning point, head-to-head matrix present');
}
console.log(JSON.stringify({ duels, checks, failures, ties, invalidAtCost, rankedInvalid, nobody, draws, margin1,
  leaderboard: lb.table.map((r) => `${r.name} ${r.w}/${r.d}/${r.l} pts${r.pts} avg${r.avgScore.toFixed(1)} orders${r.ordersWon} avgBid${r.avgBid.toFixed(1)} invalid${r.invalid} capLeft${r.avgCapLeft.toFixed(1)}`),
  version: `${cmp.v1Name} ${cmp.totalV1} vs ${cmp.v2Name} ${cmp.totalV2} delta ${cmp.delta} changed ${cmp.changedOrders.length}` }, null, 1));
process.exit(failures ? 1 : 0);
