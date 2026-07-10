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

import * as fs from 'fs';
import { logger } from './utils/logger';
import { scanExpress } from './scanners/express';
import { parseSpec, parseSpecRaw } from './parsers/spec';
import { compareRoutes, extractSpecPrefixes } from './comparator';
import { runFormatter } from './formatters/index';
import { postPRComment } from './github/comment';
import { Config, Route } from './types';

const DEFAULT_AUTH_PATTERNS: string[] = [
  'authenticate',
  'authMiddleware',
  'requireAuth',
  'isAuthenticated',
  'verifyToken',
  'jwt.verify',
  'passport.authenticate',
  'checkAuth',
  'ensureAuth',
  'protect',
];

const DEFAULT_IGNORE: string[] = ['node_modules', 'dist', '.git', 'coverage'];

/**
 * Writes a `name=value` line to the `$GITHUB_OUTPUT` file so the value
 * becomes available as an output of this action step (consumable by
 * downstream steps via `${{ steps.<id>.outputs.<name> }}`).
 *
 * Silently no-ops when `GITHUB_OUTPUT` is unset (e.g. when running the
 * action locally for testing).
 */
function setActionOutput(name: string, value: string | number): void {
  const outputFile = process.env.GITHUB_OUTPUT;
  if (!outputFile) return;
  try {
    fs.appendFileSync(outputFile, `${name}=${value}\n`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn(`Could not write action output ${name}: ${msg}`);
  }
}

/**
 * Parses the PR number from `GITHUB_REF` when the action runs on a
 * `pull_request` event.
 *
 *   GITHUB_REF=refs/pull/42/merge  →  prNumber = 42
 *   GITHUB_REF=refs/heads/main     →  prNumber = 0 (not a PR)
 */
function extractPrNumber(): number {
  const ref = process.env.GITHUB_REF || '';
  const match = ref.match(/^refs\/pull\/(\d+)\//);
  return match ? parseInt(match[1], 10) : 0;
}

async function runAction(): Promise<void> {
  // Read inputs from environment. GitHub Actions uppercases input names
  // and prefixes them with `INPUT_`. Hyphenated names like `fail-on`
  // become `INPUT_FAIL-ON` (hyphen preserved).
  const dir = process.env.INPUT_DIR || '.';
  const spec = process.env.INPUT_SPEC || '';
  const format = (process.env.INPUT_FORMAT || 'table') as Config['format'];
  const failOn = (process.env['INPUT_FAIL-ON'] ||
    'critical') as Config['failOn'];
  const framework = process.env.INPUT_FRAMEWORK || 'auto';
  const postComment = process.env.INPUT_POST_COMMENT !== 'false';
  const token =
    process.env['INPUT_GITHUB-TOKEN'] || process.env.GITHUB_TOKEN || '';

  const config: Config = {
    dir,
    spec: spec || undefined,
    format,
    failOn,
    authPatterns: DEFAULT_AUTH_PATTERNS,
    ignore: DEFAULT_IGNORE,
  };

  logger.info('shadowaudit v0.1.0 — GitHub Action mode');
  logger.info(`Directory : ${config.dir}`);
  logger.info(`Spec file : ${config.spec ?? 'not provided'}`);
  logger.info(`Format    : ${config.format}`);
  logger.info(`Fail on   : ${config.failOn}`);
  logger.info(`Framework : ${framework}`);
  logger.info(`Post PR comment: ${postComment ? 'yes' : 'no'}`);
  logger.info('─'.repeat(50));

  // STEP 1 — Scan routes
  let scannedRoutes: Route[] = [];
  if (framework === 'express' || framework === 'auto') {
    logger.info('Running Express.js route scanner...');
    scannedRoutes = await scanExpress(
      config.dir!,
      config.ignore!,
      config.authPatterns!,
    );
    logger.success(`Found ${scannedRoutes.length} routes in ${config.dir}`);
  }

  // STEP 2 — Compare against spec (if provided)
  let result;
  if (!config.spec) {
    logger.warn(
      'No spec file provided — every scanned route is undocumented by definition.',
    );
    // Build a result with all routes as undocumented (no spec to compare
    // against). We synthesize an empty documentedRoutes array.
    result = compareRoutes(scannedRoutes, []);
  } else {
    const rawSpec = await parseSpecRaw(config.spec);
    const documentedRoutes = await parseSpec(config.spec);
    const prefixes = rawSpec ? extractSpecPrefixes(rawSpec) : {};
    result = compareRoutes(scannedRoutes, documentedRoutes, {
      specBasePath: prefixes.basePath,
      specServerPrefix: prefixes.serverPrefix,
    });
  }

  logger.info('─'.repeat(50));
  logger.info(`Total routes scanned : ${result.stats.total}`);
  logger.info(`Documented           : ${result.stats.documented}`);
  logger.info(`Undocumented         : ${result.stats.undocumented}`);
  logger.info(`Critical             : ${result.stats.critical}`);
  logger.info(`High                 : ${result.stats.high}`);
  logger.info('─'.repeat(50));

  // STEP 3 — Render the report (table/json/sarif) to stdout
  runFormatter(result, config);

  // STEP 4 — Write action outputs to $GITHUB_OUTPUT
  setActionOutput('findings-count', result.findings.length);
  setActionOutput('critical-count', result.stats.critical);
  setActionOutput('high-count', result.stats.high);

  // STEP 5 — Post PR comment (if enabled and running on a PR)
  if (postComment && token) {
    const owner = process.env.GITHUB_REPOSITORY_OWNER || '';
    const repoFull = process.env.GITHUB_REPOSITORY || '';
    const repo = repoFull.split('/')[1] || '';
    const prNumber = extractPrNumber();

    if (prNumber > 0 && owner && repo) {
      logger.info(`Posting scan results to PR #${prNumber}...`);
      await postPRComment(result, { token, owner, repo, prNumber });
    } else if (prNumber === 0) {
      logger.info('Not a pull_request event — skipping PR comment.');
    } else {
      logger.warn(
        'Could not determine owner/repo for PR comment — skipping.',
      );
    }
  } else if (postComment && !token) {
    logger.warn(
      'PR comment requested but no GitHub token available — skipping.',
    );
  }

  // STEP 6 — Exit code logic (same as CLI)
  let shouldFail = false;
  if (config.failOn === 'critical' && result.stats.critical > 0) {
    shouldFail = true;
  } else if (
    config.failOn === 'high' &&
    (result.stats.critical > 0 || result.stats.high > 0)
  ) {
    shouldFail = true;
  } else if (config.failOn === 'info' && result.findings.length > 0) {
    shouldFail = true;
  }

  if (shouldFail) {
    logger.error(
      `Pipeline FAILED — ${result.stats.critical} critical, ${result.stats.high} high findings (fail-on: ${config.failOn})`,
    );
    process.exit(1);
  }

  logger.success('Pipeline PASSED — no findings at or above fail-on threshold.');
  process.exit(0);
}

runAction().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  logger.error(`Action failed: ${msg}`);
  process.exit(1);
});
