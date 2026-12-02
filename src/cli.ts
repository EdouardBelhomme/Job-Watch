/** Command-line options of a run. */
import { searchConfig } from '../config/search.js';

export interface RunOptions {
  /** Writes the mail to out/ instead of sending it; seen.json is left unchanged. */
  dryRun: boolean;
  /** Sends today's mail with a [TEST] subject; seen.json is left unchanged. */
  sendTest: boolean;
  /** Treats every job as new, even those already sent. */
  ignoreSeen: boolean;
  /** Days to look back; sources only return ads that are still open. */
  lookbackDays: number;
}

type BooleanOption = 'dryRun' | 'sendTest' | 'ignoreSeen';

const FLAGS: Record<string, BooleanOption> = {
  '--dry-run': 'dryRun',
  '--send-test': 'sendTest',
  '--ignore-seen': 'ignoreSeen',
};

const LOOKBACK_PREFIX = '--lookback-days=';
const MAX_LOOKBACK_DAYS = 365;

export const USAGE =
  'Usage: npm run dev -- [--dry-run | --send-test] [--ignore-seen] [--lookback-days=N]';

function parseLookbackDays(value: string): number {
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1 || days > MAX_LOOKBACK_DAYS) {
    throw new Error(`--lookback-days must be an integer from 1 to ${MAX_LOOKBACK_DAYS}`);
  }
  return days;
}

function applyOption(options: RunOptions, arg: string): void {
  if (Object.hasOwn(FLAGS, arg)) {
    options[FLAGS[arg]!] = true;
  } else if (arg.startsWith(LOOKBACK_PREFIX)) {
    options.lookbackDays = parseLookbackDays(arg.slice(LOOKBACK_PREFIX.length));
  } else {
    throw new Error(`Unknown option ${arg}. ${USAGE}`);
  }
}

/** Throws on an unknown option or on options that cannot be combined. */
export function parseCliOptions(
  args: string[],
  defaultLookbackDays = searchConfig.lookbackDays,
): RunOptions {
  const options: RunOptions = {
    dryRun: false,
    sendTest: false,
    ignoreSeen: false,
    lookbackDays: defaultLookbackDays,
  };
  for (const arg of args) applyOption(options, arg);
  if (options.dryRun && options.sendTest) {
    throw new Error('--dry-run and --send-test cannot be combined');
  }
  return options;
}
