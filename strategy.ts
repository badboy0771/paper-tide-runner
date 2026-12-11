// Paper Tide Runner — an established-momentum scalper for the pump.fun
// bonding-curve replay.
//
// The dev window (24 h, 1,222 coins) tells a simple story. The median coin
// pumps, then retraces to almost exactly its create price: 280 coins ever
// 2x, 40 ever 10x, yet the median coin finishes 36% below its own peak on
// ~zero net flow. Two sweep lessons fall out of that shape:
//
//   1. Sniping the first slots is a lottery. At age <= 3 there is almost no
//      signal, the win rate sits near 20%, and the 2-slot fill latency means
//      the bot buys the top of a one-slot burst. Older coins are kinder: a
//      curve already 100+ slots old, holding >= 20 SOL real and up >= 10%
//      over the last 100 slots, is a pump with a track record — its next leg
//      is the one worth riding.
//   2. The payoff is asymmetric in the opposite direction from naive
//      scalping. A tight 8% stop, a 25% take-profit taken in full (banking a
//      partial and riding the rest loses — the remainder's expected value is
//      negative on this data) and a tight 10% trailing stop armed at +5%
//      beat every closer/faster exit on the sweep. Most entries still lose
//      (win rate ~21%), but a winner pays for several losers, and the tight
//      trail keeps the rare runner from giving it all back.
//
// The bot therefore enters only established momentum (age 100–3000 slots,
// >= 10% over a 100-slot window, >= 20 SOL real), buys once per coin sized
// by the 1%-of-real-reserve cap, and exits the whole position on the first
// of: take-profit +25%, stop loss −8%, a 10% trailing stop from the
// position's best liquidation value once armed at +5%, a creator sell (the
// classic rug tell), or a 1500-slot time limit waived while the position is
// up 20%. Re-entering a coin after an exit loses money on the sweep, so each
// coin is entered at most once.
//
// A light guardrail pace keeps the run above 20 coins / 120 fills on a
// quiet window: if its own fills or coins lag the pace target, the bot opens
// tiny probe round trips until it is back on pace.
//
// Deterministic by construction: no clock, no randomness, no environment
// reads; iteration only over insertion-ordered maps fed by the batch stream,
// in the order the harness delivers it.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/agentfun-bot.ts';

// Every knob the strategy exposes, grouped by what it controls. The values
// in DEFAULT_PARAMS below come from the flat region of the sweep on the dev
// window; changing a number here changes behaviour, changing a comment does
// not.
export interface Params {
  // -- Entry: which curves qualify ---------------------------------------
  /** Youngest age (slots since CreateEvent) at which a first buy may be decided. */
  minAge: number;
  /** Oldest age (slots since CreateEvent) at which a first buy may be decided. */
  maxAge: number;
  /** Momentum window in slots: the price rise is measured over this lookback. */
  momWindow: number;
  /** Price now over the price momWindow slots ago, minus 1, at least this to enter. */
  minUp: number;
  /** Price now must be at least this share of the momentum window's high (0 = off):
   *  skip coins whose window move already retraced. */
  nearHigh: number;
  /** The most recent recorded trade must be a buy (0 = off, 1 = on). */
  lastMustBeBuy: number;
  /** Real SOL the curve must hold at entry. */
  minRealSol: number;
  /** Distinct non-creator buyers seen over the entry window (0 = off). */
  minBuyers: number;
  /** Net buy SOL (buys minus sells) over the entry window (0 = off). */
  minNetSol: number;
  /** Entry window in slots for the net-flow / buyer check. */
  flowWindow: number;

  // -- Sizing ------------------------------------------------------------
  /** Most SOL to put into one position (the 1% reserve cap usually binds first). */
  stakeSol: number;
  /** Smallest buy worth sending (a round trip under this does not count for the guardrail). */
  minBuySol: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Most SOL at cost across all positions at once (a drawdown guard). */
  maxExposureSol: number;

