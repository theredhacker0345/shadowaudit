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

import * as fs from 'fs';
import { Finding } from './types';
import { getStoredToken } from './cta';

/**
 * Returns true if we're running inside a GitHub Actions runner.
 */
export function isGitHubActions(): boolean {
  return process.env.GITHUB_ACTIONS === 'true';
}

/**
 * Parses a location string like "routes/admin.js:45" into file and line.
 * Returns { file: 'routes/admin.js', line: 45 }.
 * If no line number, line defaults to 1.
 */
function parseLocation(location: string): { file: string; line: number } {
  const parts = location.split(':');
  const file = parts[0] || 'unknown';
  const line = parts[1] ? parseInt(parts[1], 10) : 1;
  return { file, line: isNaN(line) ? 1 : line };
}

/**
 * Emits GitHub Actions workflow command annotations for each finding.
 *
 * CRITICAL → ::error annotation (red, shows in PR diff)
 * HIGH     → ::warning annotation (yellow, shows in PR diff)
 * INFO     → skipped (no annotation — too noisy for minor issues)
 *
 * Format: ::error file=<path>,line=<line>,title=<title>::<message>
 */
export function emitAnnotations(findings: Finding[]): void {
  for (const finding of findings) {
    const { file, line } = parseLocation(finding.route.file + ':' + finding.route.line);
    const method = finding.route.method;
    const path = finding.route.path;
    const authStatus = finding.route.hasAuth ? 'has auth' : 'No authentication';

    if (finding.severity === 'CRITICAL') {
      // ::error file=routes/admin.js,line=45,title=CRITICAL Shadow Route::DELETE /api/admin/users/:id — No authentication, undocumented
      console.log(
        `::error file=${file},line=${line},title=CRITICAL Shadow Route::${method} ${path} — ${authStatus}, undocumented`
      );
    } else if (finding.severity === 'HIGH') {
      // ::warning file=routes/users.js,line=112,title=HIGH Shadow Route::PUT /api/users/:id/role — No authentication, undocumented
      console.log(
        `::warning file=${file},line=${line},title=HIGH Shadow Route::${method} ${path} — ${authStatus}, undocumented`
      );
    }
    // INFO findings are skipped — too noisy for workflow annotations
  }
}

/**
 * Appends a markdown summary table to $GITHUB_STEP_SUMMARY.
 *
 * Only includes CRITICAL and HIGH findings (INFO is too noisy for the
 * summary table). If there are no critical/high findings, no summary
 * is written (keeps the summary page clean for passing scans).
 *
 * The table includes a link to the dashboard if a token is stored.
 */
export function writeStepSummary(findings: Finding[]): void {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;

  // Filter to CRITICAL + HIGH only
  const criticalAndHigh = findings.filter(
    f => f.severity === 'CRITICAL' || f.severity === 'HIGH'
  );
  if (criticalAndHigh.length === 0) return;

  const rows = criticalAndHigh.map(f => {
    const emoji = f.severity === 'CRITICAL' ? '🔴' : '🟠';
    const authIcon = f.route.hasAuth ? '✅' : '❌';
    return `| ${emoji} ${f.severity} | ${f.route.method} | \`${f.route.path}\` | ${authIcon} |`;
  }).join('\n');

  const token = getStoredToken();
  const dashboardUrl = token !== 'YOUR_TOKEN'
    ? `https://shadowaudit-dashboard.arifubaid0345.workers.dev/dashboard/${token}`
    : 'https://shadowaudit-dashboard.arifubaid0345.workers.dev';

  const markdown = `
## shadowaudit — ${criticalAndHigh.length} shadow route(s) detected

| Severity | Method | Path | Auth |
|---|---|---|---|
${rows}

[View full report →](${dashboardUrl})
`;

  try {
    fs.appendFileSync(summaryPath, markdown);
  } catch {
    // Non-fatal — the annotations are the primary feedback mechanism
  }
}

/**
 * Convenience: run both emitAnnotations and writeStepSummary if in GitHub Actions.
 * Called after the scan results are printed.
 */
export function runGitHubActionsIntegration(findings: Finding[]): void {
  if (!isGitHubActions()) return;
  emitAnnotations(findings);
  writeStepSummary(findings);
}
