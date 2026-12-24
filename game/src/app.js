(function () {
'use strict';
const { runDuel, resolveOrder, flatEvents, runningTotals, whyWonLost, marginAudit, START_CAPACITY, BOTS, botById, EXAMPLE_BOT_CODE, roundRobinLeaderboard, compareVersions, exportDuelLogJson, importDuelLogJson } = window.SEALBREAKER;
// SEALBREAKER screens: arena live duel, replay, leaderboard, version comparison, developer.

const params = new URLSearchParams(location.hash.replace(/^#/, ''));
const state = {
  screen: params.get('screen') || 'arena',
  a: params.get('a') || 'taktik', b: params.get('b') || 'dicelock',
  seed: params.get('seed') || 'SEAL-2', step: Number(params.get('step') ?? 37),
  versionBase: params.get('vbase') || 'taktik', playing: false, timer: null, imported: null, devMsg: '',
};
if (state.screen === 'replay' && !params.get('a')) { state.b = 'vaultmargin'; state.seed = 'SEAL-7'; state.step = 41; }
// Unknown hash values fall back to a real screen and two different bots — never a blank page.
if (!['arena', 'replay', 'leaderboard', 'version', 'developer'].includes(state.screen)) state.screen = 'arena';
const validBotId = (id, fallback) => (BOTS.some((b) => b.id === id) ? id : fallback);
state.a = validBotId(state.a, 'taktik'); state.b = validBotId(state.b, 'dicelock');
state.versionBase = validBotId(state.versionBase, 'taktik');
if (state.a === state.b) state.b = state.a === 'dicelock' ? 'taktik' : 'dicelock';
if (!Number.isFinite(state.step)) state.step = 37;
const $app = document.getElementById('app');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nameOf = (id) => (BOTS.find((b) => b.id === id)?.name || id.toUpperCase());
const charOf = (id) => (BOTS.find((b) => b.id === id)?.character || '');
let leagueCache = null, versionCache = {};

function currentLog() {
  if (state.screen === 'replay' && state.imported) return state.imported;
  return runDuel(botById(state.a), botById(state.b), state.seed);
}
function syncHash() {
  const p = new URLSearchParams({ screen: state.screen, a: state.a, b: state.b, seed: state.seed, step: state.step, vbase: state.versionBase });
  history.replaceState(null, '', '#' + p.toString());
}
function nav() {
  const items = [['arena', 'Arena live'], ['replay', 'Replay'], ['leaderboard', 'Leaderboard'], ['version', 'Version X vs Y'], ['developer', 'Developer']];
  document.getElementById('nav').innerHTML = items.map(([id, label]) =>
    `<button data-screen="${id}" class="${state.screen === id ? 'on' : ''}">${label}</button>`).join('');
  document.querySelectorAll('#nav button').forEach((b) => b.onclick = () => { stopPlay(); state.screen = b.dataset.screen; render(); });
}
function botOptions(sel) { return BOTS.map((b) => `<option value="${b.id}" ${b.id === sel ? 'selected' : ''}>${b.name}</option>`).join(''); }
function duelControls(leg = null) {
  const arena = leg !== null; // cover labels name the leg-1 seats; the chip names the current leg
  return `<div class="controls"${arena ? ' style="flex-wrap:nowrap"' : ''}>
    <label>${arena ? 'A · leg-1 Seat A' : 'Bot A'} <select id="selA"${arena ? ' style="width:142px"' : ''}>${botOptions(state.a)}</select></label>
    <label>${arena ? 'B · leg-1 Seat B' : 'Bot B'} <select id="selB"${arena ? ' style="width:142px"' : ''}>${botOptions(state.b)}</select></label>
    <label>Seed <input type="text" id="seedIn" value="${esc(state.seed)}" size="${arena ? 8 : 10}"${arena ? ' style="width:88px"' : ''}></label>
    <button class="btn" id="playBtn">${state.playing ? '❚❚ Pause' : '▶ Play'}</button>
    <button class="btn" id="backBtn">${arena ? '◀ Back' : '◀ Step back'}</button>
    <button class="btn" id="fwdBtn">${arena ? 'Forward ▶' : 'Step forward ▶'}</button>
    ${arena ? `<span class="legchip">${leg === 2 ? '⇄ LEG 2 — SEATS SWAPPED' : 'LEG 1 — ORIGINAL SEATS'}</span>` : '<span class="small">same seed = same log</span>'}</div>`;
}
function wireDuelControls() {
  // Picking the opponent's bot swaps the pair instead of putting one bot on both sides.
  document.getElementById('selA').onchange = (e) => { if (e.target.value === state.b) state.b = state.a; state.a = e.target.value; state.imported = null; render(); };
  document.getElementById('selB').onchange = (e) => { if (e.target.value === state.a) state.a = state.b; state.b = e.target.value; state.imported = null; render(); };
  document.getElementById('seedIn').onchange = (e) => { state.seed = e.target.value || 'SEAL-1'; state.imported = null; render(); };
  document.getElementById('playBtn').onclick = () => state.playing ? stopPlay() : startPlay();
  document.getElementById('backBtn').onclick = () => { stopPlay(); state.step = Math.max(0, state.step - 1); render(); };
  document.getElementById('fwdBtn').onclick = () => { stopPlay(); state.step = Math.min(59, state.step + 1); render(); };
}
function startPlay() {
  state.playing = true;
  state.timer = setInterval(() => { if (state.step >= 59) { stopPlay(); } else state.step++; render(); }, 900);
  render();
}
function stopPlay() { state.playing = false; if (state.timer) clearInterval(state.timer); state.timer = null; }

function capBar(left, cls) {
  return `<div class="capbar">${Array.from({ length: START_CAPACITY }, (_, i) => `<i class="${i < left ? cls : ''}"></i>`).join('')}</div>`;
}
function botCard(log, e, seat, totals) {
  const side = seat === 'A' ? e.seatA : e.seatB;
  const isWinner = e.winnerSeat === seat;
  const capLeft = seat === 'A' ? e.capAfter.capA : e.capAfter.capB;
  const score = side.bot === log.botA ? totals.a : totals.b;
  const chip = side.bid === null ? '<span class="chip pass">PASS</span>'
    : side.valid ? '<span class="chip ok">VALID BID</span>' : `<span class="chip bad">${esc(side.bidReason).toUpperCase()}</span>`;
  return `<div class="card ${isWinner ? (seat === 'A' ? 'winA' : 'winB') : ''}">
    <div class="seat">SEAT ${seat}${seat === 'A' ? '<span class="prio">★ TIE PRIORITY</span>' : ''}${isWinner ? ' — WINS THIS ORDER' : ''}</div>
    <div class="botname ${side.bot === log.botA ? 'cyan' : 'amber'}">${esc(nameOf(side.bot))}</div>
    <div class="char">${esc(charOf(side.bot))}</div>
    <div class="bidlabel">HIDDEN BID — NOW OPENED</div>
    <div class="bid">${side.bid ?? '—'} <small>pts</small></div>
    ${chip} ${isWinner ? `<span class="chip ok">PROFIT +${e.profit}</span>` : ''}
    ${capBar(capLeft, side.bot === log.botA ? 'fullA' : 'fullB')}
    <div class="stats"><span>Capacity left <b>${capLeft}</b>/24</span><span>Running score <b>${score}</b></span></div>
  </div>`;
}
function timeline(log, cur) {
  const ev = flatEvents(log);
  const row = (leg) => `<div class="leglabel">LEG ${leg} — ${esc(nameOf(log.legs[leg - 1].seatA))} in Seat A (tie priority) · capacity reset to 24 · leg score ${log.legs[leg - 1].scoreA}–${log.legs[leg - 1].scoreB}</div>
    <div class="timeline">${ev.slice((leg - 1) * 30, leg * 30).map((e, i) => {
      const k = (leg - 1) * 30 + i;
      const cls = e.winnerBot === log.botA ? 'wA' : e.winnerBot === log.botB ? 'wB' : 'none';
      return `<button class="${cls} ${k === cur ? 'cur' : ''}" data-step="${k}" title="Leg ${e.leg} order ${e.index + 1}: ${esc(e.reason)}">${e.index + 1}</button>`;
    }).join('')}</div>`;
  return row(1) + row(2);
}
function wireTimeline() {
  document.querySelectorAll('[data-step]').forEach((b) => b.onclick = () => { stopPlay(); state.step = Number(b.dataset.step); render(); });
}
function auditList(log, cur) {
  const ev = flatEvents(log).slice(Math.max(0, cur - 5), cur + 1);
  const short = { 'lower valid bid': 'lower bid', 'seat priority on tie': 'tie→Seat A', 'only valid bid': 'only valid', 'no valid bid — nobody': 'nobody' };
  return ev.map((e) => `L${e.leg}#${e.index + 1} s${e.size} c${e.ceiling} <b>${e.seatA.bid ?? 'pass'}/${e.seatB.bid ?? 'pass'}</b> → ${e.winnerBot ? esc(nameOf(e.winnerBot)) + ' +' + e.profit : 'nobody'} <i>${short[e.reason] || esc(e.reason)}${e.seatA.bidReason.startsWith('invalid') ? ' · A ' + esc(e.seatA.bidReason.replace('invalid: ','')) + ' ✗' : ''}${e.seatB.bidReason.startsWith('invalid') ? ' · B ' + esc(e.seatB.bidReason.replace('invalid: ','')) + ' ✗' : ''}</i>`).join('<br>');
}

function renderArena() {
  const log = currentLog(); state.step = Math.min(59, Math.max(0, state.step));
  const e = flatEvents(log)[state.step], totals = runningTotals(log, state.step);
  const winText = e.winnerBot
    ? `${esc(nameOf(e.winnerBot))} WINS — ${esc(e.reason)}${e.margin !== null ? ` (${Math.min(e.seatA.bid, e.seatB.bid)} vs ${Math.max(e.seatA.bid, e.seatB.bid)})` : ''} · profit +${e.profit} · capacity −${e.size}`
    : `NO VALID BID — NOBODY TAKES THIS ORDER`;
  $app.innerHTML = `${duelControls(e.leg)}
  <div class="duel">${botCard(log, e, 'A', totals)}
    <div class="card order">
      <div class="ordtitle">LEG ${e.leg}/2 · ORDER ${e.index + 1}/30</div>
      <div class="units">${'▣'.repeat(e.size)}</div>
      <div class="small">delivery size <b style="color:#fff;font-size:18px">${e.size} units</b> · cost 3×${e.size} = <b style="color:#fff;font-size:18px">${e.cost}</b></div>
      <div class="ceil">${e.ceiling}<small> ceiling</small></div>
      <div class="rule">Valid bid: integer <b>&gt; cost ${e.cost}</b> and <b>≤ ceiling ${e.ceiling}</b>, capacity ≥ ${e.size}.<br>Lowest valid bid wins · equal bids → <b>Seat A</b> (fixed).<br>At cost = invalid. Winner profit = bid − cost.</div>
      <div class="seedhash">SEED ${esc(log.seed)}<br>HASH ${log.hash}</div>
      <div class="small">Final after 60 orders: ${esc(nameOf(log.botA))} ${log.totals[log.botA]} — ${log.totals[log.botB]} ${esc(nameOf(log.botB))}${log.winner === 'draw' ? ' · DRAW' : ''}</div>
    </div>${botCard(log, e, 'B', totals)}</div>
  <div class="banner">${winText}</div>
  <div class="bottom">
    <div class="panel"><h3>ALL 60 ORDERS — CLICK ANY · CYAN ${esc(nameOf(log.botA))} · AMBER ${esc(nameOf(log.botB))}</h3>${timeline(log, state.step)}</div>
    <div class="panel"><h3>RECENT ORDERS — AUDIT TRAIL</h3><div class="audit">${auditList(log, state.step)}</div></div>
  </div>`;
  wireDuelControls(); wireTimeline();
}

function renderReplay() {
  const log = currentLog(); state.step = Math.min(59, Math.max(0, state.step));
  const e = flatEvents(log)[state.step], totals = runningTotals(log, state.step), why = whyWonLost(log, e);
  $app.innerHTML = `<h1 class="screen">REPLAY — <span>why this order was won or lost</span></h1>
  <div class="bigseed">SEED ${esc(log.seed)} · HASH ${log.hash}</div>
  ${duelControls()}
  <div class="controls"><span>Order ${state.step + 1}/60</span><input type="range" id="scrub" min="0" max="59" value="${state.step}">
    <b>Leg ${e.leg} · Order ${e.index + 1}/30 · size ${e.size} · ceiling ${e.ceiling} · cost ${e.cost}</b></div>
  <div class="grid2">
    <div class="panel">
      <div class="why">${esc(why.headline)}</div>
      <div class="whydetail">${esc(why.detail)}</div>
      <div class="foot">Bids opened: <b>${esc(nameOf(e.seatA.bot))} (Seat A★) ${e.seatA.bid ?? 'pass'}</b> vs <b>${esc(nameOf(e.seatB.bot))} (Seat B) ${e.seatB.bid ?? 'pass'}</b> · reason: <b>${esc(e.reason)}</b><br>
      Running score: <b>${esc(nameOf(log.botA))} ${totals.a} — ${totals.b} ${esc(nameOf(log.botB))}</b> · capacity left ${e.capAfter.capA} / ${e.capAfter.capB}<br>
      Final: <b>${log.totals[log.botA]} — ${log.totals[log.botB]}</b>${log.winner === 'draw' ? ' · DRAW' : ` · ${esc(nameOf(log.winner))} wins the duel`} · leg scores ${log.legs[0].scoreA}–${log.legs[0].scoreB} then seats swapped ${log.legs[1].scoreA}–${log.legs[1].scoreB}</div>
    </div>
    <div class="panel"><h3>SCRUB ALL 60 ORDERS — BOTH LEGS, SEATS SWAPPED</h3>${timeline(log, state.step)}
      <div class="foot">Re-run this seed anywhere: the log and hash above must match exactly. That is the determinism proof.</div></div>
  </div>
  <div class="bottom">
    <div class="panel"><h3>ORDERS AROUND THIS ONE — AUDIT TRAIL</h3><div class="audit" style="font-size:15px;line-height:1.55">${auditList(log, state.step)}</div></div>
    <div class="panel"><h3>MARGIN AUDIT — WHERE THE GAP WAS DECIDED</h3><div class="foot" style="margin:0">${(() => { const m = marginAudit(log); const side = m.gap === 0 ? 'dead level' : `${esc(nameOf(m.gap > 0 ? log.botA : log.botB))} by ${Math.abs(m.gap)}`; const top = m.decisive.map((d) => `leg ${d.leg} order ${d.index + 1} (${d.swing > 0 ? '+' : ''}${d.swing}, ${esc(d.reason)})`).join(' · '); return `Final gap: <b>${side}</b> · ${m.onePoint} orders settled by exactly 1 point · ${m.ties} seat-priority ties.<br>Biggest swings: ${top}.<br>Every swing summed order-by-order rebuilds the gap exactly: <b>${m.consistent ? 'audit consistent' : 'AUDIT MISMATCH'}</b>.`; })()}</div></div>
    <div class="panel"><h3>THE RULES BEING REPLAYED</h3><div class="foot" style="margin:0">30 orders, size 1–5, ceiling 8–28 · capacity 24 per bot per leg · cost 3/unit · hidden integer bid <b>&gt; cost</b> and <b>≤ ceiling</b> or pass · lowest valid bid wins, equal bids → <b>Seat A</b> · winner profit = bid − cost, capacity −size · same orders replayed with seats swapped, higher total wins, equal totals draw.</div></div>
  </div>`;
  wireDuelControls(); wireTimeline();
  document.getElementById('scrub').oninput = (ev) => { state.step = Number(ev.target.value); render(); };
}

function renderLeaderboard() {
  if (!leagueCache) leagueCache = roundRobinLeaderboard(25);
  const { table, duels, seedsPerPair } = leagueCache;
  const totW = table.reduce((n, r) => n + r.w, 0), totL = table.reduce((n, r) => n + r.l, 0);
  $app.innerHTML = `<h1 class="screen">LEADERBOARD — <span>round-robin, both seat orders</span></h1>
  <div class="foot" style="margin:0 0 8px">Every pair duels in <b>both seat orders</b> on <b>${seedsPerPair} seeds</b> (league-1…league-${seedsPerPair}) = <b>${duels} duels</b>, ${table[0].matches} per bot. League points: <b>3 win · 1 draw</b>. Same seeds for everyone — rerun it, same table.</div>
  <table><tr><th>#</th><th>BOT</th><th>W</th><th>D</th><th>L</th><th>PTS</th><th>AVG SCORE</th><th>ORDERS WON</th><th>AVG BID</th><th>INVALID</th><th>CAP LEFT/LEG</th><th>CHARACTER</th></tr>
  ${table.map((r, i) => `<tr class="${i === 0 ? 'top' : ''}"><td>${i + 1}</td><td class="${i === 0 ? 'amber' : ''}">${esc(r.name)}</td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td><b>${r.pts}</b></td><td>${r.avgScore.toFixed(1)}</td><td>${r.ordersWon}</td><td>${r.avgBid.toFixed(1)}</td><td>${r.invalid}</td><td>${r.avgCapLeft.toFixed(1)}</td><td class="small">${esc(r.character)}</td></tr>`).join('')}
  </table>
  <div class="bottom" style="grid-template-columns:1fr 1fr 1fr 1.25fr">
    <div class="panel"><h3>DUELS PLAYED</h3><div class="why">${duels}</div><div class="small">15 pairs × 2 seat orders × ${seedsPerPair} seeds</div></div>
    <div class="panel"><h3>ORDERS RESOLVED</h3><div class="why">${(duels * 60).toLocaleString('en-US')}</div><div class="small">60 per duel — 30 orders, seats swapped, capacity reset</div></div>
    <div class="panel"><h3>DRAWN DUELS</h3><div class="why">${table.reduce((n, r) => n + r.d, 0) / 2}</div><div class="small">equal totals after both legs score 1 league point each</div></div>
    <div class="panel" style="border:2px solid #f5b921"><h3 style="color:#f5b921">SIM-VERIFIED · FAILURES 0</h3><div class="why" style="color:#4ade80">3,600 duels</div><div class="small">sim-verify.mjs · ordered pairs × 120 seeds, run twice · tie/invalid/capacity covered</div></div>
  </div>
  <div class="foot">Coherence check: every row W+D+L = ${table[0].matches} matches · PTS = 3W + D · total wins ${totW} = total losses ${totL}. Behaviour is visible in the numbers: UNDERCUT bids lowest (avg 12.3) and empties its capacity, CEILINGSNIPER wins fewest orders and keeps ~19 capacity, DICELOCK's dice stay last (50/2/198) with zero invalid bids — invalid proof lives in the Developer exhibition demo.</div>`;
}

function renderVersion() {
  const opponents = BOTS.filter((b) => b.id !== state.versionBase).slice(0, 3).map((b) => b.id);
  const key = state.versionBase + opponents.join(',');
  if (!versionCache[key]) versionCache[key] = compareVersions(state.versionBase, opponents, Array.from({ length: 12 }, (_, i) => 'version-' + (i + 1)));
  const c = versionCache[key];
  // First changed orders against each opponent, interleaved so all 3 opponents show.
  const byOpponent = opponents.map((id) => c.changedOrders.filter((o) => o.opponent === nameOf(id)));
  const mixedChanged = [];
  for (let i = 0; mixedChanged.length < 6; i++) {
    let added = false;
    for (const list of byOpponent) if (list[i] && mixedChanged.length < 6) { mixedChanged.push(list[i]); added = true; }
    if (!added) break;
  }
  $app.innerHTML = `<h1 class="screen">VERSION COMPARISON — <span>${esc(c.v1Name)} vs ${esc(c.v2Name)}, identical tasks</span></h1>
  <div class="controls"><label>Bot <select id="vbase">${botOptions(state.versionBase)}</select></label>
    <span>Same 3 opponents · same 12 seeds (version-1…version-12) · 36 duels each version · only the bot version changes.</span></div>
  <div class="grid2">
    <div class="panel">
      <div class="small">TOTAL SCORE DELTA (v2 − v1)</div>
      <div class="delta ${c.delta < 0 ? 'neg' : ''}">${c.delta >= 0 ? '+' : ''}${c.delta}</div>
      <div class="whydetail">${esc(c.v1Name)} <b>${c.totalV1}</b> pts (${c.recordV1.w}W ${c.recordV1.d}D ${c.recordV1.l}L)<br>
      ${esc(c.v2Name)} <b>${c.totalV2}</b> pts (${c.recordV2.w}W ${c.recordV2.d}D ${c.recordV2.l}L)</div>
      <table><tr><th>OPPONENT</th><th>v1</th><th>v2</th><th>DELTA</th></tr>
      ${c.perOpponent.map((r) => `<tr><td>${esc(r.opponent)}</td><td>${r.v1Score}</td><td>${r.v2Score}</td><td style="color:${r.delta >= 0 ? '#4ade80' : '#f87171'}">${r.delta >= 0 ? '+' : ''}${r.delta}</td></tr>`).join('')}</table>
    </div>
    <div class="panel"><h3 style="font-size:17px;color:#e9eff8">ORDERS CHANGED — ${c.changedOrders.length} OF 2,160 (36 DUELS × 60)</h3>
      <div class="small">First changed orders vs each opponent, mixed — replay any seed.</div>
      ${mixedChanged.map((o) => `<div class="changedrow"><b class="opp">vs ${esc(o.opponent)}</b> ${esc(o.seed)} L${o.leg}#${o.index + 1} s${o.size} c${o.ceiling}: v1 <b class="out">${esc(o.v1)}</b> → v2 <b class="out">${esc(o.v2)}</b></div>`).join('')}
      <div class="devstrip">
        <h2>ADD A BOT IN 30 SECONDS</h2>
        <div class="small">One function · s = {size, ceiling, cost, capacity, ordersLeft} · add to BOTS, plays everywhere</div>
        <pre>${esc(EXAMPLE_BOT_CODE)}</pre>
        <div class="exportline">⇅ Export / Import duel log JSON · hash verified <button class="btn" id="devOpen">Developer →</button></div>
      </div>
    </div>
  </div>
  <div class="foot"><b>What v2 changes:</b> TAKTIK raises its margin target at every scarcity level · UNDERCUT charges more for big orders · VAULTMARGIN enters thinner orders and bids to win · DICELOCK halves its pass rate 12%→6% (still never at cost) · CEILINGSNIPER widens its target window · HOARDGUARD spends a little capacity. Switch the bot above — same opponents, same seeds, honest delta either way.</div>`;
  document.getElementById('vbase').onchange = (e) => { state.versionBase = e.target.value; render(); };
  document.getElementById('devOpen').onclick = () => { state.screen = 'developer'; render(); };
}

function renderDeveloper() {
  const log = runDuel(botById(state.a), botById(state.b), state.seed);
  $app.innerHTML = `<h1 class="screen">DEVELOPER — <span>add a bot in 30 seconds</span></h1>
  <div class="grid2">
    <div class="panel"><h3>THE WHOLE BOT INTERFACE — ONE FUNCTION</h3>
<pre>// A bot is one factory returning one bid function.
// create(seed, seat, leg) -> bid(visibleState)
// visibleState = { orderIndex, ordersLeft, size,
//   ceiling, cost, capacity, leg, seat }
// Return an integer bid, or null to pass.
// Valid: bid &gt; cost (3 x size), bid &lt;= ceiling,
// capacity &gt;= size. Lowest valid bid wins;
// equal bids go to Seat A (fixed priority).</pre>
      <h3 style="margin-top:12px">EXAMPLE BOT — 4 LINES</h3>
<pre>${esc(EXAMPLE_BOT_CODE)}</pre>
      <div class="foot">Register it in <b>src/bot-interface-and-bots.js</b> BOTS list and it appears in Arena, Replay, Leaderboard and Version comparison. Deterministic only: seed any randomness from the seed argument, like DICELOCK does.</div>
    </div>
    <div class="panel"><h3>DUEL LOG — EXPORT / IMPORT JSON</h3>
      <div class="controls"><button class="btn" id="exportBtn">Export current duel log</button>
      <button class="btn" id="importBtn">Import + verify hash</button>
      <span class="small">${esc(nameOf(state.a))} vs ${esc(nameOf(state.b))} · seed ${esc(state.seed)} · hash ${log.hash}</span></div>
      <textarea id="logBox" placeholder="Export fills this box. Paste a log here and Import: the hash is recomputed and a tampered log is rejected."></textarea>
      <div class="foot" id="devMsg">${esc(state.devMsg)}</div>
      <h3 style="margin-top:10px">BUILT-IN BOTS</h3>
      <div class="small">${BOTS.map((b) => `<b style="color:#fff">${esc(b.name)}</b> — ${esc(b.character)}`).join('<br>')}</div>
    </div>
  </div>
  <div class="panel" style="margin-top:12px"><h3>EXHIBITION — INVALID-BID AUDIT DEMO · NOT RANKED, NOT IN THE LEADERBOARD</h3>
  <div class="small">Three scripted orders run through the real engine (<b>resolveOrder</b>) so the rejection rules stay auditable without dirtying ranked duels: every built-in bot now bids valid or passes (sim-verify asserts ranked invalid = 0).</div>
  ${[[{ index: 0, size: 2, ceiling: 20 }, 6, 9, 'at cost'], [{ index: 1, size: 3, ceiling: 24 }, 8, 14, 'below cost'], [{ index: 2, size: 1, ceiling: 12 }, 13, 5, 'above ceiling']].map(([o, bidA, bidB]) => { const r = resolveOrder(o, bidA, bidB, 24, 24); return `<div class="foot">size ${o.size} · cost ${r.cost} · ceiling ${o.ceiling} — Seat A bids <b>${bidA}</b> → <b>${esc(r.validA.reason)} ✗</b> · Seat B bids <b>${bidB}</b> → valid, wins +${r.profit} (${esc(r.reason)})</div>`; }).join('')}
  </div>`;
  document.getElementById('exportBtn').onclick = () => {
    const text = exportDuelLogJson(log);
    document.getElementById('logBox').value = text;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = `sealbreaker-${log.seed}-${log.hash}.json`; a.click(); URL.revokeObjectURL(a.href);
    state.devMsg = 'Exported. Import it back: same hash, same replay.';
    document.getElementById('devMsg').textContent = state.devMsg;
  };
  document.getElementById('importBtn').onclick = () => {
    try {
      state.imported = importDuelLogJson(document.getElementById('logBox').value);
      state.a = state.imported.botA; state.b = state.imported.botB; state.seed = state.imported.seed; state.step = 0;
      state.screen = 'replay'; render();
    } catch (err) { state.devMsg = 'Import rejected: ' + err.message; document.getElementById('devMsg').textContent = state.devMsg; }
  };
}

function render() {
  nav(); syncHash();
  (({ arena: renderArena, replay: renderReplay, leaderboard: renderLeaderboard, version: renderVersion, developer: renderDeveloper })[state.screen] || renderArena)();
}
render();
})();