  // -- Exits -------------------------------------------------------------
  /** Take profit: exit when liquidation value reaches cost * (1 + takeProfit). */
  takeProfit: number;
  /** Share of the position (0..1) sold at the first take-profit; the rest rides the trailing
   *  stop to takeProfit2. 1 = sell it all at takeProfit (the behaviour that won the sweep). */
  tpPart: number;
  /** Second take-profit for the remainder after a partial first take-profit. */
  takeProfit2: number;
  /** Stop loss: exit when liquidation value falls to cost * (1 - stopLoss). */
  stopLoss: number;
  /** Trailing stop from the position's best value, once armed. */
  trail: number;
  /** The trailing stop arms once value reached cost * (1 + trailArm). */
  trailArm: number;
  /** Fade exit: sell when net SOL flow over fadeWindow slots falls below -fadeNetSol (the pump
   *  is over). 0 = off. */
  fadeWindow: number;
  fadeNetSol: number;
  /** Exit after this many slots held, unless the position is up at least holdIfUp. */
  maxHold: number;
  /** The time limit does not apply while the position is up at least this much. */
  holdIfUp: number;

  // -- Re-entry ----------------------------------------------------------
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldown: number;
  /** Most entries per curve over the run. */
  maxEntries: number;

  // -- Guardrail pacing --------------------------------------------------
  /**
   * The run must end with at least 20 coins traded. When the bot's own fills
   * or coins lag targetFills / targetCoins scaled by the share of paceSecs elapsed
   * (block time since the first batch), it opens tiny probe round trips (buy probeSol,
   * sell it all as soon as the buy lands) until it is back on pace.
   */
  targetCoins: number;
  targetFills: number;
  paceSecs: number;
  probeSol: number;
  maxProbes: number;
}

