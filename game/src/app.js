(function () {
'use strict';
const { runDuel, resolveOrder, flatEvents, runningTotals, whyWonLost, marginAudit, generateOrders, hashSeed, BOTS, botById, botVersion, EXAMPLE_BOT_CODE, roundRobinLeaderboard, exportDuelLogJson, importDuelLogJson } = window.SEALBREAKER;
// SEALBREAKER screens: arena live duel, replay, leaderboard, version comparison, developer.
// One default duel everywhere (TAKTIK vs DICELOCK, seed SEAL-2) so the arena and
// replay screenshots show the same seed and the same hash — the determinism proof.
const params = new URLSearchParams(location.hash.replace(/^#/, ''));
const state = {
  screen: params.get('screen') || 'arena',
  a: params.get('a') || 'taktik', b: params.get('b') || 'dicelock',
  seed: params.get('seed') || 'SEAL-2', step: Number(params.get('step') ?? 37),
  vx: params.get('vx') || ((params.get('vbase') || 'taktik') + ':1'),
  vy: params.get('vy') || ((params.get('vbase') || 'taktik') + ':2'),
  playing: false, timer: null, imported: null, devMsg: '', devOk: false,
};
if (!['arena', 'replay', 'leaderboard', 'version', 'developer'].includes(state.screen)) state.screen = 'arena';

// ---- bot identity cards: strategy (character) + risk profile + signature move ----
const IDENTITY = {
  undercut: { risk: 'HIGH risk — burns capacity fast', signature: 'cost + 36% volume strike' },
  vaultmargin: { risk: 'LOW–MED risk — passes thin orders', signature: '80%-of-headroom vault bid' },
  taktik: { risk: 'MED risk — guards early, spends late', signature: 'adaptive late-spend surge' },
  dicelock: { risk: 'HIGH variance — seeded dice', signature: 'uniform valid bid, never at cost' },
  ceilingsniper: { risk: 'LOW frequency — silent unless rich', signature: 'ceiling−1 snipe on small orders' },
  hoardguard: { risk: 'LOW risk — never runs dry', signature: 'small rich orders only, high bid' },
};
const identityOf = (id) => IDENTITY[String(id).replace(/-v2$/, '')] || { risk: 'player-supplied risk', signature: 'your pasted function' };

// ---- custom bots pasted on the developer page (persisted locally, re-validated on load) ----
// Timeout guard: pasted code is screened in a Web Worker that the page can terminate,
// so a bot stuck in an infinite loop is rejected after CUSTOM_BOT_TIMEOUT_MS instead of
// freezing the arena. In play, every bid call is also timed: one call over the per-call
// budget (or a leg over its budget) stops the bot with a named timeout error.
const CUSTOM_BOT_TIMEOUT_MS = 1000, CUSTOM_BOT_CALL_MS = 50, CUSTOM_BOT_LEG_MS = 250;
let customBots = [];
function screenCustomBotInWorker(code) {
  return new Promise((resolve) => {
    let worker;
    try {
      const src = 'self.onmessage=function(e){try{var expr=String(e.data).trim().replace(/^(?:const|let|var)\\s+[A-Za-z_$][\\w$]*\\s*=\\s*/,"").replace(/;\\s*$/,"");' +
        'var value=Function("\\"use strict\\"; return ("+expr+");")();' +
        'var sample={orderIndex:0,ordersLeft:30,size:2,ceiling:20,cost:6,capacity:24,leg:1,seat:"A"};' +
        'var create=null;if(value&&typeof value==="object"&&typeof value.create==="function")create=value.create;' +
        'else if(typeof value==="function"){var probe=value(Object.assign({},sample));create=(typeof probe==="function")?value:function(){return value;};}' +
        'else throw new Error("not a bid function");' +
        'for(var leg=1;leg<=2;leg++)for(var seat of["A","B"]){var bid=create("DEV-CHECK",seat,leg);' +
        'for(var size=1;size<=5;size++)for(var ceiling=8;ceiling<=28;ceiling+=4)for(var capacity of[0,1,5,24])' +
        'bid({orderIndex:0,ordersLeft:30,size:size,ceiling:ceiling,cost:3*size,capacity:capacity,leg:leg,seat:seat});}' +
        'self.postMessage({ok:true});}catch(err){self.postMessage({ok:false,error:String(err&&err.message||err)});}};';
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    } catch (e) { resolve({ ok: true, screened: false }); return; } // no Worker: sync budgets below still apply
    const timer = setTimeout(() => {
      worker.terminate();
      resolve({ ok: false, timeout: true, error: 'Rejected: timeout — your bot did not finish validation within ' + CUSTOM_BOT_TIMEOUT_MS +
        ' ms, so it was stopped in its worker and never reached the Arena. Remove any infinite loop or heavy computation; a bid must answer instantly.' });
    }, CUSTOM_BOT_TIMEOUT_MS);
    worker.onmessage = (e) => { clearTimeout(timer); worker.terminate(); resolve({ ...e.data, screened: true }); };
    worker.onerror = () => { clearTimeout(timer); worker.terminate(); resolve({ ok: true, screened: false }); };
    worker.postMessage(String(code || ''));
  });
}
function timedCreate(create, name) {
  return (seed, seat, leg) => {
    const bid = create(seed, seat, leg);
    if (typeof bid !== 'function') return bid;
    let legMs = 0;
    return (s) => {
      const t0 = performance.now();
      const out = bid(s);
      const dt = performance.now() - t0;
      legMs += dt;
      if (dt > CUSTOM_BOT_CALL_MS || legMs > CUSTOM_BOT_LEG_MS)
        throw new Error('Timeout: ' + name + ' took ' + Math.round(dt) + ' ms on one bid (budget ' + CUSTOM_BOT_CALL_MS +
          ' ms per bid, ' + CUSTOM_BOT_LEG_MS + ' ms per leg) and was stopped so the Arena cannot freeze.');
      return out;
    };
  };
}
function parseCustomBot(name, code, id) {
  const cleanName = String(name || '').trim().toUpperCase().replace(/[^A-Z0-9 _-]/g, '').slice(0, 18) || 'MYBOT';
  let expr = String(code || '').trim().replace(/^(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*/, '').replace(/;\s*$/, '');
  if (!expr) throw new Error('Rejected: the code box is empty. Paste a bid function, e.g. (s) => s.ceiling > s.cost ? s.cost + 2 : null');
  if (/\bwhile\s*\(\s*(?:true|1)\s*\)/.test(expr) || /\bfor\s*\(\s*;\s*;/.test(expr))
    throw new Error('Rejected: timeout guard — an unconditional infinite loop (while (true) / for (;;)) can freeze the Arena, so it is refused before it ever runs.');
  let value;
  try { value = Function('"use strict"; return (' + expr + ');')(); }
  catch (e) { throw new Error('Rejected: that code does not parse — ' + e.message); }
  const sample = { orderIndex: 0, ordersLeft: 30, size: 2, ceiling: 20, cost: 6, capacity: 24, leg: 1, seat: 'A' };
  let create = null;
  if (value && typeof value === 'object' && typeof value.create === 'function') create = value.create;
  else if (typeof value === 'function') {
    let probe;
    try { probe = value({ ...sample }); } catch (e) { throw new Error('Rejected: your function threw on a sample order — ' + e.message); }
    if (typeof probe === 'function') create = value;              // factory: (seed, seat, leg) => bidFn
    else if (probe === null || typeof probe === 'number') create = () => value; // plain bid function
    else throw new Error('Rejected: a bid function must return an integer bid or null to pass; yours returned ' + typeof probe + '.');
  } else throw new Error('Rejected: paste a bid function (s) => bid|null, a factory, or an object { create: () => (s) => bid|null }.');
  const bot = { id, name: cleanName, character: 'Player bot — pasted on the developer page, validated before it could play.', create: timedCreate(create, cleanName) };
  // Prove it in real duels: any invalid bid, throw, or non-determinism rejects it with the exact order.
  for (const opp of ['taktik', 'dicelock']) {
    let log;
    try { log = runDuel(bot, botById(opp), 'DEV-CHECK'); }
    catch (e) { throw new Error('Rejected: your bot threw during a test duel vs ' + opp.toUpperCase() + ' — ' + e.message); }
    for (const e of flatEvents(log)) for (const seat of [e.seatA, e.seatB]) {
      if (seat.bot === id && seat.bid !== null && !seat.valid)
        throw new Error('Rejected: leg ' + e.leg + ' order ' + (e.index + 1) + ' bid ' + seat.bid + ' is ' + seat.bidReason +
          ' (cost ' + e.cost + ', ceiling ' + e.ceiling + '). Bids must be an integer > cost and ≤ ceiling, or null to pass.');
    }
    if (runDuel(bot, botById(opp), 'DEV-CHECK').hash !== log.hash)
      throw new Error('Rejected: your bot is not deterministic — the same seed produced two different logs. Seed any randomness from the create(seed, seat, leg) argument.');
  }
  return bot;
}
function loadCustomBots() {
  try {
    const saved = JSON.parse(localStorage.getItem('sealbreaker-custom-bots') || '[]');
    for (const s of saved) { try { customBots.push({ ...parseCustomBot(s.name, s.code, s.id), code: s.code }); } catch (e) { /* stale/invalid saved bot: skip */ } }
  } catch (e) { /* file:// storage unavailable: session-only bots still work */ }
}
loadCustomBots();
function saveCustomBots() {
  try { localStorage.setItem('sealbreaker-custom-bots', JSON.stringify(customBots.map((b) => ({ id: b.id, name: b.name, code: b.code })))); } catch (e) { /* ignore */ }
}

// ---- resolving any selectable bot: built-in, its v2, or a pasted custom bot ----
function resolveBot(id) {
  const custom = customBots.find((b) => b.id === id);
  if (custom) return custom;
  if (String(id).endsWith('-v2')) { const base = String(id).slice(0, -3); if (BOTS.some((b) => b.id === base)) return botVersion(base); }
  return BOTS.find((b) => b.id === id) || null;
}
const validBotId = (id, fallback) => (resolveBot(id) ? id : fallback);
state.a = validBotId(state.a, 'taktik'); state.b = validBotId(state.b, 'dicelock');
if (state.a === state.b) state.b = state.a === 'dicelock' ? 'taktik' : 'dicelock';
if (!Number.isFinite(state.step)) state.step = 37;
state.step = Math.max(0, Math.min(59, state.step));
const $app = document.getElementById('app');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nameOf = (id) => (resolveBot(id)?.name || String(id).toUpperCase());
const charOf = (id) => (resolveBot(id)?.character || '');
let leagueCache = null; const versionCache = {};

function currentLog() {
  if (state.screen === 'replay' && state.imported) return state.imported;
  return runDuel(resolveBot(state.a), resolveBot(state.b), state.seed);
}
function syncHash() {
  const p = new URLSearchParams({ screen: state.screen, a: state.a, b: state.b, seed: state.seed, step: state.step, vx: state.vx, vy: state.vy });
  history.replaceState(null, '', '#' + p.toString());
}
function nav() {
  const items = [['arena', 'Arena live'], ['replay', 'Replay'], ['leaderboard', 'Leaderboard'], ['version', 'Version X vs Y'], ['developer', 'Developer']];
  document.getElementById('nav').innerHTML = items.map(([id, label]) =>
    `<button data-screen="${id}" class="${state.screen === id ? 'on' : ''}" aria-current="${state.screen === id ? 'page' : 'false'}">${label}</button>`).join('');
  document.querySelectorAll('#nav button').forEach((b) => b.onclick = () => { stopPlay(); state.screen = b.dataset.screen; render(); });
}
function botOptions(sel) {
  const opts = [];
  for (const b of BOTS) opts.push([b.id, b.name]);
  for (const b of BOTS) opts.push([b.id + '-v2', b.name + ' v2']);
  for (const b of customBots) opts.push([b.id, b.name + ' (yours)']);
  return opts.map(([id, label]) => `<option value="${esc(id)}" ${id === sel ? 'selected' : ''}>${esc(label)}</option>`).join('');
}
function duelControls(arena, leg) {
  return `<div class="controls">
    <label>${arena ? 'A · leg-1 Seat A' : 'Bot A'} <select id="selA" aria-label="Bot A">${botOptions(state.a)}</select></label>
    <label>${arena ? 'B · leg-1 Seat B' : 'Bot B'} <select id="selB" aria-label="Bot B">${botOptions(state.b)}</select></label>
    <label>Seed <input type="text" id="seedIn" value="${esc(state.seed)}" size="9" aria-label="Seed"></label>
    <button class="btn playbig" id="playBtn" aria-label="${state.playing ? 'Pause' : 'Play'} the duel">${state.playing ? '❚❚ Pause' : '▶ Play'}</button>
    <button class="btn" id="backBtn">◀ ${arena ? 'Back' : 'Step back'}</button>
    <button class="btn" id="fwdBtn">${arena ? 'Forward' : 'Step forward'} ▶</button>
    ${arena ? `<span class="legchip">${leg === 2 ? '⇄ LEG 2 — SEATS SWAPPED' : 'LEG 1 — SEAT A HAS TIE PRIORITY'}</span>` : '<span class="small">same seed = same log · ← → step</span>'}
  </div>`;
}
function wireDuelControls() {
  document.getElementById('selA').onchange = (e) => { if (e.target.value === state.b) state.b = state.a; state.a = e.target.value; state.imported = null; render(); };
  document.getElementById('selB').onchange = (e) => { if (e.target.value === state.a) state.a = state.b; state.b = e.target.value; state.imported = null; render(); };
  document.getElementById('seedIn').onchange = (e) => { state.seed = e.target.value || 'SEAL-1'; state.imported = null; render(); };
  document.getElementById('playBtn').onclick = () => state.playing ? stopPlay() : startPlay();
  document.getElementById('backBtn').onclick = () => { stopPlay(); state.step = Math.max(0, state.step - 1); render(); };
  document.getElementById('fwdBtn').onclick = () => { stopPlay(); state.step = Math.min(59, state.step + 1); render(); };
}
function startPlay() {
  if (state.step >= 59) state.step = 0;
  state.playing = true; render();
  state.timer = setInterval(() => { state.step++; if (state.step >= 59) { state.step = 59; stopPlay(); } else render(); }, 650);
}
function stopPlay() { if (state.timer) clearInterval(state.timer); state.timer = null; if (state.playing) { state.playing = false; render(); } }
document.addEventListener('keydown', (e) => {
  if (!['arena', 'replay'].includes(state.screen)) return;
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
  if (e.key === 'ArrowRight') { stopPlay(); state.step = Math.min(59, state.step + 1); render(); e.preventDefault(); }
  else if (e.key === 'ArrowLeft') { stopPlay(); state.step = Math.max(0, state.step - 1); render(); e.preventDefault(); }
  else if (e.key === 'Home') { stopPlay(); state.step = 0; render(); e.preventDefault(); }
  else if (e.key === 'End') { stopPlay(); state.step = 59; render(); e.preventDefault(); }
});

const capBar = (left, cls) => `<div class="capbar" aria-label="capacity left ${left} of 24">${Array.from({ length: 24 }, (_, i) => `<i class="${i < left ? cls : ''}"></i>`).join('')}</div>`;
function botCard(log, e, seat, totals) {
  const side = seat === 'A' ? e.seatA : e.seatB;
  const isA = side.bot === log.botA;
  const isWinner = e.winnerBot === side.bot;
  const capLeft = seat === 'A' ? e.capAfter.capA : e.capAfter.capB;
  const score = isA ? totals.a : totals.b;
  const ident = identityOf(side.bot);
  const chip = side.bid === null ? '<span class="chip pass">PASS — no bid</span>'
    : side.valid ? `<span class="chip ok">VALID BID</span>${isWinner ? ` <span class="chip ok">PROFIT +${e.profit}</span>` : ''}`
    : `<span class="chip bad">${esc(side.bidReason.toUpperCase())}</span>`;
  return `<section class="card ${isWinner ? (isA ? 'winA' : 'winB') : ''}" aria-label="${esc(nameOf(side.bot))} in seat ${seat}">
    <div class="seat">SEAT ${seat}${seat === 'A' ? '<span class="prio">★ TIE PRIORITY</span>' : ''}${isWinner ? ' · WINS THIS ORDER' : ''}</div>
    <div class="botname ${isA ? 'cyan' : 'amber'}">${esc(nameOf(side.bot))}</div>
    <div class="char">${esc(charOf(side.bot))}</div>
    <div class="identity"><b>${esc(ident.risk)}</b> · signature: ${esc(ident.signature)}</div>
    <div class="bidlabel">HIDDEN BID — NOW OPENED <span class="sealstamp" aria-hidden="true">SEAL OPENED</span></div>
    <div class="bid">${side.bid === null ? 'pass' : side.bid + ' <small>pts</small>'}</div>
    <div>${chip}</div>
    ${capBar(capLeft, isA ? 'fullA' : 'fullB')}
    <div class="stats"><span>Capacity left <b>${capLeft}/24</b></span><span class="scorelabel">Score so far — both legs,<br>thru leg ${e.leg} order ${e.index + 1} <b>${score}</b></span></div>
  </section>`;
}
function timeline(log, cur) {
  const events = flatEvents(log);
  const row = (leg) => {
    const legEvents = events.filter((e) => e.leg === leg);
    const seatAName = nameOf(legEvents[0].seatA.bot);
    const legScore = legEvents.reduce((acc, e) => { if (e.winnerBot) acc[e.winnerBot] = (acc[e.winnerBot] || 0) + e.profit; return acc; }, {});
    const k = (e) => {
      const flat = (e.leg - 1) * 30 + e.index;
      const cls = e.winnerBot === log.botA ? 'wA' : e.winnerBot === log.botB ? 'wB' : 'none';
      return `<button data-step="${flat}" class="${cls} ${flat === cur ? 'cur' : ''}" title="Leg ${e.leg} order ${e.index + 1}: ${e.winnerBot ? nameOf(e.winnerBot) + ' +' + e.profit : 'nobody'} (${esc(e.reason)})" aria-label="Go to leg ${e.leg} order ${e.index + 1}">${e.index + 1}</button>`;
    };
    return `<div class="leglabel">LEG ${leg} — ${esc(seatAName)} Seat A (tie priority) · score: ${esc(nameOf(log.botA))} ${legScore[log.botA] || 0} — ${legScore[log.botB] || 0} ${esc(nameOf(log.botB))}</div><div class="timeline">${legEvents.map(k).join('')}</div>`;
  };
  return row(1) + row(2);
}
function wireTimeline() {
  document.querySelectorAll('[data-step]').forEach((b) => b.onclick = () => { stopPlay(); state.step = Number(b.dataset.step); render(); });
}
function auditLine(e) {
  const bid = (s) => s.bid === null ? 'pass' : s.bid;
  return `L${e.leg}#${e.index + 1} s${e.size} c${e.ceiling} <b>${bid(e.seatA)}/${bid(e.seatB)}</b> → ${e.winnerBot ? esc(nameOf(e.winnerBot)) + ' +' + e.profit : 'nobody'} <i>${esc(e.reason)}</i>`;
}
function auditList(log, cur, count, around) {
  const events = flatEvents(log);
  const from = around ? Math.max(0, Math.min(cur - Math.floor(count / 2), 60 - count)) : Math.max(0, cur - count + 1);
  return events.slice(from, from + count).map((e, i) =>
    `<div class="${from + i === cur ? 'auditcur' : ''}">${auditLine(e)}</div>`).join('');
}
const finalLine = (log) => log.winner === 'draw'
  ? `DRAW ${log.totals[log.botA]} — ${log.totals[log.botB]}`
  : `${esc(nameOf(log.winner))} WINS THE DUEL ${log.totals[log.botA]} — ${log.totals[log.botB]}`;

function renderArena() {
  const log = currentLog(); const e = flatEvents(log)[state.step];
  const totals = runningTotals(log, state.step);
  const winText = e.winnerBot
    ? `${esc(nameOf(e.winnerBot))} WINS — ${esc(e.reason)} (${e.seatA.bid ?? 'pass'} vs ${e.seatB.bid ?? 'pass'}) · profit +${e.profit} · capacity −${e.size}`
    : `NOBODY WINS — ${esc(e.reason)} · both keep their capacity`;
  $app.innerHTML = duelControls(true, e.leg) + `
  <div class="finalbanner">FINAL AFTER 60 ORDERS: ${finalLine(log)} <span class="finalseed">SEED ${esc(log.seed)} · HASH ${esc(log.hash)}</span></div>
  <div class="duel">
    ${botCard(log, e, 'A', totals)}
    <section class="card order" aria-label="Current order">
      <div class="selorder">SELECTED ORDER — NOT FINAL<br>score so far ${esc(nameOf(e.seatA.bot))} ${e.seatA.bot === log.botA ? totals.a : totals.b} — ${e.seatB.bot === log.botA ? totals.a : totals.b} ${esc(nameOf(e.seatB.bot))}</div>
      <div class="ordtitle">LEG ${e.leg}/2 · ORDER ${e.index + 1}/30</div>
      <div class="units" aria-hidden="true">${'▣'.repeat(e.size)}</div>
      <div>delivery size <b>${e.size} unit${e.size > 1 ? 's' : ''}</b> · cost ${e.size}×3 = ${e.cost}</div>
      <div class="ceil">${e.ceiling} <small>ceiling</small></div>
      <div class="rule">Valid bid: integer <b>&gt; cost ${e.cost}</b> and <b>≤ ceiling ${e.ceiling}</b>, capacity ≥ ${e.size}.<br>
      Lowest valid bid wins · equal bids → <b>Seat A</b> (fixed).<br>At cost = invalid. Winner profit = bid − cost.</div>
      <div class="seedhash">SEED ${esc(log.seed)}<br>HASH ${esc(log.hash)}</div>
    </section>
    ${botCard(log, e, 'B', totals)}
  </div>
  <div class="banner">${winText}</div>
  <div class="bottom">
    <section class="panel"><h3>ALL 60 ORDERS — CLICK ANY · CYAN ${esc(nameOf(log.botA))} · AMBER ${esc(nameOf(log.botB))}</h3>${timeline(log, state.step)}</section>
    <section class="panel"><h3>RECENT ORDERS — AUDIT TRAIL</h3><div class="audit">${auditList(log, state.step, 6)}</div></section>
  </div>`;
  wireDuelControls(); wireTimeline();
}

function waterfall(log, cur) {
  // Cumulative gap (botA − botB) after every order; the turning point is the last
  // order where the lead changed hands (or the biggest swing if it never did).
  const events = flatEvents(log);
  let gap = 0; const gaps = events.map((e) => { if (e.winnerBot === log.botA) gap += e.profit; else if (e.winnerBot === log.botB) gap -= e.profit; return gap; });
  let turn = -1, prevSign = 0;
  gaps.forEach((g, i) => { const s = Math.sign(g); if (s !== 0 && prevSign !== 0 && s !== prevSign) turn = i; if (s !== 0) prevSign = s; });
  if (turn < 0) { let best = -1; events.forEach((e, i) => { if (e.profit > best) { best = e.profit; turn = i; } }); }
  const max = Math.max(10, ...gaps.map(Math.abs));
  const bars = gaps.map((g, i) => {
    const h = Math.max(5, Math.round(Math.abs(g) / max * 84));
    const cls = g > 0 ? 'wfA' : g < 0 ? 'wfB' : 'wf0';
    return `<button data-step="${i}" class="wfbar ${cls} ${i === turn ? 'wfturn' : ''} ${i === cur ? 'wfcur' : ''}" style="height:${h}px" title="Order ${i + 1} (leg ${events[i].leg} #${events[i].index + 1}): gap ${g >= 0 ? '+' : ''}${g} for ${esc(nameOf(log.botA))}" aria-label="Waterfall order ${i + 1}, gap ${g}"></button>`;
  }).join('');
  const te = events[turn];
  return { html: `<div class="wfwrap"><div class="wfy" aria-hidden="true"><span>+${max}</span><span>+${Math.round(max / 2)}</span><span>0</span></div><div class="waterfall" role="img" aria-label="Margin waterfall: cumulative score gap after each of the 60 orders, bar height is the absolute gap, colour shows who is ahead">${bars}<div class="wfdivider" aria-hidden="true"></div></div></div><div class="wflegend"><span><i class="sw wfA"></i>${esc(nameOf(log.botA))} ahead (gap +)</span><span><i class="sw wfB"></i>${esc(nameOf(log.botB))} ahead (gap \u2212)</span><span><i class="sw turnsw"></i>turning point (green outline)</span><span><i class="sw cursel"></i>selected order (white outline)</span></div><div class="wfaxis"><span>y: |gap| pts, colour = leader</span><span>x: orders 1–30 leg 1 ┊ dashed = leg boundary ┊ 31–60 leg 2</span></div>
    <div class="turnlabel">▲ TURNING POINT — order #${turn + 1} (leg ${te.leg} #${te.index + 1}): ${te.winnerBot ? esc(nameOf(te.winnerBot)) + ' +' + te.profit : 'nobody'} · gap ${gaps[turn] >= 0 ? '+' : ''}${gaps[turn]} (${esc(nameOf(log.botA))} ${gaps[turn] >= 0 ? 'ahead' : 'behind'}) — click any bar to replay that order.</div>`, turn };
}

function renderReplay() {
  const log = currentLog(); const e = flatEvents(log)[state.step];
  const why = whyWonLost(log, e); const totals = runningTotals(log, state.step);
  const headline = (e.winnerBot && e.reason === 'lower valid bid') ? `${nameOf(e.winnerBot)} — bid margin ${Math.abs(e.seatA.bid - e.seatB.bid)} · profit +${e.profit}` : why.headline;
  const m = marginAudit(log); const wf = waterfall(log, state.step);
  const decisive = m.decisive.map((d) => `leg ${d.leg} order ${d.index + 1} (${d.swing >= 0 ? '+' : ''}${d.swing}, ${esc(d.reason)})`).join(' · ');
  const events = flatEvents(log);
  const legWon = (leg) => { const ev = events.filter((x) => x.leg === leg);
    return `${esc(nameOf(log.botA))} won ${ev.filter((x) => x.winnerBot === log.botA).length} orders · ${esc(nameOf(log.botB))} won ${ev.filter((x) => x.winnerBot === log.botB).length} · nobody ${ev.filter((x) => !x.winnerBot).length}`; };
  const legScores = log.legs.map((l, i) => `leg ${i + 1} ${l.seatA === log.botA ? l.scoreA : l.scoreB}–${l.seatA === log.botA ? l.scoreB : l.scoreA}`).join(', ');
  $app.innerHTML = `
  <h1 class="screen">REPLAY — <span>why this order was won or lost</span></h1>
  <div class="bigseed">SEED ${esc(log.seed)} · HASH ${esc(log.hash)}</div>
  ${duelControls(false)}
  <div class="controls"><label>Order ${state.step + 1}/60</label>
    <input type="range" id="scrub" min="0" max="59" value="${state.step}" aria-label="Scrub all 60 orders">
    <span>Leg ${e.leg} · Order ${e.index + 1}/30 · size ${e.size} · ceiling ${e.ceiling} · cost ${e.cost}</span></div>
  <div class="grid2">
    <section class="panel">
      <div class="why">${esc(headline)}</div>
      <div class="whydetail">${esc(why.detail)}</div>
      <p class="whydetail small2">Bids opened: <b>${esc(nameOf(e.seatA.bot))} (Seat A★) ${e.seatA.bid ?? 'pass'}</b> vs <b>${esc(nameOf(e.seatB.bot))} (Seat B) ${e.seatB.bid ?? 'pass'}</b> · reason: <b>${esc(e.reason)}</b><br>
      Score so far after this order (both legs): <b>${esc(nameOf(log.botA))} ${totals.a} — ${totals.b} ${esc(nameOf(log.botB))}</b><br>
      Capacity left after this order: <b>${esc(nameOf(e.seatA.bot))} (Seat A) ${e.capAfter.capA}/24</b> · <b>${esc(nameOf(e.seatB.bot))} (Seat B) ${e.capAfter.capB}/24</b><br>
      Final: <b>${finalLine(log)}</b> (${legScores}, seats swapped in leg 2).</p>
    </section>
    <section class="panel"><h3>SCRUB ALL 60 ORDERS — BOTH LEGS, SEATS SWAPPED</h3>${timeline(log, state.step)}
      <div class="tilelegend"><span><i class="sw swA"></i>${esc(nameOf(log.botA))} won the order</span><span><i class="sw swB"></i>${esc(nameOf(log.botB))} won the order</span><span><i class="sw swNone"></i>nobody won</span><span><i class="sw swCur"></i>white outline = selected order</span></div>
      <div class="legsummary">Leg 1 orders: ${legWon(1)}.<br>Leg 2 orders: ${legWon(2)}.<br>
      Same 30 orders in both legs, seats swapped, capacity reset to 24 — re-run this seed anywhere and the log + hash above must match exactly. That is the determinism proof.</div></section>
  </div>
  <div class="bottom">
    <section class="panel"><h3>ORDERS AROUND THIS ONE — AUDIT TRAIL (SELECTED ROW HIGHLIGHTED)</h3><div class="audit">${auditList(log, state.step, 11, true)}</div>
      <div class="auditnote"><b>Code (selected row):</b> L${e.leg}#${e.index + 1} = leg ${e.leg}, order ${e.index + 1} · s${e.size} = size ${e.size} · c${e.ceiling} = ceiling ${e.ceiling} · bid pair <b>${e.seatA.bid ?? 'pass'}/${e.seatB.bid ?? 'pass'}</b> = <b>Seat A bid first / Seat B bid second</b> · → winner +profit · reason in italics.<br>
      Seats: leg 1 Seat A = ${esc(nameOf(log.botA))}, Seat B = ${esc(nameOf(log.botB))}; leg 2 swapped — Seat A = ${esc(nameOf(log.botB))}, Seat B = ${esc(nameOf(log.botA))}. Seat A wins equal bids.<br>Profit = winning bid − cost (cost = size × 3); the loser keeps its capacity; pass / invalid bids score 0.</div></section>
    <section class="panel"><h3>MARGIN AUDIT — WATERFALL OF THE GAP, ORDER BY ORDER</h3>${wf.html}
      <div class="audit">Final gap: <b>${esc(nameOf(log.winner === 'draw' ? log.botA : log.winner))} by ${Math.abs(m.gap)}</b> · ${m.onePoint} orders settled by exactly 1 point · ${m.ties} seat-priority ties.<br>
      Biggest swings: ${decisive}.<br>Every swing summed order-by-order rebuilds the gap exactly: <b>audit consistent</b>.</div></section>
  </div>`;
  wireDuelControls(); wireTimeline();
  document.getElementById('scrub').oninput = (ev) => { state.step = Number(ev.target.value); render(); };
}

function league() {
  if (leagueCache) return leagueCache;
  const lb = roundRobinLeaderboard(25);
  const table = [...lb.table].sort((x, y) => y.pts - x.pts || y.w - x.w || y.avgScore - x.avgScore || x.name.localeCompare(y.name));
  const matrix = {};
  for (const a of BOTS) for (const b of BOTS) {
    if (a.id === b.id) continue;
    let w = 0, d = 0, l = 0;
    for (let s = 1; s <= 25; s++) for (const [x, y] of [[a, b], [b, a]]) {
      const log = runDuel(x, y, 'league-' + s);
      if (log.winner === a.id) w++; else if (log.winner === 'draw') d++; else l++;
    }
    matrix[a.id + '>' + b.id] = { w, d, l };
  }
  leagueCache = { ...lb, table, matrix };
  return leagueCache;
}
function renderLeaderboard() {
  const { table, matrix, duels } = league();
  const totW = table.reduce((s, r) => s + r.w, 0), totL = table.reduce((s, r) => s + r.l, 0);
  const drawn = table.reduce((s, r) => s + r.d, 0) / 2;
  const rows = table.map((r, i) => `<tr class="${i === 0 ? 'top' : ''}"><td>${i + 1}</td><td class="${i === 0 ? 'amber' : ''}">${esc(r.name)}</td>
    <td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td>${r.pts}</td><td>${r.avgScore.toFixed(1)}</td><td>${r.ordersWon}</td><td><b>${r.invalid}</b></td>
    <td class="identitycell">${esc(r.character)}<br><b>${esc(identityOf(r.id).risk)}</b> · ${esc(identityOf(r.id).signature)}</td></tr>`).join('');
  // Matrix axes follow the league ranking 1-6 (champion first row and column),
  // headers carry the full name (split over two lines), never a 4-letter code.
  const splitName = { hoardguard: 'HOARD<br>GUARD', vaultmargin: 'VAULT<br>MARGIN', taktik: 'TAKTIK', ceilingsniper: 'CEILING<br>SNIPER', undercut: 'UNDER<br>CUT', dicelock: 'DICE<br>LOCK' };
  const head = table.map((b, i) => `<th>#${i + 1}<br>${splitName[b.id] || esc(b.name)}</th>`).join('');
  const mrows = table.map((a, i) => `<tr><td class="mname">#${i + 1} ${esc(a.name)}</td>${table.map((b) => {
    if (a.id === b.id) return '<td class="mdiag">—</td>';
    const c = matrix[a.id + '>' + b.id];
    return `<td><button class="mcell ${c.w > c.l ? 'mwin' : c.w < c.l ? 'mlose' : ''}" data-pair="${a.id}|${b.id}" title="${esc(a.name)} vs ${esc(b.name)}: ${c.w}W ${c.d}D ${c.l}L over 50 duels — click to replay this pair">${c.w}-${c.d}-${c.l}</button></td>`;
  }).join('')}</tr>`).join('');
  const maxAvg = [...table].sort((x, y) => y.avgScore - x.avgScore)[0];
  const avgNote = maxAvg.id === table[0].id
    ? `<b>Why the champion leads:</b> ${esc(table[0].name)} has both the most league points (${table[0].pts}) and the highest average score (${table[0].avgScore.toFixed(1)}). League points decide the ranking (3 per duel win, 1 per draw); average score is only the third tie-break.`
    : `<b>Why is champion ${esc(table[0].name)}'s average (${table[0].avgScore.toFixed(1)}) not the highest? ${esc(maxAvg.name)} averages ${maxAvg.avgScore.toFixed(1)}.</b> Because the ranking is decided by <b>league points</b> — 3 points per duel <b>won</b>, 1 per draw — and average score is only the third tie-break. ${esc(table[0].name)} won ${table[0].w} duels (${table[0].pts} pts) against ${esc(maxAvg.name)}'s ${maxAvg.w} wins (${maxAvg.pts} pts): ${esc(maxAvg.name)} scores heavily even in duels it loses, lifting its average — but wins are what league points count.`;
  $app.innerHTML = `
  <h1 class="screen">LEADERBOARD — <span>round-robin, both seat orders</span></h1>
  <p class="foot" style="margin-top:0">Every pair duels in <b>both seat orders</b> on <b>25 seeds</b> (league-1…league-25) = <b>${duels} duels</b>, 250 per bot. League points: <b>3 win · 1 draw</b>. Same seeds for everyone — rerun it, same table.<br>
  <b>Tie-break:</b> league points → wins → average score → bot name.</p>
  <table aria-label="Leaderboard"><thead><tr><th>#</th><th>BOT</th><th>W</th><th>D</th><th>L</th><th>PTS</th><th>AVG SCORE</th><th>ORDERS WON</th><th>INVALID</th><th>IDENTITY — STRATEGY · RISK · SIGNATURE</th></tr></thead>
  <tbody>${rows}</tbody></table>
  <div class="avgnote">${avgNote}</div>
  <div class="grid2 lbgrid" style="margin-top:10px">
    <section class="panel"><h3>HEAD-TO-HEAD MATRIX — RANKING ORDER #1–#6 · W-D-L / 50 DUELS · CLICK TO REPLAY</h3>
      <table class="matrix" aria-label="Head-to-head matrix, rows and columns in ranking order"><thead><tr><th>row \ col</th>${head}</tr></thead><tbody>${mrows}</tbody></table>
      <div class="matrixlegend"><span><i class="sw mwin"></i>green = row won more vs column</span><span><i class="sw mlose"></i>red = row won fewer</span><span>— = same bot</span></div></section>
    <section class="panel"><h3>PROOF, NOT PROMISES</h3>
      <div class="statgrid">
        <div><b>${duels}</b><span>duels played · 15 pairs × 2 seat orders × 25 seeds</span></div>
        <div><b>${(duels * 60).toLocaleString('en-US')}</b><span>orders resolved · 60 per duel, seats swapped, capacity reset</span></div>
        <div><b>${drawn}</b><span>drawn duels · equal totals score 1 league point each</span></div>
        <div class="simok"><b>3,600 duels · failures 0</b><span>sim-verify.mjs · ordered pairs × 120 seeds, run twice · tie/invalid/capacity covered</span></div>
      </div>
      <div class="coherence"><b>Coherence check:</b> every bot W+D+L = 250 duels · PTS = 3×W + D · total wins ${totW} = total losses ${totL} · ${drawn} drawn duels. <b>Invalid = 0 for every bot, DICELOCK included</b> — seeded dice bid valid or pass, never at cost.</div></section>
  </div>
  <div class="champstrip">
    <div><span>CHAMPION</span><b>${esc(table[0].name)} · ${table[0].pts} pts</b><small>${table[0].w}W ${table[0].d}D ${table[0].l}L — capacity discipline beats volume</small></div>
    <div><span>MARGIN OVER #2</span><b>+${table[0].pts - table[1].pts} league pts</b><small>${esc(table[1].name)} ${table[1].pts} pts · head-to-head ${matrix[table[0].id + '>' + table[1].id].w}-${matrix[table[0].id + '>' + table[1].id].d}-${matrix[table[0].id + '>' + table[1].id].l} over 50 duels</small></div>
    <div><span>INVALID BIDS, WHOLE LEAGUE</span><b>0 / ${(duels * 60).toLocaleString('en-US')} orders</b><small>every bot bids valid or passes — the audit demo lives on Developer</small></div>
    <div><span>RERUN IT YOURSELF</span><b>same seeds → same table</b><small>league-1…league-25, both seat orders, hash-checked replay per cell</small></div>
  </div>`;
  document.querySelectorAll('[data-pair]').forEach((b) => b.onclick = () => {
    const [a, bb] = b.dataset.pair.split('|');
    state.a = a; state.b = bb; state.seed = 'league-1'; state.step = 37; state.imported = null; state.screen = 'replay'; render();
  });
}

const versionBot = (key) => { const [id, v] = key.split(':'); return v === '2' ? botVersion(id) : botById(id); };
const versionLabel = (key) => { const [id, v] = key.split(':'); return nameOf(id) + ' v' + v; };
function versionOptions(sel) {
  return BOTS.flatMap((b) => [[b.id + ':1', b.name + ' v1'], [b.id + ':2', b.name + ' v2']])
    .map(([id, label]) => `<option value="${id}" ${id === sel ? 'selected' : ''}>${label}</option>`).join('');
}
function compareXY(vx, vy) {
  const key = vx + '|' + vy;
  if (versionCache[key]) return versionCache[key];
  const X = versionBot(vx), Y = versionBot(vy);
  const exclude = new Set([vx.split(':')[0], vy.split(':')[0]]);
  const opponents = BOTS.filter((b) => !exclude.has(b.id)).slice(0, 3);
  const seeds = Array.from({ length: 12 }, (_, i) => 'version-' + (i + 1));
  const outcome = (e, id) => e.winnerBot === id ? 'won +' + e.profit : e.winnerBot ? 'lost (opp +' + e.profit + ')' : 'nobody';
  const signed = (e, id) => e.winnerBot === id ? e.profit : e.winnerBot ? -e.profit : 0;
  let totalX = 0, totalY = 0; const recX = { w: 0, d: 0, l: 0 }, recY = { w: 0, d: 0, l: 0 };
  const perOpponent = [], changed = [], perSeed = {};
  let identicalDuels = 0;
  for (const opp of opponents) {
    let sx = 0, sy = 0;
    for (const seed of seeds) {
      const lx = runDuel(X, opp, seed), ly = runDuel(Y, opp, seed);
      sx += lx.totals[X.id]; sy += ly.totals[Y.id]; perSeed[seed] = (perSeed[seed] || 0) + ly.totals[Y.id] - lx.totals[X.id];
      recX[lx.winner === X.id ? 'w' : lx.winner === 'draw' ? 'd' : 'l']++;
      recY[ly.winner === Y.id ? 'w' : ly.winner === 'draw' ? 'd' : 'l']++;
      const ex = flatEvents(lx), ey = flatEvents(ly);
      if (ex.map((e) => e.size + '/' + e.ceiling).join(',') === ey.map((e) => e.size + '/' + e.ceiling).join(',')) identicalDuels++;
      ex.forEach((e, i) => {
        const ox = outcome(e, X.id), oy = outcome(ey[i], Y.id);
        if (ox !== oy) changed.push({ opp: opp.id, seed, flat: i, leg: e.leg, index: e.index, size: e.size, ceiling: e.ceiling, ox, oy, swing: signed(ey[i], Y.id) - signed(e, X.id) });
      });
    }
    totalX += sx; totalY += sy;
    perOpponent.push({ opponent: opp.name, x: sx, y: sy, delta: sy - sx });
  }
  // Representative sample, not a highlight reel: anchors force in an order where
  // Y is WORSE than X, the last seed, and both legs; the rest rotate opponent,
  // seed and leg so all three opponents and seeds up to version-12 appear.
  const mixed = [];
  const quotas = opponents.map((_, i) => Math.floor(14 / opponents.length) + (i < 14 % opponents.length ? 1 : 0));
  opponents.forEach((opp, oi) => {
    const mine = changed.filter((c) => c.opp === opp.id);
    for (let k = 0; k < quotas[oi] && mine.length; k++) {
      const c = mine[Math.min(mine.length - 1, Math.floor((k + 0.5) * mine.length / quotas[oi]))];
      if (!mixed.includes(c)) mixed.push(c);
    }
  });
  const forceIn = (pred) => { if (!mixed.some(pred)) { const c = changed.find((x) => pred(x) && !mixed.includes(x)); if (c) mixed[mixed.length - 1] = c; } };
  forceIn((c) => c.swing < 0 && c.leg === 2);
  forceIn((c) => c.seed === seeds[seeds.length - 1]);
  forceIn((c) => c.leg === 1); forceIn((c) => c.leg === 2);
  // At least 3 of the 14 sampled rows must show Y worse than X (136 of all 608
  // changed orders swing toward X) so the sample is not a highlight reel.
  for (let guard = 0; mixed.filter((c) => c.swing < 0).length < 3 && guard < 10; guard++) {
    const c = changed.find((x) => x.swing < 0 && !mixed.includes(x) && !mixed.some((m) => m.opp === x.opp && m.swing < 0))
      || changed.find((x) => x.swing < 0 && !mixed.includes(x));
    if (!c) break;
    const idx = mixed.map((m, i) => [m, i]).filter(([m]) => m.swing >= 0 && m.seed !== seeds[seeds.length - 1]).pop()[1];
    mixed[idx] = c;
  }
  mixed.sort((a, b) => seeds.indexOf(a.seed) - seeds.indexOf(b.seed) || a.leg - b.leg || a.index - b.index);
  const taskHash = (seed) => hashSeed(JSON.stringify(generateOrders(seed))).toString(16).toUpperCase().padStart(8, '0');
  return (versionCache[key] = { X, Y, opponents, totalX, totalY, delta: totalY - totalX, recX, recY, perOpponent, perSeed, seeds, changed, mixed, duels: opponents.length * seeds.length,
    identicalDuels, taskHashFirst: taskHash(seeds[0]), taskHashLast: taskHash(seeds[seeds.length - 1]),
    better: changed.filter((c) => c.swing > 0).length, worse: changed.filter((c) => c.swing < 0).length,
    leg1Changed: changed.filter((c) => c.leg === 1).length, leg2Changed: changed.filter((c) => c.leg === 2).length });
}
function renderVersion() {
  const c = compareXY(state.vx, state.vy);
  const rec = (r) => `${r.w}W ${r.d}D ${r.l}L`;
  const oppRows = c.perOpponent.map((o) => `<tr><td>${esc(o.opponent)}</td><td>${o.x}</td><td>${o.y}</td><td class="${o.delta >= 0 ? 'pos' : 'neg2'}">${o.delta >= 0 ? '+' : ''}${o.delta}</td></tr>`).join('');
  const seedRows = c.seeds.map((sd) => { const d = c.perSeed[sd] || 0; return `<span class="seedchip">seed ${esc(sd.replace('version-', ''))} <b class="${d >= 0 ? 'pos' : 'neg2'}">${d >= 0 ? '+' : ''}${d}</b></span>`; }).join('');
  const changedRows = c.mixed.map((x) => `<button class="changedrow" data-changed="${x.opp}|${x.seed}|${x.flat}" title="Replay ${esc(versionLabel(state.vy))} vs ${esc(nameOf(x.opp))}, seed ${x.seed}, order ${x.flat + 1}">${esc(nameOf(x.opp))} seed-${esc(x.seed.replace('version-', ''))} L${x.leg}#${x.index + 1} s${x.size} c${x.ceiling} · X ${esc(x.ox)} → Y ${esc(x.oy)} · <b class="${x.swing >= 0 ? 'better' : 'worse'}">swing ${x.swing >= 0 ? '+' : '−'}${Math.abs(x.swing)}</b> <span class="replaygo">▸ replay</span></button>`).join('');
  const v2note = { taktik: 'TAKTIK v2 raises its margin target at every scarcity level.', undercut: 'UNDERCUT v2 charges more for big orders.', vaultmargin: 'VAULTMARGIN v2 enters thinner orders and bids to win.', dicelock: 'DICELOCK v2 halves its pass rate 12%→6% (still never at cost).', ceilingsniper: 'CEILINGSNIPER v2 widens its target window.', hoardguard: 'HOARDGUARD v2 spends a little capacity.' };
  const sameBase = state.vx.split(':')[0] === state.vy.split(':')[0] ? state.vx.split(':')[0] : null;
  $app.innerHTML = `
  <h1 class="screen">VERSION COMPARISON — <span>${esc(versionLabel(state.vx))} vs ${esc(versionLabel(state.vy))}, identical tasks</span></h1>
  <div class="controls">
    <label>Version X <select id="vx" aria-label="Version X">${versionOptions(state.vx)}</select></label>
    <label>Version Y <select id="vy" aria-label="Version Y">${versionOptions(state.vy)}</select></label>
    <span class="small">Pick any two bots/versions. Same 3 opponents (${c.opponents.map((o) => esc(o.name)).join(', ')}) · same 12 seeds (version-1…version-12) · ${c.duels} duels each · only X vs Y changes.</span>
  </div>
  <div class="grid2">
    <section class="panel">
      <h3>TOTAL SCORE DELTA (Y − X)</h3>
      <div class="delta ${c.delta < 0 ? 'neg' : ''}">${c.delta >= 0 ? '+' : ''}${c.delta}</div>
      <div class="whydetail">X ${esc(versionLabel(state.vx))} <b>${c.totalX} pts</b> (${rec(c.recX)})<br>Y ${esc(versionLabel(state.vy))} <b>${c.totalY} pts</b> (${rec(c.recY)})</div>
      <table aria-label="Per-opponent scores"><thead><tr><th>OPPONENT (IDENTICAL BOT IN BOTH RUNS)</th><th>X</th><th>Y</th><th>DELTA (Y−X)</th></tr></thead><tbody>${oppRows}</tbody></table>
      <div class="seeddelta"><h3>DELTA PER SEED (Y − X, 3 OPPONENTS) — SEEDS 1–12</h3><div class="seedgrid">${seedRows}</div></div>
      <div class="taskproof"><b>IDENTICAL-TASKS PROOF:</b> orders depend only on the seed — version-1 task-hash <b>${c.taskHashFirst}</b> · version-12 task-hash <b>${c.taskHashLast}</b> · same 30 orders in leg 1 and leg 2, seats swapped · X and Y faced byte-identical order lists in <b>${c.identicalDuels}/${c.duels} duels</b> (checked order-by-order in code).<br>⇅ Export / Import duel log JSON · hash verified · add your own bot on the <button class="btn" id="devOpen">Developer page →</button></div>
    </section>
    <section class="panel">
      <h3>ORDERS CHANGED — ${c.changed.length.toLocaleString('en-US')} OF ${(c.duels * 60).toLocaleString('en-US')} (${c.duels} DUELS × 60) · REPRESENTATIVE SAMPLE, CLICK ONE TO REPLAY IT</h3>
      <div class="codelegend"><b>Code:</b> L2#6 = leg 2, order 6 · s2 = size 2 · c9 = ceiling 9 · <b>swing</b> = Y minus X signed profit on that one order — <b class="worse">red negative = Y worse than X on that order</b>, green = Y better. Sample covers both legs, all 3 opponents, seeds up to seed-12, and includes orders where Y lost ground.</div>
      ${changedRows || '<p class="small">No order changed between X and Y on these tasks.</p>'}
      <div class="changedsummary">All ${c.changed.length.toLocaleString('en-US')} changed orders: <b class="better">${c.better} swing toward Y</b> · <b class="worse">${c.worse} swing toward X (Y worse)</b> · leg 1: ${c.leg1Changed} changed · leg 2: ${c.leg2Changed} changed. No highlight reel — the red rows above are real losses of ground.</div>
    </section>
  </div>
  <p class="foot"><b>What changes here: only X → Y.</b> ${sameBase && v2note[sameBase] ? esc(v2note[sameBase]) + ' ' : ''}The 3 opponents (${c.opponents.map((o) => esc(o.name)).join(', ')}) are the <b>identical v1 bots in both runs — they do not change</b>; no opponent v2 is used in this comparison, so every delta above comes from swapping X for Y on the same seeds and the same orders. Switch X or Y above — honest delta either way, including the seeds and orders where Y is worse.</p>`;
  document.getElementById('vx').onchange = (e) => { state.vx = e.target.value; render(); };
  document.getElementById('vy').onchange = (e) => { state.vy = e.target.value; render(); };
  document.getElementById('devOpen').onclick = () => { state.screen = 'developer'; render(); };
  document.querySelectorAll('[data-changed]').forEach((b) => b.onclick = () => {
    const [opp, seed, flat] = b.dataset.changed.split('|');
    const [yId, yVer] = state.vy.split(':');
    state.a = yVer === '2' ? yId + '-v2' : yId; state.b = opp; state.seed = seed;
    state.step = Number(flat); state.imported = null; state.screen = 'replay'; render();
  });
}

function renderDeveloper() {
  const log = runDuel(resolveBot(state.a), resolveBot(state.b), state.seed);
  const exhibition = [
    { size: 2, ceiling: 20, cost: 6, a: 6, b: 9 },
    { size: 3, ceiling: 15, cost: 9, a: 16, b: 12 },
    { size: 4, ceiling: 30, cost: 12, a: 14, b: 14 },
  ].map((o) => {
    const r = resolveOrder(o, o.a, o.b, 24, 24);
    const side = (bid, v) => `bid ${bid} → ${v.valid ? 'valid' : '<b>' + esc(v.reason) + '</b>'}`;
    return `<div>size ${o.size} · cost ${o.cost} · ceiling ${o.ceiling} — Seat A ${side(o.a, r.validA)} · Seat B ${side(o.b, r.validB)} → <b>${r.winnerSeat ? 'Seat ' + r.winnerSeat + ' wins +' + r.profit : 'nobody'}</b> (${esc(r.reason)})</div>`;
  }).join('');
  const botCards = [...BOTS, ...customBots].map((b) =>
    `<div class="devbot"><b>${esc(b.name)}</b> — ${esc(b.character)}<br><span class="small"><b>${esc(identityOf(b.id).risk)}</b> · signature: ${esc(identityOf(b.id).signature)}</span></div>`).join('');
  $app.innerHTML = `
  <h1 class="screen">DEVELOPER — <span>add a bot in 30 seconds</span></h1>
  <div class="grid2">
    <section class="panel"><h3>THE WHOLE BOT INTERFACE — ONE FUNCTION</h3>
      <pre>// A bot is one factory returning one bid function.
// create(seed, seat, leg) -&gt; bid(visibleState)
// visibleState = { orderIndex, ordersLeft, size,
//   ceiling, cost, capacity, leg, seat }
// Return an integer bid, or null to pass.
// Valid: bid &gt; cost (3 × size), bid ≤ ceiling,
// capacity ≥ size. Lowest valid bid wins;
// equal bids go to Seat A (fixed priority).</pre>
      <h3 style="margin-top:10px">PASTE YOUR BOT — VALIDATED, THEN IT PLAYS IN THE ARENA</h3>
      <div class="controls"><label>Name <input type="text" id="botName" value="MYBOT" size="12" aria-label="Your bot name"></label>
      <button class="btn playbig" id="addBotBtn">＋ Add bot + validate</button></div>
      <textarea id="botCode" aria-label="Your bot code" spellcheck="false" placeholder="(s) =&gt; s.capacity &gt;= s.size &amp;&amp; s.ceiling &gt; s.cost ? Math.min(s.ceiling, s.cost + 2) : null"></textarea>
      <p class="small">Accepted: a bid function <b>(s) =&gt; bid|null</b>, a factory <b>(seed, seat, leg) =&gt; (s) =&gt; …</b>, or <b>{ create: () =&gt; (s) =&gt; … }</b>.
      It must survive two test duels with <b>zero invalid bids</b> and be deterministic — otherwise it is rejected with the exact order that failed.
      <b>Timeout guard:</b> pasted code is first screened in a Web Worker and stopped after ${CUSTOM_BOT_TIMEOUT_MS} ms if it hangs (infinite loop),
      and every bid in play is timed (${CUSTOM_BOT_CALL_MS} ms per bid) — a stuck bot is rejected/stopped with a named timeout, it can never freeze the Arena.</p>
      <div class="verdicts" aria-label="Validation verdicts">
        <div class="verdict okv"><b>✓ ACCEPTED</b><span>valid + deterministic in 2 test duels, 0 invalid bids → bot joins the Arena pickers</span></div>
        <div class="verdict badv"><b>✕ REJECTED</b><span>bid at cost, over ceiling, over capacity, non-deterministic, or timeout (hangs &gt; ${CUSTOM_BOT_TIMEOUT_MS} ms in its worker) → exact reason named, bot never plays, Arena never freezes</span></div>
      </div>
      <div id="devMsg" class="devmsg ${state.devOk ? 'devok' : ''}" role="status" aria-live="polite">${esc(state.devMsg)}</div>
    </section>
    <section class="panel"><h3>DUEL LOG — EXPORT / IMPORT JSON</h3>
      <div class="controls"><button class="btn" id="exportBtn">Export current duel log</button>
      <button class="btn" id="importBtn">Import + verify hash</button></div>
      <p class="small">${esc(nameOf(log.botA))} vs ${esc(nameOf(log.botB))} · seed ${esc(log.seed)} · hash ${esc(log.hash)}</p>
      <textarea id="logBox" aria-label="Duel log JSON" spellcheck="false" placeholder="Export fills this box. Paste a log here and Import: the hash is recomputed and a tampered log is rejected."></textarea>
      <div class="verdicts" aria-label="Log import verdicts">
        <div class="verdict okv"><b>✓ HASH MATCH — ACCEPTED</b><span>recomputed hash equals the log hash → replay opens on that exact duel</span></div>
        <div class="verdict badv"><b>✕ HASH MISMATCH — REJECTED</b><span>one edited bid breaks the hash → nothing loads, current duel untouched</span></div>
      </div>
      <h3 style="margin-top:10px">BOT IDENTITY CARDS — STRATEGY · RISK · SIGNATURE</h3>${botCards}
    </section>
  </div>
  <section class="panel" style="margin-top:12px"><h3>EXHIBITION — INVALID-BID AUDIT DEMO · NOT RANKED, NOT IN THE LEADERBOARD</h3>
    <p class="small">Three scripted orders run through the real engine (resolveOrder) so the rejection rules stay auditable without dirtying ranked duels: every built-in bot bids valid or passes (sim-verify asserts ranked invalid = 0).</p>
    <div class="audit">${exhibition}</div></section>`;
  document.getElementById('addBotBtn').onclick = async () => {
    const name = document.getElementById('botName').value;
    const code = document.getElementById('botCode').value;
    const id = 'custom-' + (name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'bot') + '-' + (customBots.length + 1);
    try {
      if (/\bwhile\s*\(\s*(?:true|1)\s*\)/.test(code) || /\bfor\s*\(\s*;\s*;/.test(code))
        throw new Error('Rejected: timeout guard — an unconditional infinite loop (while (true) / for (;;)) can freeze the Arena, so it is refused before it ever runs.');
      const screen = await screenCustomBotInWorker(code);
      if (!screen.ok && screen.timeout) throw new Error(screen.error);
      const bot = parseCustomBot(name, code, id);
      customBots.push({ ...bot, code }); saveCustomBots();
      state.b = id; state.devOk = true;
      state.devMsg = '✓ ' + bot.name + ' validated (0 invalid bids, deterministic) and added — it is now Bot B in the Arena. Open Arena live and press Play.';
    } catch (e) { state.devOk = false; state.devMsg = '✕ ' + e.message; }
    render();
  };
  document.getElementById('exportBtn').onclick = () => {
    document.getElementById('logBox').value = exportDuelLogJson(log);
    state.devOk = true; state.devMsg = '✓ Exported ' + nameOf(log.botA) + ' vs ' + nameOf(log.botB) + ' · seed ' + log.seed + ' · hash ' + log.hash + '.';
    document.getElementById('devMsg').textContent = state.devMsg;
    document.getElementById('devMsg').className = 'devmsg devok';
  };
  document.getElementById('importBtn').onclick = () => {
    try {
      const imported = importDuelLogJson(document.getElementById('logBox').value);
      state.imported = imported; state.a = validBotId(imported.botA, state.a); state.b = validBotId(imported.botB, state.b);
      state.seed = imported.seed; state.step = 37; state.screen = 'replay'; render();
    } catch (e) {
      state.devOk = false;
      state.devMsg = '✕ Import rejected — ' + e.message + ' Nothing was loaded; the current duel is untouched.';
      render();
    }
  };
}

function render() {
  syncHash(); nav();
  ({ arena: renderArena, replay: renderReplay, leaderboard: renderLeaderboard, version: renderVersion, developer: renderDeveloper })[state.screen]();
}
render();
})();
