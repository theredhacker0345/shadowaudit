import Table from 'cli-table3';
import chalk from 'chalk';
import { ComparisonResult, Config, Finding } from '../types';
import { mapFindingToOwasp, computeRiskScore, OWASP_API_TOP_10 } from '../utils/owasp';

/**
 * Truncates a string to `maxLen` characters, appending '..' if shortened.
 * Keeps the table layout stable even with very long paths or file names.
 */
function truncate(value: string, maxLen: number): string {
  if (value.length <= maxLen) return value;
  return value.slice(0, maxLen - 2) + '..';
}

const SEVERITY_RANK: Record<Finding['severity'], number> = {
  CRITICAL: 0,
  HIGH: 1,
  INFO: 2,
};

/**
 * Sort findings for terminal display:
 *   1. CRITICAL first, then HIGH, then INFO
 *   2. Within same severity: alphabetical by path
 *
 * Returns a new array — does not mutate the input.
 */
function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => {
    const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rankDiff !== 0) return rankDiff;
    if (a.route.path !== b.route.path) {
      return a.route.path < b.route.path ? -1 : 1;
    }
    return 0;
  });
}

function severityCell(severity: Finding['severity']): string {
  switch (severity) {
    case 'CRITICAL':
      return chalk.red.bold('CRITICAL');
    case 'HIGH':
      return chalk.yellow.bold('HIGH');
    case 'INFO':
      return chalk.blue('INFO');
    default:
      return severity;
  }
}

function authCell(route: import('../types').Route): string {
  // v1.7.0: 5 possible auth statuses, color-coded:
  //   [auth]            green   - route-level auth middleware detected
  //   [upstream-auth]   blue    - auth applied globally via app.use() before router
  //   [controller-auth] blue    - auth checked inside handler body
  //   [env-only]        yellow  - route only mounted in dev/test env
  //   [no auth]         red     - no auth detected at any level
  if (route.hasAuth) return chalk.green('[auth]');
  if (route.upstreamAuth) return chalk.blue('[upstream-auth]');
  if (route.controllerAuth) return chalk.blue('[controller-auth]');
  if (route.envOnly) return chalk.yellow('[env-only]');
  return chalk.red('[no auth]');
}

function owaspCell(finding: Finding): string {
  const cat = mapFindingToOwasp(
    finding.severity,
    finding.reason,
    finding.route.method,
    finding.route.path,
    finding.route.hasAuth,
  );
  if (!cat) return chalk.gray('—');
  return chalk.magenta(`${cat.id} (${cat.shortName})`);
}

function pad(str: string, width: number): string {
  // Visible-length pad (chalk color codes are zero-width in the terminal
  // but cli-table3 measures string length, not visible length, so this
  // keeps the box drawing aligned).
  if (str.length >= width) return str;
  return str + ' '.repeat(width - str.length);
}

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
export function formatTable(
  result: ComparisonResult,
  _config: Config,
): void {
  // SECTION 1 — Header
  console.log(
    '╔══════════════════════════════════════════════╗',
  );
  console.log(
    '║           shadowaudit — Scan Report          ║',
  );
  console.log(
    '╚══════════════════════════════════════════════╝',
  );

  // SECTION 2 — No findings → success message, early return
  if (result.findings.length === 0) {
    console.log(
      chalk.green(
        '✓ No shadow API routes detected. All routes are documented in your OpenAPI spec.',
      ),
    );
    // Even with 0 findings, show the risk score (will be 100/LOW RISK)
    const risk = computeRiskScore(result.stats);
    console.log(
      chalk[risk.color].bold(
        `Risk Score: ${risk.score}/100 — ${risk.band}`,
      ),
    );
    return;
  }

  // SECTION 3 — Findings table
  const table = new Table({
    head: [
      'SEVERITY',
      'OWASP',
      'METHOD',
      'PATH',
      'FILE',
      'LINE',
      'AUTH',
    ],
    colWidths: [10, 16, 8, 26, 26, 6, 16],
    style: { head: ['white'] },
  });

  const sorted = sortFindings(result.findings);
  for (const finding of sorted) {
    table.push([
      severityCell(finding.severity),
      owaspCell(finding),
      chalk.cyan(finding.route.method),
      truncate(finding.route.path, 30),
      truncate(finding.route.file, 30),
      String(finding.route.line),
      authCell(finding.route),
    ]);
  }

  console.log(table.toString());

  // SECTION 4 — Summary box (now includes risk score)
  const { stats } = result;
  const risk = computeRiskScore(stats);
  const boxWidth = 43; // inner width of the summary box
  const line = (label: string, value: string | number): string => {
    const content = `${label}${value}`;
    const padded = pad(content, boxWidth);
    return `│  ${padded}│`;
  };
  const divider = `│  ${'─'.repeat(boxWidth - 2)}  │`;

  console.log(`┌${'─'.repeat(boxWidth + 2)}┐`);
  console.log(line('SCAN SUMMARY', ''));
  console.log(line('Total routes scanned : ', stats.total));
  console.log(line('Documented           : ', stats.documented));
  console.log(line('Undocumented         : ', stats.undocumented));
  console.log(divider);
  console.log(line('🔴 CRITICAL          : ', stats.critical));
  console.log(line('🟡 HIGH              : ', stats.high));
  console.log(line('🔵 INFO              : ', stats.info));
  console.log(divider);
  console.log(line('Risk Score           : ', `${risk.score}/100`));
  console.log(line('Risk Band            : ', risk.band));
  console.log(`└${'─'.repeat(boxWidth + 2)}┘`);

  // SECTION 5 — Recommendation line
  if (stats.critical > 0) {
    console.log(
      chalk.red.bold(
        `⛔ Pipeline will FAIL — ${stats.critical} critical shadow route(s) detected`,
      ),
    );
  } else if (stats.high > 0) {
    console.log(
      chalk.yellow(
        `⚠️  Review required — ${stats.high} undocumented route(s) with auth detected`,
      ),
    );
  }

  // SECTION 6 — OWASP Top 10 reference footer
  // Show a brief OWASP category reference so users can look up the IDs.
  // Only show categories that appear in this scan's findings.
  const usedCategories = new Set<string>();
  for (const f of result.findings) {
    const cat = mapFindingToOwasp(f.severity, f.reason, f.route.method, f.route.path, f.route.hasAuth);
    if (cat) usedCategories.add(cat.id);
  }

  if (usedCategories.size > 0) {
    console.log('');
    console.log(chalk.gray('── OWASP API Security Top 10 (2023) mappings in this scan ──'));
    for (const id of Array.from(usedCategories).sort()) {
      const cat = OWASP_API_TOP_10[id];
      if (cat) {
        console.log(chalk.magenta(`  ${cat.id}: ${cat.name} (${cat.shortName})`));
        console.log(chalk.gray(`       ${cat.description}`));
      }
    }
    console.log(chalk.gray('  Reference: https://owasp.org/API-Security/editions/2023/en/0x11-t10/'));
  }
}

export default formatTable;
