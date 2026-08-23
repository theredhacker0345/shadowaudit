#!/usr/bin/env node

import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
// eslint-disable-next-line @typescript-eslint/no-var-requires
import { version as PKG_VERSION } from '../package.json';
import { logger } from './utils/logger';
import { printBanner } from './utils/logo';
import { loadConfig } from './config';
import { scanExpress } from './scanners/express';
import { scanFastAPI } from './scanners/fastapi';
import { scanDjango } from './scanners/django';
import { scanFlask } from './scanners/flask';
import { scanNestJS } from './scanners/nestjs';
import { scanRails } from './scanners/rails';
import { scanSpringBoot } from './scanners/springboot';
import { normalizeConcurrency } from './scanners/utils/parallel';
import { parseSpec, parseSpecRaw } from './parsers/spec';
import { compareRoutes, extractSpecPrefixes } from './comparator';
import { runFormatter } from './formatters/index';
import { generateSpec } from './generators/spec';
import { loadCache, saveCache, computeDiff, ensureGitignore, CACHE_FILENAME, CACHE_VERSION, DiffCache, DiffResult } from './diff';
import { Config, Route, Finding, ComparisonResult } from './types';
import { watchDirectory, installCleanExit } from './watch';
import { reverseCompareRoutes, scoreSpecCoverage } from './comparator';
import { uploadScan, printUpgradeTrigger, setCloudToken, getCloudToken, CloudScanPayload } from './cloud';
import { getStoredToken, saveToken, printCloudCTA } from './cta';
import { createShareReport, printShareResult, SharePayload } from './share';
import { runGitHubActionsIntegration } from './github-annotations';
import { generateABOM, signABOM, formatABOMSummary, diffABOMs, ABOMManifest } from './abom';

const program = new Command();

program
  .name('shadowaudit')
  .version(PKG_VERSION)
  .description('Static API security scanner for undocumented routes')
  .option('--dir <path>', 'Directory to scan')
  .option('--spec <path>', 'Path to OpenAPI/Swagger spec file')
  .option('--format <type>', 'Output format: table, json, sarif, markdown')
  .option('--fail-on <level>', 'Fail CI pipeline on: critical, high, info')
  .option('--framework <name>', 'Force framework: express, fastapi, django, flask, nestjs, rails, springboot (alias: spring)')
  .option('--generate-spec', 'Generate OpenAPI spec from scanned routes (no comparison)')
  .option('--diff', 'Show only new findings since last scan (requires persistent cache)')
  .option('--concurrency <n>', 'Parallel file scan concurrency (default: 8, max: 64)', '8')
  .option('--watch', 'Watch for file changes and re-scan automatically (debounced 300ms, Ctrl+C to exit)')
  .option('--reverse', 'v1.0.0+ — Find dead spec entries (routes in spec NOT in code)')
  .option('--coverage', 'v1.0.0+ — Score OpenAPI spec completeness (descriptions, params, responses, security)')
  .option('--ignore-paths <paths>', 'v1.0.1+ — Comma-separated paths to ignore (exact, /prefix/*, or * for all)')
  .option('--allowlist <file>', 'v1.0.4+ — JSON file with public route patterns (downgrades CRITICAL → INFO)')
  .option('--cloud', 'v1.1.0+ — Push scan results to shadowaudit.dev dashboard (Pro tier)')
  .option('--cloud-login <token>', 'v1.1.0+ — Save your shadowaudit.dev API token for --cloud')
  .option('--abom', 'v1.2.0+ — Generate API Bill of Materials (ABOM) manifest')
  .option('--abom-sign <key>', 'v1.2.0+ — Sign the ABOM with an ed25519 private key file')
  .option('--abom-output <path>', 'v1.2.0+ — Output path for ABOM manifest (default: ./abom.json)')
  .option('--abom-diff <paths>', 'v1.4.0+ — Diff two ABOM files (comma-separated: old.json,new.json)')
  .option('--share', 'v1.5.0+ — Create a shareable read-only report link (expires in 7 days)');

/**
 * Auto-detects the web framework of a project by inspecting dependency
 * manifest files. Returns null if no framework can be confidently detected.
 *
 * Detection order (first match wins):
 *   1. package.json with @nestjs/core    → 'nestjs'
 *   2. package.json with express          → 'express'
 *   3. package.json (any other)           → 'express' (default for Node)
 *   4. Gemfile with rails                 → 'rails'
 *   5. Gemfile with sinatra               → null (not supported)
 *   6. requirements.txt with fastapi      → 'fastapi'
 *   7. requirements.txt with django       → 'django'
 *   8. requirements.txt with flask        → 'flask'
 *   9. pyproject.toml (same checks)       → fastapi/django/flask
 *  10. none of the above                  → null
 *
 * v0.8.0: Added Rails detection via Gemfile.
 */
