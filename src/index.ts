#!/usr/bin/env node

import { Command } from 'commander';
import { logger } from './utils/logger';
import { loadConfig } from './config';
import { scanExpress } from './scanners/express';
import { parseSpec, parseSpecRaw } from './parsers/spec';
import { compareRoutes, extractSpecPrefixes } from './comparator';
import { runFormatter } from './formatters/index';
import { Config, Route } from './types';

const program = new Command();

program
  .name('shadowaudit')
  .version('0.1.0')
  .description('Static API security scanner for undocumented routes')
  .option('--dir <path>', 'Directory to scan')
  .option('--spec <path>', 'Path to OpenAPI/Swagger spec file')
  .option('--format <type>', 'Output format: table, json, sarif')
  .option('--fail-on <level>', 'Fail CI pipeline on: critical, high, info')
  .option('--framework <name>', 'Force framework: express, fastapi, django');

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
  const framework: string = options.framework ?? 'auto-detect';

  // For machine-readable formats (json, sarif), redirect all human-readable
  // console.log output to stderr so stdout contains ONLY the JSON/SARIF
  // payload. This lets users pipe `| jq` cleanly. The original console.log
  // is restored before runFormatter prints the structured output.
  //
  // We check the CLI flag directly (before loadConfig) because loadConfig
  // and the spec parser themselves emit logger.info lines to stdout.
  const isMachineReadable =
    options.format === 'json' || options.format === 'sarif';
  const origConsoleLog = console.log;
  if (isMachineReadable) {
    console.log = (...args: unknown[]) => console.error(...args);
  }

  const config: Config = await loadConfig(cliFlags);

  console.log('╔════════════════════════════════╗');
  console.log('║     shadowaudit v0.1.0         ║');
  console.log('║     API Shadow Route Scanner   ║');
  console.log('╚════════════════════════════════╝');

  logger.info(`Directory : ${config.dir}`);
  logger.info(`Spec file : ${config.spec ?? 'not provided'}`);
  logger.info(`Format    : ${config.format}`);
  logger.info(`Fail on   : ${config.failOn}`);
  logger.info(`Framework : ${framework}`);

  let scannedRoutes: Route[] = [];

  if (framework === 'express' || framework === 'auto-detect') {
    logger.info('Running Express.js route scanner...');
    scannedRoutes = await scanExpress(
      config.dir!,
      config.ignore!,
      config.authPatterns!,
    );
    logger.success(`Found ${scannedRoutes.length} routes in ${config.dir}`);
    scannedRoutes.forEach((r) => {
      const authTag = r.hasAuth ? ' [auth]' : ' [no auth]';
      logger.info(`  ${r.method} ${r.path} → ${r.file}:${r.line}${authTag}`);
    });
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

  logger.info('─'.repeat(50));
  logger.info(`Total routes scanned : ${result.stats.total}`);
  logger.info(`Documented           : ${result.stats.documented}`);
  logger.info(`Undocumented         : ${result.stats.undocumented}`);
  logger.info('─'.repeat(50));

  // Render the full findings report via the configured formatter
  // (table | json | sarif). Replaces the old one-line findings summary.
  // Restore console.log first so JSON/SARIF output goes to real stdout.
  if (isMachineReadable) {
    console.log = origConsoleLog;
  }
  runFormatter(result, config);

  // Exit code logic — fail the CI pipeline if findings breach the threshold.
  //   fail-on=critical → exit 1 if any CRITICAL findings
  //   fail-on=high     → exit 1 if any CRITICAL or HIGH findings
  //   fail-on=info     → exit 1 if any findings at all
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

  process.exit(shouldFail ? 1 : 0);
}

main();
