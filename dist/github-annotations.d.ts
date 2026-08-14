/**
 * GitHub Actions integration — workflow annotations + step summary.
 *
 * v1.5.0: When running inside GitHub Actions (process.env.GITHUB_ACTIONS === 'true'),
 * this module emits:
 *
 *   1. ::error annotations for CRITICAL findings
 *      → shows red error annotations in the PR diff and Files Changed tab
 *   2. ::warning annotations for HIGH findings
 *      → shows yellow warning annotations in the PR diff
 *   3. A markdown table appended to $GITHUB_STEP_SUMMARY
 *      → renders a summary table on the Actions run summary page
 *
 * Annotation format (GitHub Actions workflow commands):
 *   ::error file=<path>,line=<line>,title=<title>::<message>
 *   ::warning file=<path>,line=<line>,title=<title>::<message>
 *
 * The file path is extracted from the finding's location field which has
 * the format "routes/admin.js:45" — we split on ':' to get file and line.
 */
import { Finding } from './types';
/**
 * Returns true if we're running inside a GitHub Actions runner.
 */
export declare function isGitHubActions(): boolean;
/**
 * Emits GitHub Actions workflow command annotations for each finding.
 *
 * CRITICAL → ::error annotation (red, shows in PR diff)
 * HIGH     → ::warning annotation (yellow, shows in PR diff)
 * INFO     → skipped (no annotation — too noisy for minor issues)
 *
 * Format: ::error file=<path>,line=<line>,title=<title>::<message>
 */
export declare function emitAnnotations(findings: Finding[]): void;
/**
 * Appends a markdown summary table to $GITHUB_STEP_SUMMARY.
 *
 * Only includes CRITICAL and HIGH findings (INFO is too noisy for the
 * summary table). If there are no critical/high findings, no summary
 * is written (keeps the summary page clean for passing scans).
 *
 * The table includes a link to the dashboard if a token is stored.
 */
export declare function writeStepSummary(findings: Finding[]): void;
/**
 * Convenience: run both emitAnnotations and writeStepSummary if in GitHub Actions.
 * Called after the scan results are printed.
 */
export declare function runGitHubActionsIntegration(findings: Finding[]): void;
//# sourceMappingURL=github-annotations.d.ts.map