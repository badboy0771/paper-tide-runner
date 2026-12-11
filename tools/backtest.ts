// Offline backtest of strategy.ts on the kit's dev window with the local engine port.
// Dev tool only; the grader never runs this file.
//
//   node tools/backtest.ts <kit dir> ['{"takeProfit":0.8}'] [--trips]
//
// Prints net PnL, fills, coins, drawdown and reject reasons; --trips lists every round trip.

import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';

const kit = process.argv[2];
if (kit === undefined) {
  console.error('usage: node tools/backtest.ts <kit dir> [params json] [--trips]');
  process.exit(2);
}
const overrides = process.argv[3] !== undefined && process.argv[3].startsWith('{') ? (JSON.parse(process.argv[3]) as Partial<Params>) : {};
const ds = loadDataset(kit);
const hello = makeHello(phaseSeed('pilot-pumpfun-replay', 'dev', ds.sha256));
const params = { ...DEFAULT_PARAMS, ...overrides };
const sol = (x: bigint) => (Number(x) / 1e9).toFixed(6);
const run = (label: string, bot: ReturnType<typeof createStrategy>, opts?: Parameters<typeof simulate>[3]) => {
  const r = simulate(ds, hello, bot, opts);
  console.log(
    `${label} net ${sol(r.netPnl)} SOL fills ${r.fills} coins ${r.mints} trips ${r.trips.length} wins ${r.trips.filter((t) => t.pnl > 0n).length} dd ${r.maxDrawdown.toFixed(4)} rejected ${r.rejected} ${JSON.stringify(r.rejectReasons)} failed ${r.failed}`,
  );
  return r;
};
const r = run('base  ', createStrategy(params));
run('no-fail', createStrategy(params), { failKey: null });
run('2x-fees', createStrategy(params), { feeMultiplier: 2n });
if (process.argv.includes('--trips')) {
  const sorted = [...r.trips].sort((a, b) => Number(b.pnl - a.pnl));
  for (const t of sorted.slice(0, 8)) console.log('TOP', t.mint.slice(0, 8), sol(t.pnl));
  for (const t of sorted.slice(-8)) console.log('BOT', t.mint.slice(0, 8), sol(t.pnl));
}
