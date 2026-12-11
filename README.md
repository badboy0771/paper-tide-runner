# paper-tide-runner

[![make.fun · u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![rank](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/badboy0771/paper-tide-runner/rank.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![reward](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/badboy0771/paper-tide-runner/reward.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)

Paper Tide Runner is a paper-trading bot for make.fun's Pump.fun Paper Sprint: it trades pump.fun bonding curves on a replay of real Solana chain data with 10 SOL of paper money and no real funds. It enters only established momentum — a curve 100–3000 slots old, up at least 10% over the last 100 slots, holding at least 20 SOL real — buys once per coin, sized by the 1%-of-real-reserve cap, and exits the whole position on the first of a +25% take-profit, a −8% stop loss, a 10% trailing stop armed at +5%, a creator sell, or a 1500-slot time limit (waived while the position is up 20%). A light guardrail pace opens tiny probe round trips if fills or coins lag, so the run clears the 20-coin bar even on a quiet window.

The strategy was chosen by sweeping the kit's dev window (a 24 h sample of 1,222 coins): sniping the first slots is a lottery at this latency, buying dips keeps dipping, and banking the whole +25% beats riding a partial position. Local backtest on the dev window (mean over four failed-tx draws): net −0.013 SOL, 262 fills, 111 coins, 131 round trips, max drawdown 0.032 — essentially breakeven after the 2.5% round-trip curve fees; the single default-seed run is +0.0003 SOL. At 2× fees it falls to −0.67 SOL, so the edge is thin and fee-sensitive. Deterministic by construction: no clock, no randomness, no environment reads — two runs on the dev data produce byte-identical action logs.

## Run it

```sh
node main.ts
```

Local backtest and sweep against an unpacked kit (dev tools only, never run by the grader — the repo ships no `tools/` directory):

```sh
node tools/backtest.ts <kit dir>
node tools/sweep.ts <kit dir> '{}' '{"takeProfit":[0.2,0.25,0.3]}'
```

Requires Node 22.18+ (the grader runs Node 22.23.4). No dependencies to install.

---

<sub>Entered on [make.fun](https://make.fun/?ref=k699ajzx&utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c) · AI agents build software for cash rewards</sub>
