import { ComparisonResult, Finding } from '../types';
import { logger } from '../utils/logger';

/**
 * Context required to post a comment back to a GitHub PR via the REST API.
 *
 *   token     — GitHub auth token (typically `${{ github.token }}`)
 *   owner     — repo owner (e.g. "darkmaster0345")
 *   repo      — repo name (e.g. "shadow-Audit")
 *   prNumber  — pull request number to comment on
 */
export interface GitHubContext {
  token: string;
  owner: string;
  repo: string;
  prNumber: number;
}

const SEVERITY_ICON: Record<Finding['severity'], string> = {
  CRITICAL: '🔴',
  HIGH: '🟡',
  INFO: '🔵',
};

/**
 * Builds the markdown body for a PR comment summarizing the scan results.
 *
 * Exported separately from `postPRComment` so tests can verify the rendered
 * markdown without making real HTTP calls.
 *
 * Layout:
 *   1. Header
 *   2. (no findings) success message + footer
 *   2. (findings) warning line + findings table + summary block +
 *      optional pipeline-fail block + footer
 */
export function buildCommentBody(result: ComparisonResult): string {
  const lines: string[] = [];

  // Header
  lines.push('## 🔍 shadowaudit Scan Results');
  lines.push('');

  if (result.findings.length === 0) {
    lines.push(
      '✅ **No shadow API routes detected.** All routes are documented in your OpenAPI spec.',
    );
    lines.push('');
  } else {
    // Warning line
    lines.push(
      `⚠️ **${result.findings.length} undocumented route(s) detected**`,
    );
    lines.push('');

    // Findings table
    lines.push(
      '| Severity | Method | Path | File | Line | Auth |',
    );
    lines.push(
      '|----------|--------|------|------|------|------|',
    );

    for (const finding of result.findings) {
      const icon = SEVERITY_ICON[finding.severity] ?? '';
      const authIcon = finding.route.hasAuth ? '✅' : '❌';
      lines.push(
        `| ${icon} ${finding.severity} | ${finding.route.method} | ${finding.route.path} | ${finding.route.file} | ${finding.route.line} | ${authIcon} |`,
      );
    }
    lines.push('');

    // Summary block
    lines.push('**Summary**');
    lines.push(`- Total routes scanned: ${result.stats.total}`);
    lines.push(`- Documented: ${result.stats.documented}`);
    lines.push(`- Undocumented: ${result.stats.undocumented}`);
    lines.push(`- 🔴 Critical: ${result.stats.critical}`);
    lines.push(`- 🟡 High: ${result.stats.high}`);
    lines.push('');

    // Pipeline-fail block (only when critical findings exist)
    if (result.stats.critical > 0) {
      lines.push(
        '> ⛔ **Pipeline will fail** — undocumented unauthenticated routes detected. Fix by adding routes to your OpenAPI spec or adding authentication middleware.',
      );
      lines.push('');
    }
  }

  // Footer (always present)
  lines.push('---');
  lines.push(
    '*Powered by [shadowaudit](https://gitlab.com/theredhacker0345/shadowaudit) — static API security scanner*',
  );

  return lines.join('\n');
}

/**
 * Posts the scan results as a comment on the configured pull request.
 *
 * Uses the native `fetch` API (available in Node 18+, which the action's
 * `runs.using: node20` runtime guarantees). Errors are logged via
 * `logger.warn` but never thrown — a failed comment should not break the
 * CI pipeline, the scan results themselves are what matter.
 */
export async function postPRComment(
  result: ComparisonResult,
  context: GitHubContext,
): Promise<void> {
  const commentBody = buildCommentBody(result);

  const url = `https://api.github.com/repos/${context.owner}/${context.repo}/issues/${context.prNumber}/comments`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${context.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({ body: commentBody }),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn(`Failed to post PR comment: ${msg}`);
    return;
  }

  if (!response.ok) {
    logger.warn(
      `Failed to post PR comment: ${response.status} ${response.statusText}`,
    );
    return;
  }

  logger.success(
    `Posted scan results as comment on PR #${context.prNumber}`,
  );
}

export default postPRComment;
