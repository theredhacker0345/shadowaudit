import { ComparisonResult } from '../types';
/**
 * Builds the JSON output string for `--format json`.
 *
 * Shape:
 *   {
 *     "scanMeta": { tool, version, timestamp, stats },
 *     "findings": [{ severity, method, path, file, line, hasAuth, reason }],
 *     "documentedRoutes": [{ method, path }]
 *   }
 *
 * Indented with 2 spaces for human readability; safe to pipe through `jq`.
 */
export declare function formatJson(result: ComparisonResult): string;
export default formatJson;
//# sourceMappingURL=json.d.ts.map