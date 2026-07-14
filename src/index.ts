#!/usr/bin/env node

import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
// eslint-disable-next-line @typescript-eslint/no-var-requires
import { version as PKG_VERSION } from '../package.json';
import { logger } from './utils/logger';
import { loadConfig } from './config';
import { scanExpress } from './scanners/express';
import { scanFastAPI } from './scanners/fastapi';
import { scanDjango } from './scanners/django';
import { scanFlask } from './scanners/flask';
import { scanNestJS } from './scanners/nestjs';
import { parseSpec, parseSpecRaw } from './parsers/spec';
import { compareRoutes, extractSpecPrefixes } from './comparator';
import { runFormatter } from './formatters/index';
import { generateSpec } from './generators/spec';
import { loadCache, saveCache, computeDiff, ensureGitignore, CACHE_FILENAME, CACHE_VERSION, DiffCache, DiffResult } from './diff';
import { Config, Route } from './types';

const program = new Command();

program
  .name('shadowaudit')
  .version(PKG_VERSION)
  .description('Static API security scanner for undocumented routes')
  .option('--dir <path>', 'Directory to scan')
  .option('--spec <path>', 'Path to OpenAPI/Swagger spec file')
  .option('--format <type>', 'Output format: table, json, sarif')
  .option('--fail-on <level>', 'Fail CI pipeline on: critical, high, info')
  .option('--framework <name>', 'Force framework: express, fastapi, django, flask, nestjs')
  .option('--generate-spec', 'Generate OpenAPI spec from scanned routes (no comparison)')
  .option('--diff', 'Show only new findings since last scan (requires persistent cache)');

/**
 * Auto-detects the web framework of a project by inspecting dependency
 * manifest files. Returns null if no framework can be confidently detected.
 *
 * Detection order (first match wins):
 *   1. package.json exists              → 'express'
 *   2. requirements.txt contains fastapi → 'fastapi'
 *   3. requirements.txt contains django  → 'django'
 *   4. pyproject.toml contains fastapi    → 'fastapi'
 *   5. pyproject.toml contains django     → 'django'
 *   6. none of the above                  → null
 *
 * The Express check is intentionally broad — if a package.json exists, we
 * assume Express because shadowaudit doesn't yet support Koa/Nest/etc.
 * Users with other Node frameworks can override with --framework.
 */
