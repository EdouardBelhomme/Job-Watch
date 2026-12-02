/** Entry point: parses the command line and runs the daily pipeline. */
import { parseCliOptions } from './cli.js';
import { runPipeline } from './run.js';

try {
  await runPipeline(parseCliOptions(process.argv.slice(2)));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
