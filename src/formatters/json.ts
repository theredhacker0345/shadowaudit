import { ComparisonResult, Finding } from '../types';
// Read version dynamically from package.json so formatters stay in sync
// with the published version. resolveJsonModule is enabled in tsconfig.json.
// eslint-disable-next-line @typescript-eslint/no-var-requires
import { version } from '../../package.json';

const TOOL_VERSION: string = version;

/**
 * Maps a Finding to the JSON output shape used by the `--format json` output.
 * Flattens the nested `route` sub-object into top-level fields for easier
 * consumption by downstream tooling (CI dashboards, log aggregators).
 */
function findingToJson(finding: Finding) {
  return {
    severity: finding.severity,
    method: finding.route.method,
    path: finding.route.path,
    file: finding.route.file,
    line: finding.route.line,
    hasAuth: finding.route.hasAuth,
    // v1.7.0: expose the advanced auth context fields so downstream tooling
    // (CI dashboards, log aggregators) can distinguish [env-only] /
    // [controller-auth] / [upstream-auth] from true [no auth] findings.
    envOnly: finding.route.envOnly ?? false,
    controllerAuth: finding.route.controllerAuth ?? false,
    upstreamAuth: finding.route.upstreamAuth ?? false,
    reason: finding.reason,
  };
}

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
export function formatJson(result: ComparisonResult, exitCode = 0): string {
  const payload = {
    scanMeta: {
      tool: 'shadowaudit',
      version: TOOL_VERSION,
      timestamp: new Date().toISOString(),
      stats: result.stats,
      exitCode,
    },
    findings: result.findings.map(findingToJson),
    documentedRoutes: result.documentedRoutes,
  };

  return JSON.stringify(payload, null, 2);
}

export default formatJson;
