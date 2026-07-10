#!/usr/bin/env node

import { Command } from 'commander';
import { logger } from './utils/logger';
import { loadConfig } from './config';
import { Config } from './types';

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

  logger.warn('Scanner engine not yet implemented — run prompt 3 next');

  process.exit(0);
}

main();
