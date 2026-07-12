import { ComparisonResult, Config } from '../types';
import { formatTable } from './table';
import { formatJson } from './json';
import { formatSarif } from './sarif';

/**
 * Dispatches to the appropriate formatter based on `config.format`.
 *
 *   - 'table' → colored terminal table + summary box (default)
 *   - 'json'  → indented JSON to stdout (for piping into jq / log aggregators)
 *   - 'sarif' → SARIF 2.1.0 JSON to stdout (for GitHub Code Scanning)
 *   - default → fall back to table
 *
 * Table writes directly to console.log (it builds a live colored table).
 * JSON and SARIF return strings, so we console.log them here to keep the
 * call site in main() uniform.
 */
export function runFormatter(
  result: ComparisonResult,
  config: Config,
  exitCode = 0,
): void {
  switch (config.format) {
    case 'json':
      console.log(formatJson(result, exitCode));
      break;
    case 'sarif':
      console.log(formatSarif(result));
      break;
    case 'table':
    default:
      formatTable(result, config);
      break;
  }
}

export { formatTable } from './table';
export { formatJson } from './json';
export { formatSarif } from './sarif';

export default runFormatter;
