#!/usr/bin/env node
/**
 * GitHub Action entry point for shadowaudit.
 *
 * This file is compiled to `dist/action.js` and referenced by `action.yml`
 * as the action's `runs.main`. It is SEPARATE from `src/index.ts` (the CLI
 * entry point) because:
 *
 *   - The CLI reads config from commander flags + cosmiconfig
 *   - The action reads config from `INPUT_*` environment variables that
 *     GitHub Actions sets automatically from the `action.yml` inputs
 *
 * The action ALSO:
 *   - Writes structured outputs to `$GITHUB_OUTPUT` (findings-count,
 *     critical-count, high-count) so downstream workflow steps can use them
 *   - Optionally posts the scan results as a PR comment via the GitHub
 *     REST API (when `post-comment: 'true'` and a token is available)
 *
 * We deliberately do NOT use `@actions/core` — it's an extra dependency.
 * Reading env vars and writing to `$GITHUB_OUTPUT` directly is simpler and
 * keeps the action bundle minimal.
 */
export {};
//# sourceMappingURL=action.d.ts.map