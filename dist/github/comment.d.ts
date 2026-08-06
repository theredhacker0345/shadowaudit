import { ComparisonResult } from '../types';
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
export declare function buildCommentBody(result: ComparisonResult): string;
/**
 * Posts the scan results as a comment on the configured pull request.
 *
 * Uses the native `fetch` API (available in Node 18+, which the action's
 * `runs.using: node20` runtime guarantees). Errors are logged via
 * `logger.warn` but never thrown — a failed comment should not break the
 * CI pipeline, the scan results themselves are what matter.
 */
export declare function postPRComment(result: ComparisonResult, context: GitHubContext): Promise<void>;
export default postPRComment;
//# sourceMappingURL=comment.d.ts.map