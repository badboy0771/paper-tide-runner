// Paper Tide Runner — entry point for the pump.fun bonding-curve replay.
// The strategy lives in strategy.ts; the SDK shim is vendored in vendor/.
// Run with: node main.ts

import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';
import { runBot } from './vendor/agentfun-bot.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
