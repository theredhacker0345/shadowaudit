#!/usr/bin/env node

import { Command } from 'commander';
import { logger } from './utils/logger';

const program = new Command();

program
  .name('shadowaudit')
  .version('0.1.0')
  .description('Static API security scanner for undocumented routes')
  .option('--dir <path>', 'Directory to scan', process.cwd())
  .option('--spec <path>', 'Path to OpenAPI/Swagger spec file')
  .option('--format <type>', 'Output format: table, json, sarif', 'table')
  .option('--fail-on <level>', 'Fail CI pipeline on: critical, high, info', 'critical')
  .option('--framework <name>', 'Force framework: express, fastapi, django', 'auto');

function main(): void {
  program.parse(process.argv);
  const options = program.opts();

  const dir: string = options.dir;
  const spec: string | undefined = options.spec;
  const format: string = options.format;
  const failOn: string = options.failOn;
  const framework: string = options.framework;

  logger.info('shadowaudit v0.1.0');
  logger.info(`Scanning: ${dir}`);
  logger.info(`Spec: ${spec ?? 'not provided'}`);
  logger.info(`Format: ${format}`);
  logger.info(`Fail on: ${failOn}`);
  logger.info(`Framework: ${framework}`);

  logger.success('Scaffold complete — shadowaudit is ready');
  logger.warn('Scanner engine not yet implemented');

  process.exit(0);
}

main();
