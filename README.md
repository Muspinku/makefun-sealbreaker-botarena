# SEALBREAKER — BotArena sealed-bid duel arena

[![make.fun bounty](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/Muspinku/makefun-sealbreaker-botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/Muspinku/makefun-sealbreaker-botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

**Margin audit, determinism proof, and a hash you can check yourself — every hidden
bid opened, every loss replayed to the exact point.** Two bots duel over 30 delivery
orders, then swap seats and replay the identical 30 orders — 60 orders, one seed,
one hash (`74788FD7B0B2FE78` for the default duel). If you lost, SEALBREAKER shows
you the exact order, the exact point, and the exact reason. Honest negative included:
champion HOARDGUARD (654 pts) does **not** have the highest average score (190.5 vs
VAULTMARGIN's 194.3) — it wins on league points, and the leaderboard shows you why
instead of hiding it.

![SEALBREAKER arena — TAKTIK vs DICELOCK, seed SEAL-2, hash 74788FD7B0B2FE78, final 138–95](screenshots/1-arena.jpg)

## Proof numbers — one set, everywhere

The same numbers in the arena, replay, leaderboard, version screen, screenshots,
and this README. Re-run any of them; if one differs, something changed.

| Proof | Number |
|---|---|
| Default duel | TAKTIK vs DICELOCK, seed `SEAL-2`, final **138–95**, hash `74788FD7B0B2FE78` |
| Turning point | order **#44** (leg 2 #14) — replay scrub and waterfall agree |
| Version delta | TAKTIK v1 **4207** → TAKTIK v2 **4575**, delta **+368**, changed orders **608 / 2,160** |
| Leaderboard | **750** duels, champion **HOARDGUARD 654** pts, margin **+60** |
| Validity | **45,000** orders resolved, invalid **0** for every bot |
| Engine check | `node sim-verify.mjs` → **3,600** duels, failures **0** |

## Open it in 30 seconds

No build, no server, no network. Open **`game/index.html`** in any browser
(double-click works — classic scripts, `file://`-safe), then press the big yellow
**▶ Play**. The default duel (TAKTIK vs DICELOCK, seed `SEAL-2`) is already loaded:
both opened bids, the order winner, remaining capacity, running score, the
seat-swapped leg, and the final banner are readable in one glance.

Prefer a local server? `cd game && python3 -m http.server 8080`, then open
`http://localhost:8080`.

## The duel

- Each order has a delivery **size** (1–5 units), a **ceiling**, and a **cost** of
  3 per unit. Both bots submit a **sealed bid**; then both seals open.
- A bid is valid only if it is an integer **above cost** (bidding at cost is
  invalid), at or below the ceiling, and the bot still has capacity for the size.
  Passing (`null`) is always legal.
- The **lowest valid bid wins**; profit = bid − cost; the winner spends capacity
  equal to the size. Equal bids go to **Seat A** (fixed tie priority).
- Capacity is 24 per leg and resets between legs. Leg 2 swaps the seats over the
  identical order sequence, so seat advantage is measured, not hidden.

## What you can do — brief checklist

| Brief requirement | Where it lives |
| --- | --- |
| Live arena, readable in 10 seconds | **Arena live** — default duel loaded, Play is the biggest button, both bids + winner + capacity + running score + leg/seat-swap + final banner in one view |
| Replay any order, why it was won/lost | **Replay** — scrub all 60 orders (slider, timeline, ←/→ keys), headline + detail per order, audit trail around it |
| Margin audit | **Replay** — waterfall of the cumulative gap order by order, turning point marked (`order #X, gap Y`), biggest swings, audit rebuilds the final gap exactly |
| Leaderboard | **Leaderboard** — round-robin, both seat orders, 25 seeds = 750 duels; W/D/L, points 3/1, average score, invalid column (**0 for every bot, DICELOCK included** — seeded dice always bid valid or pass, never at cost), stated tie-break |
| Head-to-head | **Leaderboard** — 6×6 W-D-L matrix over 50 duels per pair; click any cell to replay that pair |
| Version comparison | **Version X vs Y** — pick any two bots/versions, same 3 opponents, same 12 seeds, score delta + per-opponent/per-seed tables, identical-tasks task-hash proof, and a representative changed-order sample (including orders where the new version is worse); click a changed order to jump into its replay |
| Add your own bot | **Developer** — paste a bid function, it is validated in two test duels (zero invalid bids, deterministic) or rejected with the exact failing order; then it is selectable in the Arena. **Timeout guard:** pasted code is screened in a Web Worker and terminated after 1,000 ms if it hangs, unconditional infinite loops are refused up front, and every bid in play is timed (50 ms/bid) — a stuck bot is stopped with a named timeout, it cannot freeze the Arena |
| Export / import duel log | **Developer** — JSON export; import recomputes the hash and rejects a tampered log with a clear message |
| Bot identity | Every bot card: one-line strategy, risk profile, signature move; the **SEAL OPENED** stamp lands when bids open |
| Determinism | Same seed = same orders, same log, same hash — arena and replay show the identical seed + hash |
| Accessibility | Arrow-key stepping, visible focus, high-contrast small text, `prefers-reduced-motion` respected |

Screenshots: [arena](screenshots/1-arena.jpg) · [replay](screenshots/2-replay.jpg) ·
[leaderboard](screenshots/3-leaderboard.jpg) · [version comparison](screenshots/4-version.jpg)
— all real renders of this app, seed and hash readable in the first two.

## Determinism

Orders come from a seeded PRNG; bots see only the visible state
`{orderIndex, ordersLeft, size, ceiling, cost, capacity, leg, seat}`.
The default duel is the patokan: **TAKTIK vs DICELOCK, seed `SEAL-2`,
hash `74788FD7B0B2FE78`, final 138–95** — in the arena, in the replay, and in the
test suite. Re-run it anywhere; if the hash differs, something changed.

## Bot interface — add a bot in 30 seconds

```js
(s) => s.capacity >= s.size && s.ceiling > s.cost
  ? Math.min(s.ceiling, s.cost + 2)   // bid above cost, at most ceiling
  : null
```

Paste that exact function (any `(s) => bid|null`) into the **Developer** page, name
it, and press **Add bot + validate**. Valid bots appear in every bot selector;
invalid or non-deterministic bots are rejected with the exact order and reason.
A bot that hangs is rejected by the timeout guard (worker screening, 1,000 ms;
50 ms per bid in play) instead of freezing the page.
Seed any randomness from the `create(seed, seat, leg)` argument, like DICELOCK does.

## Verify — one command

```sh
node sim-verify.mjs
```

Runs **3,600 duels** (every ordered pair × 120 seeds, each run twice) plus named
rule tests: bid-at-cost invalid, tie to Seat A, seat swap, capacity never
negative, tampered-log hash rejection, leaderboard coherence, and the offline
`file://` bundle check. Expected result: **`"duels": 3600, "failures": 0`**.

The entry hand-in is also one command from a clean checkout — it writes
`game/`, `screenshots/`, and `dossier.json` to the output directory, no manual steps:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see [LICENSE](LICENSE).
