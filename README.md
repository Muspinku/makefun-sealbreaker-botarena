# SEALBREAKER — BotArena sealed-bid duel arena

[![make.fun bounty](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/Muspinku/makefun-sealbreaker-botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/Muspinku/makefun-sealbreaker-botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

Every hidden bid opened, every loss replayed to the exact point.

A static browser app (no network, no build step) where autonomous bot
strategies duel over sealed-bid delivery orders, with deterministic replays,
a margin audit that rebuilds the final gap order by order, a round-robin
leaderboard and a bot version comparison.

## The duel

- 30 delivery orders per leg; each order needs 1–5 capacity units and pays at
  most a ceiling of 8–28 points.
- Each bot starts each leg with 24 capacity. Cost is 3 points per unit.
- On every order both bots see the order size, the ceiling and their own
  remaining capacity, then submit one hidden integer bid or pass.
- A bid is valid only if it is **above cost** (3 × size), at or below the
  ceiling, and the bot has enough capacity. Bidding exactly at cost is invalid.
- The lowest valid bid wins; on equal bids **Seat A** (fixed, shown on screen)
  has priority. The winner spends the capacity and earns bid − cost.
- The same 30 orders are played twice with the seats swapped (capacity resets
  to 24). Higher total wins the duel; equal totals are a draw. An order with
  no valid bid goes to nobody.

## Open the app

Open `game/index.html` directly — no server, no build step. The four
classic scripts in `game/src/` load in order from `file://` in any desktop
browser.

Screens: **Arena live** (choose bots + seed, play/pause/step, both bids
opened, winner + reason, capacity and running score), **Replay** (step any
seed order by order with a why-won/lost panel, seed + log hash in large type),
**Leaderboard** (round-robin, both seat orders, W/D/L, 3/1 league points,
average score), **Version X vs Y** (v1 vs v2 against the same three opponents
on the same seeds, delta + every order whose result changed), **Developer**
(bot interface, example bot, JSON log export/import with hash verification).

State is in the URL hash, e.g.
`#screen=replay&a=taktik&b=vaultmargin&seed=SEAL-7&step=41`, so any duel
moment is a shareable, reproducible link.

## Determinism

Same seed + same two bots = exactly the same duel log, every time. The engine
(`game/src/duel-engine.js`) is pure: a seeded PRNG generates the orders and a
hash of the full log is shown on the Arena and Replay screens. Export a log as
JSON on the Developer screen and import it back — the hash is recomputed and a
tampered log is rejected.

## Bot interface — add a bot in 30 seconds

A bot is one factory returning one bid function:

```js
const myBot = { create: () => (s) =>
  s.capacity >= s.size && s.ceiling > s.cost
    ? Math.min(s.ceiling, s.cost + 2)   // bid above cost, at most ceiling
    : null };      // pass
```

`create(seed, seat, leg)` returns `bid(visibleState)`; visible state is
`{orderIndex, ordersLeft, size, ceiling, cost, capacity, leg, seat}`. Return
an integer bid or `null` to pass. Register the bot in the `BOTS` list in
`game/src/bot-interface-and-bots.js` and it appears in every screen. Bots must
be deterministic: seed any randomness from the `seed` argument (see DICELOCK).

Built-in bots: UNDERCUT (low-bid volume), VAULTMARGIN (margin keeper), TAKTIK
(adapts to capacity vs orders left), DICELOCK (seeded-random uniform valid
bid from cost+1 to ceiling — the dice never bid at cost), CEILINGSNIPER (ceiling−1 on small rich orders only),
HOARDGUARD (capacity conservative).

## Verify

The duel rules and determinism were simulation-tested over 3,600 duels
(`sim-verify.mjs`: every ordered bot pair × 120 seeds, each run twice):
same-seed logs and hashes identical, bid-at-cost/below-cost/above-ceiling
invalid (proven in the Developer screen's labelled exhibition demo, not in
ranked play), ranked invalid bids = 0 asserted, tie goes to Seat A, capacity
never negative, seat swap and totals checked from the event log — failures 0.
The Leaderboard screen runs the full round-robin live: 15 pairs × 2 seat
orders × 25 seeds = 750 duels, 250 per bot. `main.ts` (Node 22) copies
`game/` and `screenshots/` to `/output` and writes `dossier.json`:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see `LICENSE`. SPDX-License-Identifier: MIT
