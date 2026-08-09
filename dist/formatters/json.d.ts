import { ComparisonResult } from '../types';
/**
 * Builds the JSON output string for `--format json`.
 *
 * Shape:
 *   {
 *     "scanMeta": { tool, version, timestamp, stats, exitCode },
 *     "findings": [{ severity, method, path, file, line, hasAuth, reason }],
 *     "documentedRoutes": [{ method, path }]
 *   }
 *
 * v0.5.0: Added exitCode field so CI scripts can parse the result without
 * checking $? separately.
 *
 * Indented with 2 spaces for human readability; safe to pipe through `jq`.
 */
export declare function formatJson(result: ComparisonResult, exitCode?: number): string;
export default formatJson;
//# sourceMappingURL=json.d.ts.map