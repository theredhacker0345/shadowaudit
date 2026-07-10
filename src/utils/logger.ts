import chalk from 'chalk';

/**
 * Colored console output utility for shadowaudit.
 *
 * Each method writes a single line to stdout (or stderr for error/critical)
 * with a fixed-width, color-coded prefix so log streams stay scannable.
 */
export const logger = {
  info(message: string): void {
    console.log(`${chalk.blue('[INFO]')} ${message}`);
  },

  success(message: string): void {
    console.log(`${chalk.green('[✓]')} ${message}`);
  },

  warn(message: string): void {
    console.log(`${chalk.yellow('[WARN]')} ${message}`);
  },

  error(message: string): void {
    console.error(`${chalk.red('[ERROR]')} ${message}`);
  },

  critical(message: string): void {
    console.error(`${chalk.red.bold('[CRITICAL]')} ${message}`);
  },
};

export default logger;