async function detectFramework(
  dir: string,
): Promise<'express' | 'fastapi' | 'django' | 'flask' | 'nestjs' | null> {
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
  let framework: string;
  if (options.framework !== undefined) {
    framework = options.framework;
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

  // Handle unknown framework (auto-detection failed) now that config is loaded.
  if (framework === 'unknown') {
    console.log('╔════════════════════════════════╗');
    console.log(`║     shadowaudit v${PKG_VERSION.padEnd(13)}║`);
    console.log('║     API Shadow Route Scanner   ║');
    console.log('╚════════════════════════════════╝');
    logger.warn(
      'Could not auto-detect framework. Use --framework express|fastapi|django',
    );
    process.exit(0);
  }

  // Display the framework name nicely: if auto-detected, show the detected
  // name; if user-specified, show what they passed.
  const frameworkDisplay =
    options.framework === undefined
      ? `${framework} (auto-detected)`
      : framework;

  console.log('╔════════════════════════════════╗');
  console.log(`║     shadowaudit v${PKG_VERSION.padEnd(13)}║`);
  console.log('║     API Shadow Route Scanner   ║');
  console.log('╚════════════════════════════════╝');

  logger.info(`Directory : ${config.dir}`);
  logger.info(`Spec file : ${config.spec ?? 'not provided'}`);
  logger.info(`Format    : ${config.format}`);
  logger.info(`Fail on   : ${config.failOn}`);
  logger.info(`Framework : ${frameworkDisplay}`);

  let scannedRoutes: Route[] = [];

  if (framework === 'express') {
    logger.info('Running Express.js route scanner...');
    scannedRoutes = await scanExpress(
      config.dir!,
      config.ignore!,
      config.authPatterns!,
    );
    logger.success(
      `Found ${scannedRoutes.length} routes in ${config.dir}`,
    );
    scannedRoutes.forEach((r) => {
      const authTag = r.hasAuth ? ' [auth]' : ' [no auth]';
      logger.info(
        `  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`,
      );
    });
  } else if (framework === 'fastapi') {
    logger.info('Running FastAPI route scanner...');
    scannedRoutes = await scanFastAPI(
      config.dir!,
      config.ignore!,
      config.authPatterns!,
    );
    logger.success(
      `Found ${scannedRoutes.length} FastAPI routes in ${config.dir}`,
    );
    scannedRoutes.forEach((r) => {
      const authTag = r.hasAuth ? ' [auth]' : ' [no auth]';
      logger.info(
        `  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`,
      );
    });
  } else if (framework === 'django') {
    logger.info('Running Django route scanner...');
    scannedRoutes = await scanDjango(
      config.dir!,
      config.ignore!,
      config.authPatterns!,
    );
    logger.success(
      `Found ${scannedRoutes.length} Django routes in ${config.dir}`,
    );
    scannedRoutes.forEach((r) => {
      const authTag = r.hasAuth ? ' [auth]' : ' [no auth]';
      logger.info(
        `  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`,
      );
    });
  } else if (framework === 'flask') {
    logger.info('Running Flask route scanner...');
    scannedRoutes = await scanFlask(
      config.dir!,
      config.ignore!,
      config.authPatterns!,
    );
    logger.success(
      `Found ${scannedRoutes.length} Flask routes in ${config.dir}`,
    );
    scannedRoutes.forEach((r) => {
      const authTag = r.hasAuth ? ' [auth]' : ' [no auth]';
      logger.info(
        `  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`,
      );
    });
  } else if (framework === 'nestjs') {
    logger.info('Running NestJS route scanner...');
    scannedRoutes = await scanNestJS(
      config.dir!,
      config.ignore!,
      config.authPatterns!,
    );
    logger.success(
      `Found ${scannedRoutes.length} NestJS routes in ${config.dir}`,
    );
    scannedRoutes.forEach((r) => {
      const authTag = r.hasAuth ? ' [auth]' : ' [no auth]';
      logger.info(
        `  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`,
      );
    });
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
    process.exit(1);
  }

  if (!config.spec) {
    logger.warn(
      'No spec file provided — skipping delta comparison. Use --spec to enable.',
    );
    process.exit(0);
  }

  // Load raw spec for prefix extraction, then the route list, then compare.
  const rawSpec = await parseSpecRaw(config.spec);
  const documentedRoutes = await parseSpec(config.spec);
  const prefixes = rawSpec ? extractSpecPrefixes(rawSpec) : {};

  const result = compareRoutes(scannedRoutes, documentedRoutes, {
    specBasePath: prefixes.basePath,
    specServerPrefix: prefixes.serverPrefix,
  });

  // v0.6.0: --diff mode
  let diffResult: DiffResult | null = null;
  let effectiveFindings = result.findings;
  let isDiffFirstRun = false;

  if (options.diff) {
    // v0.6.1: --diff requires --spec check moved above (before !config.spec)
    const cacheFile = path.join(process.cwd(), CACHE_FILENAME);
    ensureGitignore(process.cwd());
    const cache = loadCache(cacheFile);

    const currentMeta = {
      dir: config.dir || '.',
      spec: config.spec,
      framework,
    };

    if (!cache) {
      // EDGE 1: First run
      isDiffFirstRun = true;
      logger.info('First run — no previous scan to compare. Showing all findings. Cache saved.');
    } else if (cache.version !== CACHE_VERSION) {
      // EDGE 3: Version mismatch
      logger.warn(`Cache from older version (${cache.version}), running full scan`);
    } else if (
      cache.scanMeta.dir !== currentMeta.dir ||
      cache.scanMeta.spec !== currentMeta.spec
    ) {
      // EDGE 4: Different scan target
      logger.warn('Cache is from different scan target, running full scan');
    } else {
      // Normal diff — compute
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

    // Always save cache after scan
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

  // Render the full findings report via the configured formatter
  // Restore console.log first so JSON/SARIF output goes to real stdout.
  if (isMachineReadable) {
    console.log = origConsoleLog;
  }

  // v0.6.0: If diff mode, replace findings with diff findings for display
  if (options.diff && diffResult) {
    const diffResultAdjusted: typeof result = {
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

    // Show resolved findings in table mode
    if (config.format === 'table' && diffResult.resolvedFindings.length > 0) {
      console.log('');
      console.log('✓ Resolved since last scan:');
      diffResult.resolvedFindings.forEach(f => {
        console.log(`  ✓ ${f.route.method} ${f.route.path} (${f.route.file}:${f.route.line})`);
      });
    }
  } else if (options.diff && isDiffFirstRun) {
    runFormatter(result, config, exitCode);
  } else {
    runFormatter(result, config, exitCode);
  }

  process.exit(exitCode);
}

main();
