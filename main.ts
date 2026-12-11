// Paper Tide Runner: early-leg scalper for the pump.fun bonding-curve replay.
// Strategy lives in strategy.ts; the SDK shim is vendored in vendor/.

import { runBot } from './vendor/agentfun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