async function detectFramework(
  dir: string,
): Promise<'express' | 'fastapi' | 'django' | 'flask' | 'nestjs' | 'rails' | 'springboot' | null> {
  // v1.1.0: Check for Spring Boot (Java) — pom.xml or build.gradle with
  // spring-boot-starter-web. Check BEFORE Node.js because some projects
  // have both (e.g. Spring backend + React frontend in same repo).
  const pomXmlPath = path.join(dir, 'pom.xml');
  if (fs.existsSync(pomXmlPath)) {
    try {
      const pom = fs.readFileSync(pomXmlPath, 'utf-8');
      if (
        pom.includes('spring-boot-starter-web') ||
        pom.includes('spring-boot-starter-webflux') ||
        pom.includes('<artifactId>spring-boot</')
      ) {
        return 'springboot';
      }
    } catch {
      // ignore read errors
    }
  }
  const buildGradlePath = path.join(dir, 'build.gradle');
  const buildGradleKtsPath = path.join(dir, 'build.gradle.kts');
  for (const gradlePath of [buildGradlePath, buildGradleKtsPath]) {
    if (fs.existsSync(gradlePath)) {
      try {
        const gradle = fs.readFileSync(gradlePath, 'utf-8');
        if (
          gradle.includes('spring-boot-starter-web') ||
          gradle.includes('org.springframework.boot') ||
          gradle.includes('spring-boot-gradle-plugin')
        ) {
          return 'springboot';
        }
      } catch {
        // ignore read errors
      }
    }
  }

  // v1.0.5 FIX: Check for Ruby/Rails FIRST — if a Gemfile with rails exists,
  // it's a Rails project even if package.json also exists (common for Rails
  // apps with a JS build pipeline).
  const gemfilePath = path.join(dir, 'Gemfile');
  if (fs.existsSync(gemfilePath)) {
    try {
      const gemfile = fs.readFileSync(gemfilePath, 'utf-8').toLowerCase();
      if (gemfile.includes("'rails'") || gemfile.includes('"rails"') || gemfile.includes('gem "rails') || gemfile.includes("gem 'rails")) {
        return 'rails';
      }
    } catch {
      // ignore read errors
    }
  }
  // Also check Gemfile.lock
  const gemfileLockPath = path.join(dir, 'Gemfile.lock');
  if (fs.existsSync(gemfileLockPath)) {
    try {
      const lock = fs.readFileSync(gemfileLockPath, 'utf-8');
      if (/^rails\s+\(/m.test(lock) || /\brails\s+\(/.test(lock)) {
        return 'rails';
      }
    } catch {
      // ignore
    }
  }

  const pkgJsonPath = path.join(dir, 'package.json');
  if (fs.existsSync(pkgJsonPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (deps['@nestjs/core']) return 'nestjs';
      if (deps['express']) return 'express';
      return 'express'; // Default for Node.js projects
    } catch {
      return 'express';
    }
  }

  const reqPath = path.join(dir, 'requirements.txt');
  if (fs.existsSync(reqPath)) {
    try {
      const req = fs.readFileSync(reqPath, 'utf-8').toLowerCase();
      if (req.includes('fastapi')) return 'fastapi';
      if (req.includes('django')) return 'django';
      if (req.includes('flask')) return 'flask';
    } catch {
      // ignore read errors — fall through to pyproject.toml
    }
  }

  const pyprojectPath = path.join(dir, 'pyproject.toml');
  if (fs.existsSync(pyprojectPath)) {
    try {
      const toml = fs.readFileSync(pyprojectPath, 'utf-8').toLowerCase();
      if (toml.includes('fastapi')) return 'fastapi';
      if (toml.includes('django')) return 'django';
      if (toml.includes('flask')) return 'flask';
    } catch {
      // ignore read errors
    }
  }

  return null;
}

async function main(): Promise<void> {
  program.parse(process.argv);
  const options = program.opts();

  // v1.1.0: --cloud-login saves the API token and exits (no scan needed)
  if (options.cloudLogin !== undefined) {
    setCloudToken(options.cloudLogin);
    process.exit(0);
  }

  // v1.4.0: --abom-diff diffs two ABOM files and exits (no scan needed)
  if (options.abomDiff !== undefined) {
    const files = options.abomDiff.split(',');
    if (files.length !== 2) {
      logger.error('--abom-diff requires two files: old.json,new.json');
      process.exit(2);
    }
    const oldPath = files[0].trim();
    const newPath = files[1].trim();
    if (!fs.existsSync(oldPath)) {
      logger.error(`ABOM file not found: ${oldPath}`);
      process.exit(2);
    }
    if (!fs.existsSync(newPath)) {
      logger.error(`ABOM file not found: ${newPath}`);
      process.exit(2);
    }
    try {
      const oldManifest = JSON.parse(fs.readFileSync(oldPath, 'utf-8')) as ABOMManifest;
      const newManifest = JSON.parse(fs.readFileSync(newPath, 'utf-8')) as ABOMManifest;
      const diff = diffABOMs(oldManifest, newManifest);

      logger.info('════════════════════════════════════════════════');
      logger.info('  ABOM Diff Results');
      logger.info('════════════════════════════════════════════════');
      logger.info('');

      if (diff.added.length > 0) {
        logger.info(`  ADDED ROUTES (${diff.added.length}):`);
        for (const r of diff.added) {
          logger.info(`    + ${r.method} ${r.path} [risk: ${r.riskScore}] → ${r.file}:${r.line}`);
        }
        logger.info('');
      }

      if (diff.removed.length > 0) {
        logger.info(`  REMOVED ROUTES (${diff.removed.length}):`);
        for (const r of diff.removed) {
          logger.info(`    - ${r.method} ${r.path} → was at ${r.file}:${r.line}`);
        }
        logger.info('');
      }

      if (diff.moved.length > 0) {
        logger.info(`  MOVED ROUTES (${diff.moved.length}):`);
        for (const m of diff.moved) {
          logger.info(`    → ${m.route.method} ${m.route.path}: ${m.oldFile}:${m.oldLine} → ${m.newFile}:${m.newLine}`);
        }
        logger.info('');
      }

      if (diff.authChanged.length > 0) {
        logger.info(`  AUTH CHANGED (${diff.authChanged.length}):`);
        for (const r of diff.authChanged) {
          logger.info(`    ! ${r.method} ${r.path} → auth is now ${r.hasAuth ? 'YES' : 'NO'}`);
        }
        logger.info('');
      }

      if (diff.riskIncreased.length > 0) {
        logger.info(`  RISK INCREASED (${diff.riskIncreased.length}):`);
        for (const ri of diff.riskIncreased) {
          logger.info(`    ↑ ${ri.route.method} ${ri.route.path}: ${ri.oldScore} → ${ri.newScore}`);
        }
        logger.info('');
      }

      if (diff.riskDecreased.length > 0) {
        logger.info(`  RISK DECREASED (${diff.riskDecreased.length}):`);
        for (const rd of diff.riskDecreased) {
          logger.info(`    ↓ ${rd.route.method} ${rd.route.path}: ${rd.oldScore} → ${rd.newScore}`);
        }
        logger.info('');
      }

      const totalChanges = diff.added.length + diff.removed.length + diff.moved.length +
        diff.authChanged.length + diff.riskIncreased.length + diff.riskDecreased.length;

      if (totalChanges === 0) {
        logger.info('  No changes detected — manifests are identical.');
      } else {
        logger.info(`  Total changes: ${totalChanges}`);
      }
      logger.info('');
      logger.info('════════════════════════════════════════════════');

      process.exit(0);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`Failed to parse ABOM files: ${msg}`);
      process.exit(2);
    }
  }

  // Build a Partial<Config> containing only flags that were actually provided.
  const cliFlags: Partial<Config> = {};
  if (options.dir !== undefined) cliFlags.dir = options.dir;
  if (options.spec !== undefined) cliFlags.spec = options.spec;
  if (options.format !== undefined) cliFlags.format = options.format;
  if (options.failOn !== undefined) cliFlags.failOn = options.failOn;
  // framework is not part of Config — kept separately for the banner.
  // Resolve the actual framework: explicit flag > auto-detection.
  // Auto-detection runs against the --dir flag (or cwd) BEFORE loadConfig
  // so we can decide which scanner to run before config-dependent logging.
  //
  // v1.x: --framework validation. Previously, passing `--framework spring`
  // (a common shorthand for `springboot`) silently returned 0 routes
  // because the dispatch chain only matched `springboot`. Now we:
  //   - accept `spring` as an alias and normalize it to `springboot`
  //   - reject unknown names with exit code 2 (tool error)
  const VALID_FRAMEWORKS = new Set([
    'express',
    'fastapi',
    'django',
    'flask',
    'nestjs',
    'rails',
    'springboot',
    'spring', // alias for springboot
  ]);
  let framework: string;
  let frameworkErrorMessage: string | null = null;
  if (options.framework !== undefined) {
    const requestedFw = options.framework;
    if (!VALID_FRAMEWORKS.has(requestedFw)) {
      // Defer the warning until after loadConfig so it appears in the right
      // place in the log stream (matching the auto-detect-failed path below).
      framework = 'unknown';
      frameworkErrorMessage =
        `Invalid framework '${requestedFw}'. Valid frameworks: ` +
        `express, fastapi, django, flask, nestjs, rails, springboot (alias: spring).`;
    } else {
      // Normalize `spring` alias → `springboot` so the scanner dispatch
      // (`if (fw === 'springboot')`) matches and the right scanner runs.
      framework = requestedFw === 'spring' ? 'springboot' : requestedFw;
    }
  } else {
    const detectDir = options.dir || process.cwd();
    const detected = await detectFramework(detectDir);
    if (detected === null) {
      // Defer the warning until after loadConfig so it appears in the right
      // place in the log stream. For now, mark as unknown and warn later.
      framework = 'unknown';
    } else {
      framework = detected;
    }
  }

  // For machine-readable formats (json, sarif, generate-spec), redirect all
  // human-readable console.log output to stderr so stdout contains ONLY the
  // structured output. This lets users pipe `| jq` cleanly.
  //
  // v0.5.1: Added --generate-spec to the redirect list (BUG 1 fix).
  const isMachineReadable =
    options.format === 'json' || options.format === 'sarif' || options.generateSpec === true || (options.diff === true && (options.format === 'json' || options.format === 'sarif'));
  const origConsoleLog = console.log;
  if (isMachineReadable) {
    console.log = (...args: unknown[]) => console.error(...args);
  }

  const config: Config = await loadConfig(cliFlags);

  const showLogo = !isMachineReadable;

  // Handle unknown framework (auto-detection failed OR user passed an invalid
  // --framework name) now that config is loaded. The `frameworkErrorMessage`
  // field distinguishes the two cases so we can give an actionable message.
  if (framework === 'unknown') {
    if (showLogo) {
      if (frameworkErrorMessage) {
        logger.error(frameworkErrorMessage);
        logger.error('Exit code 2: tool error (invalid --framework name)');
      } else {
        logger.error(
          'Could not auto-detect framework. Use --framework express|fastapi|django|flask|nestjs|rails|springboot',
        );
        logger.error('Exit code 2: tool error (framework not detected)');
      }
    }
    process.exit(2);
  }

  // Display the framework name nicely: if auto-detected, show the detected
  // name; if user-specified, show what they passed.
  const frameworkDisplay =
    options.framework === undefined
      ? `${framework} (auto-detected)`
      : framework;

  if (showLogo) {
    printBanner(PKG_VERSION);
  }
  logger.info(`Directory : ${config.dir}`);
  logger.info(`Spec file : ${config.spec ?? 'not provided'}`);
  logger.info(`Format    : ${config.format}`);
  logger.info(`Fail on   : ${config.failOn}`);
  logger.info(`Framework : ${frameworkDisplay}`);

  let scannedRoutes: Route[] = [];

  // v1.1.0: Track the comparison result for cloud upload
  let result: ComparisonResult | undefined = undefined;

  // v0.7.0: --concurrency is parsed once and passed to whichever scanner runs.
  const concurrency = normalizeConcurrency(options.concurrency);

  /**
   * v0.7.0: Run a single scan cycle. Extracted into a function so --watch
   * mode can call it repeatedly on file-change events.
   *
   * Returns the scanned routes — comparison/formatting/exit-code logic stays
   * in main() so we can reuse it for both one-shot and --watch runs.
   */
  async function runScan(fw: string): Promise<Route[]> {
    if (fw === 'express') {
      logger.info('Running Express.js route scanner...');
      return scanExpress(config.dir!, config.ignore!, config.authPatterns!, concurrency);
    }
    if (fw === 'fastapi') {
      logger.info('Running FastAPI route scanner...');
      return scanFastAPI(config.dir!, config.ignore!, config.authPatterns!, concurrency);
    }
    if (fw === 'django') {
      logger.info('Running Django route scanner...');
      return scanDjango(config.dir!, config.ignore!, config.authPatterns!, concurrency);
    }
    if (fw === 'flask') {
      logger.info('Running Flask route scanner...');
      return scanFlask(config.dir!, config.ignore!, config.authPatterns!, concurrency);
    }
    if (fw === 'nestjs') {
      logger.info('Running NestJS route scanner...');
      return scanNestJS(config.dir!, config.ignore!, config.authPatterns!, concurrency);
    }
    if (fw === 'rails') {
      logger.info('Running Rails route scanner...');
      return scanRails(config.dir!, config.ignore!, config.authPatterns!, concurrency);
    }
    if (fw === 'springboot') {
      logger.info('Running Spring Boot route scanner...');
      return scanSpringBoot(config.dir!, config.ignore!, config.authPatterns!, concurrency);
    }
    return [];
  }

  scannedRoutes = await runScan(framework);
  const frameworkLabel =
    framework.charAt(0).toUpperCase() + framework.slice(1);
  logger.success(
    `Found ${scannedRoutes.length} ${frameworkLabel} routes in ${config.dir} (concurrency: ${concurrency})`,
  );
  scannedRoutes.forEach((r) => {
    // v1.7.0: Show the same 5-status auth label as the table formatter.
    let authTag: string;
    if (r.hasAuth) authTag = ' [auth]';
    else if (r.upstreamAuth) authTag = ' [upstream-auth]';
    else if (r.controllerAuth) authTag = ' [controller-auth]';
    else if (r.envOnly) authTag = ' [env-only]';
    else authTag = ' [no auth]';
    logger.info(
      `  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`,
    );
  });

  // v0.7.0: --watch validation — must run BEFORE the --generate-spec block
  // below, otherwise --watch + --generate-spec would silently fall through
  // to the generate-spec path and exit 0 (defeating the rejection).
  if (options.watch) {
    if (options.generateSpec) {
      logger.error('--watch cannot be combined with --generate-spec');
      process.exit(2);
    }
    if (options.format === 'json' || options.format === 'sarif') {
      logger.error('--watch requires --format table (default). json/sarif output is not streamable.');
      process.exit(2);
    }
    if (!config.spec) {
      // Defer to the --diff/--spec check below — it will print the proper error
    }
  }

  // v0.4.0: Auto-spec generation — generate OpenAPI spec from scanned routes
  // v0.5.1: Fix BUG 1 — restore console.log before outputting spec JSON
  // so log lines go to stderr and only the spec goes to stdout.
  if (options.generateSpec) {
    logger.info('Generating OpenAPI spec from scanned routes...');
    const spec = generateSpec(scannedRoutes, 'shadowaudit Generated API', PKG_VERSION);
    // Restore console.log so spec JSON goes to real stdout
    console.log = origConsoleLog;
    console.log(spec);
    process.exit(0);
  }

  // v0.6.1: Fix BUG 1 — check --diff requires --spec BEFORE the !config.spec
  // check, so the user gets the correct error message and exit code.
  if (options.diff && !config.spec) {
    logger.error('--diff mode requires --spec to compare against');
    process.exit(2);
  }

  // v0.7.0: --watch also requires --spec (separate from --diff)
  if (options.watch && !config.spec) {
    logger.error('--watch mode requires --spec to compare against');
    process.exit(2);
  }

  if (!config.spec && !options.watch && !options.coverage) {
    // v1.0.5: --coverage, --allowlist, --abom, and --format json/markdown don't need --spec
    if (options.coverage || options.allowlist || options.abom || config.format === 'json' || config.format === 'markdown') {
      // Don't exit — let the code flow to scan-only output
    } else {
      logger.warn(
        'No spec file provided — cannot detect shadow routes. Run with --spec openapi.json to find undocumented APIs.',
      );
      // v1.5.0: Print the CTA block before exiting so users see the dashboard link
      // even when they run without --spec.
      // (We're in the else-branch where format is not json/markdown, so CTA is safe.)
      if (options.cloud !== true) {
        printCloudCTA(getStoredToken());
      }
      // v1.5.0: --share works even without --spec (findings will be empty,
      // but the share link still shows the route inventory + framework).
      if (options.share === true) {
        const sharePayload: SharePayload = {
          framework,
          totalRoutes: scannedRoutes.filter(r => r.method !== 'USE').length,
          undocumented: 0,
          critical: 0,
          high: 0,
          findings: [],
          expiresIn: '7d',
        };
        const shareResult = await createShareReport(sharePayload);
        printShareResult(shareResult);
      }
      process.exit(0);
    }
  }

  // v1.0.1: FIX 2 — Validate spec file BEFORE attempting comparison.
  // If spec is missing, invalid, or has no paths, exit 2 (tool error).
  if (config.spec && !options.generateSpec) {
    if (!fs.existsSync(config.spec)) {
      logger.error(`Spec file not found: ${config.spec}`);
      logger.error('Exit code 2: tool error (spec file missing)');
      process.exit(2);
    }

    // Try to parse the spec — if it fails, exit 2
    const rawSpecValidation = await parseSpecRaw(config.spec);
    if (!rawSpecValidation) {
      logger.error(`Could not parse spec file: ${config.spec}`);
      logger.error('Exit code 2: tool error (spec file is invalid or unparseable)');
      process.exit(2);
    }

    // Check for missing paths key (but allow paths: {} — empty spec is valid for --coverage)
    const specObj = rawSpecValidation as { paths?: unknown };
    if (specObj.paths === undefined || specObj.paths === null) {
      logger.error(`Spec file has no 'paths' key: ${config.spec}`);
      logger.error('Exit code 2: tool error (spec is not a valid OpenAPI/Swagger spec)');
      process.exit(2);
    }
  }

  // v1.0.1: FIX 4 — --ignore-paths filter
  // Filters routes from BOTH code and spec before comparison.
  // Supports: exact match (/health), prefix wildcard (/internal/*), universal (*)
  const ignorePaths: string[] = options.ignorePaths
    ? options.ignorePaths.split(',').map((p: string) => p.trim()).filter(Boolean)
    : [];

  function shouldIgnoreRoute(routePath: string): boolean {
    if (ignorePaths.length === 0) return false;
    for (const pattern of ignorePaths) {
      if (pattern === '*') return true; // universal escape hatch
      if (pattern.endsWith('/*')) {
        // Prefix wildcard: /internal/* matches /internal/anything
        const prefix = pattern.slice(0, -2);
        if (routePath === prefix || routePath.startsWith(prefix + '/')) return true;
      } else {
        // Exact match (after normalizing both sides)
        if (routePath === pattern) return true;
      }
    }
    return false;
  }

  // Apply filter to scanned routes
  if (ignorePaths.length > 0) {
    const before = scannedRoutes.length;
    scannedRoutes = scannedRoutes.filter((r) => !shouldIgnoreRoute(r.path));
    if (scannedRoutes.length < before) {
      logger.info(`--ignore-paths: filtered ${before - scannedRoutes.length} route(s)`);
    }
  }

  // v1.0.4: --allowlist — load public route patterns from JSON file
  // Routes matching allowlist patterns are downgraded from CRITICAL → INFO
  // Format: { "public_routes": ["/health", "/.well-known/*", "/oauth/*"] }
  let allowlistPatterns: string[] = [];
  if (options.allowlist) {
    try {
      const allowlistContent = fs.readFileSync(options.allowlist, 'utf-8');
      const allowlistData = JSON.parse(allowlistContent);
      if (Array.isArray(allowlistData.public_routes)) {
        allowlistPatterns = allowlistData.public_routes;
        logger.info(`--allowlist: loaded ${allowlistPatterns.length} public route patterns from ${options.allowlist}`);
      } else {
        logger.warn(`--allowlist: no "public_routes" array found in ${options.allowlist}`);
      }
    } catch (err: unknown) {
      logger.warn(`--allowlist: could not load ${options.allowlist}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function matchesAllowlist(routePath: string): boolean {
    if (allowlistPatterns.length === 0) return false;
    for (const pattern of allowlistPatterns) {
      if (pattern === '*') return true;
      if (pattern.endsWith('/*')) {
        const prefix = pattern.slice(0, -2);
        if (routePath === prefix || routePath.startsWith(prefix + '/')) return true;
      } else {
        if (routePath === pattern) return true;
      }
    }
    return false;
  }

  // v0.7.0: --watch requires --spec to be meaningful (without a spec there
  // is nothing to compare against). We also disallow --watch with --generate-spec
  // (the spec output goes to stdout once and exits — it can't stream) and
  // with json/sarif formats (impossible to read in a streaming log).
  // (Note: these checks already ran above — this block is preserved as
  // a defensive no-op marker for git blame clarity.)

  // v1.0.5: If no spec but --format json/markdown is requested, output routes only
  if (!config.spec && !options.watch && !options.generateSpec) {
    if (config.format === 'json') {
      // Output scanned routes as JSON (scan-only mode)
      console.log = origConsoleLog;
      const scanOutput = {
        scanMeta: {
          tool: 'shadowaudit',
          version: PKG_VERSION,
          timestamp: new Date().toISOString(),
          framework,
          stats: {
            total: scannedRoutes.filter(r => r.method !== 'USE').length,
            authDetected: scannedRoutes.filter(r => r.hasAuth).length,
            noAuth: scannedRoutes.filter(r => !r.hasAuth && r.method !== 'USE').length,
          },
        },
        scannedRoutes: scannedRoutes.filter(r => r.method !== 'USE'),
      };
      console.log(JSON.stringify(scanOutput, null, 2));
      if (!options.abom) process.exit(0);
    } else if (config.format === 'markdown') {
      console.log = origConsoleLog;
      const lines: string[] = [];
      lines.push('## 🔍 ShadowAudit — Route Scan (no spec)');
      lines.push('');
      lines.push(`**${scannedRoutes.length} routes detected** (${scannedRoutes.filter(r => r.hasAuth).length} with auth, ${scannedRoutes.filter(r => !r.hasAuth && r.method !== 'USE').length} without auth)`);
      lines.push('');
      lines.push('| Method | Path | File | Auth |');
      lines.push('|--------|------|------|------|');
      for (const r of scannedRoutes.filter(r => r.method !== 'USE').slice(0, 50)) {
        lines.push(`| ${r.method} | \`${r.path}\` | ${r.file}:${r.line} | ${r.hasAuth ? '✅' : '❌'} |`);
      }
      if (scannedRoutes.length > 50) {
        lines.push(`\n*...and ${scannedRoutes.length - 50} more routes*`);
      }
      console.log(lines.join('\n'));
      if (!options.abom) process.exit(0);
    } else {
      // Table format — show route list
      logger.info('');
      logger.info('════════════════════════════════════════════════');
      logger.info('  Scan-only mode (no spec — showing all detected routes)');
      logger.info('════════════════════════════════════════════════');
      logger.info('');
      scannedRoutes.filter(r => r.method !== 'USE').forEach(r => {
        // v1.7.0: Show the same 5-status auth label as the table formatter.
        let authTag: string;
        if (r.hasAuth) authTag = ' [auth]';
        else if (r.upstreamAuth) authTag = ' [upstream-auth]';
        else if (r.controllerAuth) authTag = ' [controller-auth]';
        else if (r.envOnly) authTag = ' [env-only]';
        else authTag = ' [no auth]';
        logger.info(`  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`);
      });
      logger.info('');
      logger.info(`Total: ${scannedRoutes.filter(r => r.method !== 'USE').length} routes (${scannedRoutes.filter(r => r.hasAuth).length} with auth, ${scannedRoutes.filter(r => !r.hasAuth && r.method !== 'USE').length} without auth)`);

      // Apply allowlist if provided
      if (allowlistPatterns.length > 0) {
        const publicRoutes = scannedRoutes.filter(r => !r.hasAuth && matchesAllowlist(r.path));
        if (publicRoutes.length > 0) {
          logger.info('');
          logger.info(`--allowlist: ${publicRoutes.length} route(s) match public patterns (downgraded)`);
        }
      }

      // In table mode, always show feedback line
      console.log('\n💬 Found a bug or want a feature? → https://gitlab.com/theredhacker0345/shadowaudit/discussions');

      // v1.2.2: Don't exit if --abom is set — let the code flow to ABOM generation
      if (!options.abom) {
        process.exit(0);
      }
    }
  }

  // v0.7.0: Extracted into a function so --watch can call it on every file-change event.
  // Returns the exit code that WOULD be used (watch mode never actually exits on findings).
  async function runComparisonAndFormat(
    routes: Route[],
    fw: string,
    isWatchIteration: boolean = false,
  ): Promise<number> {
    if (isWatchIteration) {
      // Print a separator so the user can tell scans apart in the streaming log
      console.log('');
      console.log('═'.repeat(60));
      console.log(`  ↻ Re-scan at ${new Date().toLocaleTimeString()} (watch mode)`);
      console.log('═'.repeat(60));
    }

    // Reload spec on every watch iteration — the user may have edited it
    const rawSpec = await parseSpecRaw(config.spec!);
    let documentedRoutes = await parseSpec(config.spec!);
    const prefixes = rawSpec ? extractSpecPrefixes(rawSpec) : {};

    // v1.0.1: Apply --ignore-paths to documented routes too (for --reverse mode)
    if (ignorePaths.length > 0) {
      const before = documentedRoutes.length;
      documentedRoutes = documentedRoutes.filter((dr) => !shouldIgnoreRoute(dr.path));
      if (documentedRoutes.length < before) {
        logger.info(`--ignore-paths: filtered ${before - documentedRoutes.length} spec route(s)`);
      }
    }

    // v1.0.0: --coverage — score spec completeness
    if (options.coverage && rawSpec) {
      const coverage = scoreSpecCoverage(rawSpec);
      console.log('');
      console.log('═'.repeat(50));
      console.log('  OpenAPI Spec Coverage Report');
      console.log('═'.repeat(50));
      const pct = (n: number, d: number) => d === 0 ? 'N/A' : `${Math.round(n / d * 100)}%`;
      console.log(`  Total documented routes : ${coverage.totalDocumented}`);
      console.log(`  With description        : ${coverage.withDescription}/${coverage.totalDocumented} (${pct(coverage.withDescription, coverage.totalDocumented)})`);
      console.log(`  With parameters         : ${coverage.withParameters}/${coverage.totalDocumented} (${pct(coverage.withParameters, coverage.totalDocumented)})`);
      console.log(`  With response schemas   : ${coverage.withResponses}/${coverage.totalDocumented} (${pct(coverage.withResponses, coverage.totalDocumented)})`);
      console.log(`  With security scheme    : ${coverage.withSecurity}/${coverage.totalDocumented} (${pct(coverage.withSecurity, coverage.totalDocumented)})`);
      console.log('─'.repeat(50));
      const scoreColor = coverage.score >= 75 ? '\x1b[32m' : coverage.score >= 50 ? '\x1b[33m' : '\x1b[31m';
      console.log(`  Spec Coverage Score     : ${scoreColor}${coverage.score}/100\x1b[0m`);
      console.log('═'.repeat(50));
      console.log('');

      // If --coverage is combined with --format json, also output the coverage object
      if (config.format === 'json') {
        const coverageOutput = JSON.stringify({ specCoverage: coverage }, null, 2);
        console.log(coverageOutput);
      }

      // If only --coverage was requested (no --reverse, no normal scan), exit
      if (options.coverage && !options.reverse && !options.diff) {
        if (config.format !== 'json' && config.format !== 'markdown' && config.format !== 'sarif') {
          console.log('\n💬 Found a bug or want a feature? → https://gitlab.com/theredhacker0345/shadowaudit/discussions');
        }
        process.exit(0);
      }
    }

    // v1.0.0: --reverse — find dead spec entries (routes in spec NOT in code)
    if (options.reverse) {
      // v1.0.1 FIX: Apply --ignore-paths to documentedRoutes BEFORE reverse comparison
      let reverseDocRoutes = documentedRoutes;
      if (ignorePaths.length > 0) {
        reverseDocRoutes = documentedRoutes.filter((dr) => !shouldIgnoreRoute(dr.path));
      }

      const reverseResult = reverseCompareRoutes(routes, reverseDocRoutes, {
        specBasePath: prefixes.basePath,
        specServerPrefix: prefixes.serverPrefix,
      });

      console.log('');
      console.log('═'.repeat(50));
      console.log('  Reverse Mode — Dead Spec Entries');
      console.log('═'.repeat(50));
      console.log(`  Total spec routes    : ${reverseResult.stats.totalSpecRoutes}`);
      console.log(`  Matched in code      : ${reverseResult.stats.matchedInCode}`);
      console.log(`  Dead spec entries    : ${reverseResult.stats.deadEntries}`);
      console.log('═'.repeat(50));
      console.log('');

      if (reverseResult.deadSpecEntries.length > 0) {
        console.log('Dead spec entries (in spec but NOT in code):');
        console.log('');
        for (const entry of reverseResult.deadSpecEntries) {
          console.log(`  ${entry.method} ${entry.path}`);
        }
        console.log('');
        console.log(`→ ${reverseResult.deadSpecEntries.length} dead spec entries found. These may be removed endpoints, renamed routes, or typos.`);
      } else {
        console.log('✓ No dead spec entries — all spec routes exist in code.');
      }

      if (config.format === 'json') {
        // v1.0.1 FIX: Restore console.log so reverse JSON goes to real stdout
        console.log = origConsoleLog;
        const reverseOutput = JSON.stringify({
          reverseMode: true,
          stats: reverseResult.stats,
          deadSpecEntries: reverseResult.deadSpecEntries,
        }, null, 2);
        console.log(reverseOutput);
      } else if (config.format !== 'markdown' && config.format !== 'sarif') {
        console.log('\n💬 Found a bug or want a feature? → https://gitlab.com/theredhacker0345/shadowaudit/discussions');
      }

      process.exit(reverseResult.deadSpecEntries.length > 0 ? 1 : 0);
    }

    result = compareRoutes(routes, documentedRoutes, {
      specBasePath: prefixes.basePath,
      specServerPrefix: prefixes.serverPrefix,
    });

    // v1.6.0: Apply .shadowauditignore — exclude routes matching patterns
    // from the .shadowauditignore file in the scan directory.
    // This filters BOTH the findings array AND the scannedRoutes (so the
    // "total routes scanned" count stays accurate).
    try {
      const { loadIgnoreFile, filterIgnoredRoutes } = require('./utils/ignore-file');
      const ignore = loadIgnoreFile(config.dir || '.');
      if (ignore.fileCount > 0) {
        const beforeFindings = result.findings.length;
        const beforeRoutes = result.scannedRoutes.length;
        result.findings = filterIgnoredRoutes(ignore, result.findings);
        result.scannedRoutes = filterIgnoredRoutes(ignore, result.scannedRoutes);
        result.undocumentedRoutes = filterIgnoredRoutes(ignore, result.undocumentedRoutes);
        // Recalculate stats
        result.stats.total = result.scannedRoutes.length;
        result.stats.undocumented = result.undocumentedRoutes.length;
        result.stats.documented = result.stats.total - result.stats.undocumented;
        result.stats.critical = result.findings.filter(f => f.severity === 'CRITICAL').length;
        result.stats.high = result.findings.filter(f => f.severity === 'HIGH').length;
        result.stats.info = result.findings.filter(f => f.severity === 'INFO').length;
        const skipped = beforeFindings - result.findings.length;
        const skippedRoutes = beforeRoutes - result.scannedRoutes.length;
        if (skipped > 0 || skippedRoutes > 0) {
          logger.info(`.shadowauditignore: excluded ${skipped} finding(s) and ${skippedRoutes} route(s) matching ${ignore.fileCount} pattern(s)`);
        }
      }
    } catch (ignoreErr) {
      // Non-fatal — if ignore file loading fails, continue without filtering
      console.warn('Warning: .shadowauditignore parsing failed —', (ignoreErr as Error).message);
    }

    // v1.0.4: Apply --allowlist — downgrade CRITICAL → INFO for public routes
    if (allowlistPatterns.length > 0 && result.findings.length > 0) {
      let downgraded = 0;
      for (const finding of result.findings) {
        if (finding.severity === 'CRITICAL' && matchesAllowlist(finding.route.path)) {
          finding.severity = 'INFO';
          finding.reason = 'Route matches allowlist pattern — intentionally public (downgraded from CRITICAL)';
          downgraded++;
        }
      }
      if (downgraded > 0) {
        // Recalculate stats
        result.stats.critical = result.findings.filter(f => f.severity === 'CRITICAL').length;
        result.stats.high = result.findings.filter(f => f.severity === 'HIGH').length;
        result.stats.info = result.findings.filter(f => f.severity === 'INFO').length;
        logger.info(`--allowlist: downgraded ${downgraded} CRITICAL → INFO (public routes)`);
      }
    }

    // v0.6.0: --diff mode
    let diffResult: DiffResult | null = null;
    let effectiveFindings: Finding[] = result.findings;
    let isDiffFirstRun = false;

    if (options.diff) {
      const cacheFile = path.join(process.cwd(), CACHE_FILENAME);
      ensureGitignore(process.cwd());
      const cache = loadCache(cacheFile);

      const currentMeta = {
        dir: config.dir || '.',
        spec: config.spec || '',
        framework: fw,
      };

      if (!cache) {
        isDiffFirstRun = true;
        logger.info('First run — no previous scan to compare. Showing all findings. Cache saved.');
      } else if (cache.version !== CACHE_VERSION) {
        logger.warn(`Cache from older version (${cache.version}), running full scan`);
      } else if (
        cache.scanMeta.dir !== currentMeta.dir ||
        cache.scanMeta.spec !== currentMeta.spec
      ) {
        logger.warn('Cache is from different scan target, running full scan');
      } else {
        const cachedFindings = cache.findings.map((cf) => ({
          route: { method: cf.method, path: cf.path, file: cf.file, line: cf.line, hasAuth: cf.hasAuth },
          severity: cf.severity,
          reason: cf.severity === 'CRITICAL'
            ? 'Undocumented route with no authentication middleware detected — publicly accessible shadow API'
            : 'Undocumented route — missing from OpenAPI spec but authentication middleware is present',
        }));

        diffResult = computeDiff(result.findings, cachedFindings);
        effectiveFindings = diffResult.newFindings;

        logger.info('─'.repeat(50));
        logger.info(`Diff: ${diffResult.newFindings.length} new, ${diffResult.resolvedFindings.length} resolved, ${diffResult.unchangedFindings.length} unchanged`);
        logger.info('─'.repeat(50));
      }

      saveCache(cacheFile, result.findings, currentMeta);
    }

    logger.info('─'.repeat(50));
    logger.info(`Total routes scanned : ${result.stats.total}`);
    logger.info(`Documented           : ${result.stats.documented}`);
    logger.info(`Undocumented         : ${result.stats.undocumented}`);
    logger.info('─'.repeat(50));

    // v0.5.0: Calculate exit code BEFORE formatting so JSON output includes it
    // v0.6.0: In diff mode, exit code is based on NEW findings only
    let shouldFail = false;
    const findingsForExitCode = options.diff ? effectiveFindings : result.findings;
    const criticalCount = findingsForExitCode.filter(f => f.severity === 'CRITICAL').length;
    const highCount = findingsForExitCode.filter(f => f.severity === 'HIGH').length;

    if (config.failOn === 'critical' && criticalCount > 0) {
      shouldFail = true;
    } else if (config.failOn === 'high' && (criticalCount > 0 || highCount > 0)) {
      shouldFail = true;
    } else if (config.failOn === 'info' && findingsForExitCode.length > 0) {
      shouldFail = true;
    }
    const exitCode = shouldFail ? 1 : 0;

    // Restore console.log for machine-readable formats (one-shot mode only;
    // --watch already errored out above for json/sarif)
    if (isMachineReadable) {
      console.log = origConsoleLog;
    }

    // v0.6.0: If diff mode, replace findings with diff findings for display
    if (options.diff && diffResult) {
      const diffResultAdjusted: ComparisonResult = {
        ...result,
        findings: diffResult.newFindings,
        stats: {
          ...result.stats,
          critical: diffResult.newFindings.filter(f => f.severity === 'CRITICAL').length,
          high: diffResult.newFindings.filter(f => f.severity === 'HIGH').length,
          info: diffResult.newFindings.filter(f => f.severity === 'INFO').length,
        },
      };
      runFormatter(diffResultAdjusted, config, exitCode);

      if (config.format === 'table' && diffResult.resolvedFindings.length > 0) {
        console.log('');
        console.log('✓ Resolved since last scan:');
        diffResult.resolvedFindings.forEach(f => {
          console.log(`  ✓ ${f.route.method} ${f.route.path} (${f.route.file}:${f.route.line})`);
        });
      }
    } else {
      runFormatter(result, config, exitCode);
    }

    return exitCode;
  }

  const initialExitCode = await runComparisonAndFormat(scannedRoutes, framework, false);

  // v1.5.0: GitHub Actions integration — emit ::error/::warning annotations
  // and append a markdown summary to $GITHUB_STEP_SUMMARY.
  // Only runs when GITHUB_ACTIONS === 'true'.
  const scanResultForGA = result as ComparisonResult | undefined;
  if (scanResultForGA?.findings) {
    runGitHubActionsIntegration(scanResultForGA.findings);
  }

  // v0.7.0: --watch mode
  if (options.watch) {
    // In watch mode we NEVER exit non-zero on findings — that would kill the
    // watcher in CI, but --watch is for dev-time feedback, not CI gating.
    // The exit code is reported via the formatter for visibility but the
    // process stays alive.
    logger.info('');
    logger.info('👁  Watching for file changes (debounced 300ms, Ctrl+C to exit)');
    logger.info('');

    let scanInProgress = false;
    let pendingRescan = false;

    const triggerRescan = async () => {
      if (scanInProgress) {
        // If a save happens mid-scan, queue one more scan after the current
        // one finishes. This guarantees we always end at the latest state.
        pendingRescan = true;
        return;
      }
      scanInProgress = true;
      try {
        const freshRoutes = await runScan(framework);
        const fwLabel = framework.charAt(0).toUpperCase() + framework.slice(1);
        logger.success(
          `Found ${freshRoutes.length} ${fwLabel} routes (re-scan)`,
        );
        await runComparisonAndFormat(freshRoutes, framework, true);
      } catch (err: unknown) {
        logger.warn(
          `Re-scan failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        scanInProgress = false;
        if (pendingRescan) {
          pendingRescan = false;
          // Schedule one more scan to catch changes that arrived mid-scan
          setTimeout(triggerRescan, 50);
        }
      }
    };

    const watcher = watchDirectory(config.dir!, triggerRescan);

    installCleanExit(() => {
      logger.info('');
      logger.info('✋ Watch stopped. Exiting cleanly.');
      watcher.close();
    }, 0);

    // The fs.watch handle (persistent: true) keeps the event loop alive.
    // No need for a keepAlive interval — it would just add noise.
    // Return without calling process.exit() — the watcher + SIGINT handler
    // take over from here.
    return;
  }

  // v1.0.2: Feedback line — printed after all output, only in table format
  if (config.format !== 'json' && config.format !== 'markdown' && config.format !== 'sarif') {
    console.log('\n💬 Found a bug or want a feature? → https://gitlab.com/theredhacker0345/shadowaudit/discussions');
  }

  // v1.2.0: ABOM (API Bill of Materials) generation
  if (options.abom === true) {
    const scanResult = result as ComparisonResult | undefined;
    const findings = scanResult?.findings ?? [];

    const documentedPaths = new Set<string>();
    if (scanResult?.documentedRoutes) {
      for (const dr of scanResult.documentedRoutes) {
        documentedPaths.add(dr.path);
      }
    }

    const manifest = generateABOM(scannedRoutes, findings, {
      framework,
      directory: config.dir || '.',
      specFile: config.spec || null,
      toolVersion: PKG_VERSION,
      documentedPaths,
    });

    const signedManifest = options.abomSign
      ? signABOM(manifest, options.abomSign)
      : manifest;

    const outputPath = options.abomOutput || './abom.json';
    fs.writeFileSync(outputPath, JSON.stringify(signedManifest, null, 2));

    if (config.format !== 'json' && config.format !== 'markdown' && config.format !== 'sarif') {
      console.log(formatABOMSummary(signedManifest));
      logger.success(`ABOM manifest written to ${outputPath}`);
    } else {
      // In machine-readable mode, still write the file but don't print summary
      logger.info(`ABOM manifest written to ${outputPath}`);
    }
  }

  // v1.1.0: Cloud upload + upgrade trigger
  // If --cloud is set, push scan results to the dashboard.
  // Always print the upgrade trigger line (non-intrusive, one line).
  if (options.cloud === true) {
    // Use 'as' to bypass TS control-flow narrowing (result may be assigned
    // in a conditional block above, but TS incorrectly narrows to 'never')
    const scanResult = result as ComparisonResult | undefined;
    const findings = scanResult?.findings ?? [];
    const payload: CloudScanPayload = {
      timestamp: new Date().toISOString(),
      tool: 'shadowaudit',
      version: PKG_VERSION,
      framework,
      dir: config.dir || '.',
      spec: config.spec || null,
      stats: {
        total: scannedRoutes.filter(r => r.method !== 'USE').length,
        documented: scanResult?.stats?.documented ?? 0,
        undocumented: findings.length,
        critical: findings.filter(f => f.severity === 'CRITICAL').length,
        high: findings.filter(f => f.severity === 'HIGH').length,
        info: findings.filter(f => f.severity === 'INFO').length,
      },
      findings: findings.map(f => ({
        severity: f.severity,
        method: f.route.method,
        path: f.route.path,
        file: f.route.file,
        line: f.route.line,
        hasAuth: f.route.hasAuth,
        reason: f.reason,
      })),
      scannedRoutes: scannedRoutes.filter(r => r.method !== 'USE').map(r => ({
        method: r.method,
        path: r.path,
        file: r.file,
        line: r.line,
        hasAuth: r.hasAuth,
      })),
    };

    // v1.5.0: Save the cloud token to ~/.shadowaudit/token so future
    // non-cloud scans can show the correct dashboard URL in the CTA.
    const cloudToken = getCloudToken();
    if (cloudToken) {
      saveToken(cloudToken);
    }

    logger.info('Uploading scan results to shadowaudit.dev...');
    const uploadResult = await uploadScan(payload);
    if (config.format !== 'json' && config.format !== 'markdown' && config.format !== 'sarif') {
      printUpgradeTrigger(uploadResult);
    }
  } else {
    // v1.5.0: Even without --cloud, print the CTA block with the dashboard URL
    // and badge markdown so users know where to view their results.
    if (config.format !== 'json' && config.format !== 'markdown' && config.format !== 'sarif') {
      printUpgradeTrigger();
      printCloudCTA(getStoredToken());
    }
  }

  // v1.5.0: --share — create a shareable read-only report link
  if (options.share === true) {
    const scanResult = result as ComparisonResult | undefined;
    const findings = scanResult?.findings ?? [];
    const sharePayload: SharePayload = {
      framework,
      totalRoutes: scannedRoutes.filter(r => r.method !== 'USE').length,
      undocumented: findings.length,
      critical: findings.filter(f => f.severity === 'CRITICAL').length,
      high: findings.filter(f => f.severity === 'HIGH').length,
      findings: findings.map(f => ({
        severity: f.severity,
        method: f.route.method,
        path: f.route.path,
        file: f.route.file,
        line: f.route.line,
        hasAuth: f.route.hasAuth,
      })),
      expiresIn: '7d',
    };

    if (config.format !== 'json' && config.format !== 'markdown' && config.format !== 'sarif') {
      const shareResult = await createShareReport(sharePayload);
      printShareResult(shareResult);
    }
  }

  process.exit(initialExitCode);
}

main();