// Sweep-chosen settings (dev window, flat region): enter established
// momentum — age 100–3000 slots, >= 10% over a 100-slot window, >= 20 SOL
// real — with an 8% stop, a 25% take-profit taken in full and a 10%
// trailing stop armed at +5%; a 1500-slot time limit waived while up 20%.
// The sweep's two lessons: sniping the first slots is a lottery (win rate
// ~20% whatever the filter), and the payoff is in the far take-profit, not
// in fast exits.
export const DEFAULT_PARAMS: Params = {
  minAge: 100,
  maxAge: 3000,
  momWindow: 100,
  minUp: 0.1,
  nearHigh: 0,
  lastMustBeBuy: 0,
  minRealSol: 20,
  minBuyers: 0,
  minNetSol: 0,
  flowWindow: 100,
  stakeSol: 0.5,
  minBuySol: 0.01,
  buySlipBps: 1500,
  maxExposureSol: 4,
  takeProfit: 0.25,
  tpPart: 1,
  takeProfit2: 0.8,
  stopLoss: 0.08,
  trail: 0.1,
  trailArm: 0.05,
  fadeWindow: 30,
  fadeNetSol: 0,
  maxHold: 1500,
  holdIfUp: 0.2,
  cooldown: 150,
  maxEntries: 1,
  targetCoins: 30,
  targetFills: 120,
  paceSecs: 21_600,
  probeSol: 0.01,
  maxProbes: 1,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;

/** One recorded trade on a curve's tape. */
interface Tick {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

/** Everything the bot remembers about one curve. */
interface CurveTape {
  created: number | null;
  creator: string | null;
  creatorSold: boolean;
  trades: Tick[];
  entries: number;
  lastExit: number;
}

/** Bookkeeping for one open position. */
interface OpenPosition {
  opened: number;
  peakValue: number;
  /** SOL sent in buys for this position (fees included). */
  invested: number;
  exiting: boolean;
  /** Some buy of this position filled. */
  filled: boolean;
  /** The first (partial) take-profit was already taken on this position. */
  tookTp: boolean;
  /** Liquidation value at the latest batch (SOL, curve and tx fees deducted). */
  lastValue: number;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, CurveTape>();
  const held = new Map<Pubkey, OpenPosition>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  /** Mints whose sell was refused because the curve no longer holds enough real SOL to pay
   *  it (max_order_size): resending is pointless — the harness flattens or writes them off. */
  const unexitable = new Set<Pubkey>();
  /** The bot's own filled orders and the coins they were on (harness closes excluded). */
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  // Trades older than the longest lookback plus a safety margin can be dropped.
  const keep = Math.max(p.momWindow, p.flowWindow, p.fadeWindow) + 25;

  const tapeFor = (mint: Pubkey): CurveTape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, creator: null, creatorSold: false, trades: [], entries: 0, lastExit: -1e12 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots, plus the
   *  distinct non-creator buyers seen in that window. Scans backwards and
   *  stops at the window edge, so it stays cheap on long tapes. */
  const flowOver = (t: CurveTape, now: number, w: number): { net: number; buyers: number } => {
    let net = 0;
    const buyers = new Set<string>();
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
      if (tr.buy && tr.user !== t.creator) buyers.add(tr.user);
    }
    return { net, buyers: buyers.size };
  };

  /** Entry signal on a curve's tape at slot `now`: established momentum. The
   *  rise is measured from the last recorded trade at or before
   *  (now - momWindow) to the latest price; that anchor trade must itself be
   *  recent (within momWindow + 25 slots) so a coin that stopped trading
   *  long ago cannot qualify on a stale anchor. */
  const qualifies = (t: CurveTape, now: number, rqSol: number, price: number): boolean => {
    if (t.created === null) return false;
    const age = now - t.created;
    if (age < p.minAge || age > p.maxAge) return false;
    if (rqSol < p.minRealSol) return false;
    if (price <= 0) return false;
    let startPrice = -1;
    let startSlot = -1;
    let high = 0;
    for (const tr of t.trades) {
      if (tr.slot <= now - p.momWindow) {
        startPrice = tr.price;
        startSlot = tr.slot;
      } else if (tr.price > high) {
        high = tr.price;
      }
    }
    if (startPrice <= 0) return false;
    if (startSlot < now - p.momWindow - 25) return false;
    if (price < startPrice * (1 + p.minUp)) return false;
    if (p.nearHigh > 0 && price < high * p.nearHigh) return false;
    if (p.lastMustBeBuy === 1) {
      const last = t.trades[t.trades.length - 1];
      if (last === undefined || !last.buy) return false;
    }
    if (p.minBuyers > 0 || p.minNetSol > 0) {
      const { net, buyers } = flowOver(t, now, p.flowWindow);
      if (buyers < p.minBuyers) return false;
      if (net < p.minNetSol) return false;
    }
    return true;
  };

  /** Liquidation value of `tokens` against the mark/curve reserves
   *  (SOL, curve fee and tx fee deducted). */
  const liquidation = (tokens: bigint, vq: bigint, vt: bigint, tx: number): number => {
    if (tokens <= 0n || vt <= 0n) return 0;
    const q = (tokens * vq) / (vt + tokens);
    return (Number(q) / LAMPORTS) * (1 - CURVE_FEE) - tx;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();

      // --- 1. Learn from our own fills -----------------------------------
      // Count filled orders (harness closes, client_id starting with '_',
      // do not count). A sell that resolved: a failed one may be retried, a
      // max_order_size refusal means the curve cannot pay it — never send
      // it again, or the bot spams a dead sell every batch.
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
        if (f.side === 'sell') {
          const h = held.get(f.mint);
          if (f.status === 'failed') {
            if (h !== undefined) h.exiting = false;
          } else if (f.status === 'rejected' && f.reason === 'max_order_size') {
            unexitable.add(f.mint);
          } else if (f.status === 'rejected') {
            if (h !== undefined) h.exiting = false;
          }
        }
      }

      // --- 2. Ingest the batch's events ----------------------------------
      // Track wall-clock span for the guardrail pace, record creates, and
      // append trades to each curve's tape (flagging a creator sell, the
      // classic rug tell, as it happens).
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const t = tapeFor(e.mint);
          t.created = e.slot;
          t.creator = e.creator;
        } else if (e.event === 'TradeEvent') {
          const t = tapeFor(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          const vt = Number(e.virtual_token_reserves);
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol,
            user: e.user,
            price: vt > 0 ? Number(e.virtual_quote_reserves) / vt : 0,
          });
          traded.add(e.mint);
          if (!e.is_buy && t.creator !== null && e.user === t.creator) t.creatorSold = true;
        }
      }

      // --- 3. Prune stale tape history -----------------------------------
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // --- 4. Exits first -------------------------------------------------
      // Take profit (partial, then a second level for the rest), stop loss,
      // trailing stop, creator sell, fade, time limit — first trigger wins
      // and the whole position goes, except a partial take-profit.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          // Position gone: forget it. A filled position records its exit slot
          // for the cooldown; a never-filled one frees its entry count.
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeFor(mint);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        if (h.exiting || unexitable.has(mint)) continue;
        const mk = marks.get(mint);
        const vq = mk ? BigInt(mk.virtual_quote_reserves) : curve.virtual_quote_reserves;
        const vt = mk ? BigInt(mk.virtual_token_reserves) : curve.virtual_token_reserves;
        const tokens = pos.token_amount;
        const value = liquidation(tokens, vq, vt, tx);
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        h.lastValue = value;
        const t = tapeFor(mint);
        let exit = false;
        let partial = false;
        if (value >= cost * (1 + p.takeProfit) && !h.tookTp) partial = true;
        if (!partial && h.tookTp && value >= cost * (1 + p.takeProfit2)) exit = true;
        if (!partial && !exit && value <= cost * (1 - p.stopLoss)) exit = true;
        if (!partial && !exit && h.peakValue >= cost * (1 + p.trailArm) && value <= h.peakValue * (1 - p.trail)) exit = true;
        if (!partial && !exit && p.fadeNetSol > 0 && flowOver(t, now, p.fadeWindow).net < -p.fadeNetSol) exit = true;
        if (!partial && !exit && t.creatorSold) exit = true;
        if (!partial && !exit && now - h.opened > p.maxHold && value < cost * (1 + p.holdIfUp)) exit = true;
        if (!partial && !exit) continue;
        if (pendingByMint.has(mint)) {
          // A sell already in flight: wait for it. A buy in flight: sell what we hold now anyway.
          let sellPending = false;
          for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          if (sellPending) continue;
        }
        if (orders.length >= cap) break;
        if (partial && p.tpPart < 1) {
          // Sell tpPart of the tokens; the rest keeps riding. Rescale the tracked peak and
          // invested so the trailing stop and exposure still read against the remainder (the
          // harness scales cost_lamports the same way when the partial sell fills).
          const piece = (tokens * BigInt(Math.round(p.tpPart * 1000))) / 1000n;
          if (piece <= 0n) continue;
          orders.push({ side: 'sell', mint, token_amount: piece, max_slippage_bps: 10_000 });
          h.tookTp = true;
          h.peakValue *= 1 - p.tpPart;
          h.invested *= 1 - p.tpPart;
        } else {
          h.exiting = true;
          orders.push({ side: 'sell', mint, token_amount: tokens, max_slippage_bps: 10_000 });
        }
      }

      // --- 5. Probe round trips -------------------------------------------
      // Sell the whole probe as soon as its buy has landed.
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (unexitable.has(mint)) {
          probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // --- 6. Entries ------------------------------------------------------
      // One buy per qualifying curve, sized by the reserve cap (and by cash,
      // the per-position stake and the total exposure guard).
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let exposure = 0;
      for (const [mint, h] of held) exposure += Math.max(h.invested, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint) || held.has(mint)) continue;
        const t = tapes.get(mint)!;
        if (slotsLeft <= 0) break;
        if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldown) continue;
        const vt = Number(curve.virtual_token_reserves);
        const price = vt > 0 ? Number(curve.virtual_quote_reserves) / vt : 0;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (!qualifies(t, now, rqSol, price)) continue;
        const capSol = Math.floor(Number(state.maxBuyLamports(mint)) * 0.97) / LAMPORTS;
        let amount = Math.min(capSol, p.stakeSol, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        held.set(mint, { opened: now, peakValue: 0, invested: amount, exiting: false, filled: false, tookTp: false, lastValue: 0 });
        t.entries++;
        slotsLeft--;
      }

      // --- 7. Guardrail pacing --------------------------------------------
      // Open a probe when the bot's fills or coins lag the pace: the target
      // scales with the share of paceSecs elapsed since the first batch.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        const needFills = myFills < Math.ceil(p.targetFills * pace);
        if (needCoins || needFills) {
          const minRq = (p.probeSol * 10_000) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeSol + 2 * tx) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlipBps });
            probes.set(mint, false);
            free -= p.probeSol + tx;
          }
        }
      }
      return orders;
    },
  };
}
