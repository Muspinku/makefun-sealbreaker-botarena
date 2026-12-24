(function () {
'use strict';
// Sealed-bid duel engine: 30 orders x 2 seat-swapped legs, pure and deterministic.
const ORDERS_PER_LEG = 30, START_CAPACITY = 24, COST_PER_UNIT = 3;
function seededPrng(seed) { let a = hashSeed(seed); return function nextRandom() { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hashSeed(seed) { const s = String(seed); let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function generateOrders(seed) { const rnd = seededPrng('orders:' + seed); return Array.from({ length: ORDERS_PER_LEG }, (_, i) => ({ index: i, size: 1 + Math.floor(rnd() * 5), ceiling: 8 + Math.floor(rnd() * 21) })); }
function validateBid(bid, order, capacity) { const cost = COST_PER_UNIT * order.size; if (bid === null || bid === undefined) return { valid: false, reason: 'pass' }; if (!Number.isInteger(bid)) return { valid: false, reason: 'invalid: not an integer' }; if (bid <= cost) return { valid: false, reason: bid === cost ? 'invalid: at cost' : 'invalid: below cost' }; if (bid > order.ceiling) return { valid: false, reason: 'invalid: above ceiling' }; if (capacity < order.size) return { valid: false, reason: 'invalid: not enough capacity' }; return { valid: true, reason: 'valid' }; }
function resolveOrder(order, bidSeatA, bidSeatB, capSeatA, capSeatB) { /* seat A holds fixed tie priority */ const va = validateBid(bidSeatA, order, capSeatA), vb = validateBid(bidSeatB, order, capSeatB); const cost = COST_PER_UNIT * order.size; let winnerSeat = null, reason; if (va.valid && vb.valid) { if (bidSeatA < bidSeatB) { winnerSeat = 'A'; reason = 'lower valid bid'; } else if (bidSeatB < bidSeatA) { winnerSeat = 'B'; reason = 'lower valid bid'; } else { winnerSeat = 'A'; reason = 'seat priority on tie'; } } else if (va.valid) { winnerSeat = 'A'; reason = 'only valid bid'; } else if (vb.valid) { winnerSeat = 'B'; reason = 'only valid bid'; } else reason = 'no valid bid — nobody'; const winBid = winnerSeat === 'A' ? bidSeatA : winnerSeat === 'B' ? bidSeatB : null; return { winnerSeat, reason, validA: va, validB: vb, cost, profit: winBid === null ? 0 : winBid - cost, margin: va.valid && vb.valid ? Math.abs(bidSeatA - bidSeatB) : null }; }

function visibleState(order, capacity, leg, seat) {
  // Exactly what a bot may see: this order, its own capacity, and where the leg stands.
  return { orderIndex: order.index, ordersLeft: ORDERS_PER_LEG - order.index, size: order.size, ceiling: order.ceiling, cost: COST_PER_UNIT * order.size, capacity, leg, seat };
}

function runLeg(orders, botSeatA, botSeatB, seed, leg) {
  const bidA = botSeatA.create(seed, 'A', leg), bidB = botSeatB.create(seed, 'B', leg);
  let capA = START_CAPACITY, capB = START_CAPACITY, scoreA = 0, scoreB = 0;
  const events = orders.map((order) => {
    const rawA = bidA(visibleState(order, capA, leg, 'A'));
    const rawB = bidB(visibleState(order, capB, leg, 'B'));
    const r = resolveOrder(order, rawA, rawB, capA, capB);
    const before = { capA, capB, scoreA, scoreB };
    if (r.winnerSeat === 'A') { capA -= order.size; scoreA += r.profit; }
    if (r.winnerSeat === 'B') { capB -= order.size; scoreB += r.profit; }
    return { leg, index: order.index, size: order.size, ceiling: order.ceiling, cost: r.cost,
      seatA: { bot: botSeatA.id, bid: rawA ?? null, valid: r.validA.valid, bidReason: r.validA.reason },
      seatB: { bot: botSeatB.id, bid: rawB ?? null, valid: r.validB.valid, bidReason: r.validB.reason },
      winnerSeat: r.winnerSeat, winnerBot: r.winnerSeat === 'A' ? botSeatA.id : r.winnerSeat === 'B' ? botSeatB.id : null,
      reason: r.reason, profit: r.profit, margin: r.margin,
      capBefore: before, capAfter: { capA, capB }, scoreAfter: { scoreA, scoreB } };
  });
  return { leg, seatA: botSeatA.id, seatB: botSeatB.id, events, scoreA, scoreB, capLeftA: capA, capLeftB: capB };
}

function runDuel(botA, botB, seed) {
  if (!botA || !botB || botA.id === botB.id) throw new Error('A duel needs two different bots: the same bot cannot sit on both sides.');
  const orders = generateOrders(seed);
  const leg1 = runLeg(orders, botA, botB, seed, 1);   // botA sits in seat A (tie priority)
  const leg2 = runLeg(orders, botB, botA, seed, 2);   // same orders, seats swapped, capacity reset to 24
  const totalA = leg1.scoreA + leg2.scoreB, totalB = leg1.scoreB + leg2.scoreA;
  const log = { app: 'SEALBREAKER', version: 1, seed: String(seed), botA: botA.id, botB: botB.id,
    seatPriority: 'Seat A wins equal bids (fixed)', orders, legs: [leg1, leg2],
    totals: { [botA.id]: totalA, [botB.id]: totalB },
    winner: totalA === totalB ? 'draw' : totalA > totalB ? botA.id : botB.id };
  log.hash = hashDuelLog(log);
  return log;
}

function hashDuelLog(log) {
  const { hash, ...rest } = log;
  const text = JSON.stringify(rest);
  let h1 = 2166136261, h2 = 42424242;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2654435761); }
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).toUpperCase();
}

function flatEvents(log) { return log.legs.flatMap((l) => l.events); }
function runningTotals(log, uptoFlatIndex) {
  // Totals for botA/botB after the first uptoFlatIndex+1 events across both legs.
  let a = 0, b = 0;
  flatEvents(log).slice(0, uptoFlatIndex + 1).forEach((e) => { if (e.winnerBot === log.botA) a += e.profit; else if (e.winnerBot === log.botB) b += e.profit; });
  return { a, b };
}
function whyWonLost(log, event) {
  const name = (id) => id.toUpperCase();
  if (!event.winnerBot) return { headline: 'Nobody took this order', detail: `Seat A: ${event.seatA.bid ?? 'pass'} (${event.seatA.bidReason}). Seat B: ${event.seatB.bid ?? 'pass'} (${event.seatB.bidReason}). Cost was ${event.cost}, ceiling ${event.ceiling}.` };
  const win = event.winnerSeat === 'A' ? event.seatA : event.seatB;
  const lose = event.winnerSeat === 'A' ? event.seatB : event.seatA;
  if (event.reason === 'lower valid bid') return { headline: `${name(event.winnerBot)} won by ${event.margin} point${event.margin === 1 ? '' : 's'}`, detail: `Winning bid ${win.bid} beat ${lose.bid} — lower valid bid takes the order. Profit ${win.bid} − cost ${event.cost} = +${event.profit}; capacity spent ${event.size}. The loser kept its capacity but scored 0 here.` };
  if (event.reason === 'seat priority on tie') return { headline: `Tie at ${win.bid} — seat priority decided`, detail: `Both bids were valid and equal. Fixed rule: Seat A wins equal bids, so ${name(event.winnerBot)} took it for +${event.profit} and spent ${event.size} capacity. In leg 2 the seats swap, so the other bot holds priority.` };
  return { headline: `${name(event.winnerBot)} had the only valid bid`, detail: `Winning bid ${win.bid} (+${event.profit}, capacity −${event.size}). Opponent: ${lose.bid ?? 'pass'} — ${lose.bidReason}. A bid must be an integer above cost ${event.cost}, at or below ceiling ${event.ceiling}, with ${event.size} capacity free.` };
}

function marginAudit(log) {
  // Decompose the final gap order by order: where the duel was actually decided.
  const gap = log.totals[log.botA] - log.totals[log.botB];
  const rows = flatEvents(log).map((e, i) => ({
    flat: i, leg: e.leg, index: e.index,
    swing: e.winnerBot === log.botA ? e.profit : e.winnerBot === log.botB ? -e.profit : 0,
    reason: e.reason, margin: e.margin,
  }));
  const decisive = rows.filter((r) => r.swing !== 0)
    .sort((x, y) => Math.abs(y.swing) - Math.abs(x.swing)).slice(0, 3);
  const byReason = {};
  rows.forEach((r) => { byReason[r.reason] = (byReason[r.reason] || 0) + r.swing; });
  const onePoint = rows.filter((r) => r.margin === 1).length;
  const ties = rows.filter((r) => r.reason === 'seat priority on tie').length;
  const rebuilt = rows.reduce((sum, r) => sum + r.swing, 0);
  return { gap, decisive, byReason, onePoint, ties, rebuilt, consistent: rebuilt === gap };
}

window.SEALBREAKER = Object.assign(window.SEALBREAKER || {}, { ORDERS_PER_LEG, START_CAPACITY, COST_PER_UNIT, seededPrng, hashSeed, generateOrders, validateBid, resolveOrder, runLeg, runDuel, hashDuelLog, flatEvents, runningTotals, whyWonLost, marginAudit });
})();
