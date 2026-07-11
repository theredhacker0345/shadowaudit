import { ComparisonResult } from '../types';
/**
 * Builds a SARIF 2.1.0 report string for `--format sarif`.
 *
 * SARIF (Static Analysis Results Interchange Format) is the standard format
 * consumed by GitHub Code Scanning, Azure DevOps, and other CI security
 * dashboards. The output is a single JSON document with a fixed shape:
 *
 *   - $schema: schemastore URL
 *   - version: "2.1.0"
 *   - runs: [{
 *       tool: { driver: { name, version, informationUri, rules[] } },
 *       results: [{ ruleId, level, message, locations[] }]
 *     }]
 *
 * Indented with 2 spaces for readability.
 */
export declare function formatSarif(result: ComparisonResult): string;
export default formatSarif;
//# sourceMappingURL=sarif.d.ts.map