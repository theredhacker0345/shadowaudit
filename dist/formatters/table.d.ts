import { ComparisonResult, Config } from '../types';
/**
 * Renders the full scan report to the terminal as a colored table + summary.
 *
 * Layout:
 *   1. Header banner
 *   2. (if no findings) green success message, return early
 *   3. Findings table (cli-table3) with severity / OWASP / method / path / file / line / auth
 *   4. Summary box with stats, severity counts, and risk score
 *   5. Recommendation line (red fail / yellow review)
 */
export declare function formatTable(result: ComparisonResult, _config: Config): void;
export default formatTable;
//# sourceMappingURL=table.d.ts.map