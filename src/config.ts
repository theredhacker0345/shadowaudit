import { cosmiconfig } from 'cosmiconfig';
import { Config } from './types';
import { logger } from './utils/logger';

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

const DEFAULTS: Config = {
  dir: process.cwd(),
  format: 'table',
  failOn: 'critical',
  authPatterns: DEFAULT_AUTH_PATTERNS,
  ignore: DEFAULT_IGNORE,
};

// Explicit searchPlaces — ensures `.shadowaudit.yml` is discovered in addition
// to the rc-style files cosmiconfig looks for by default.
const SEARCH_PLACES: string[] = [
  'package.json',
  '.shadowauditrc',
  '.shadowauditrc.json',
  '.shadowauditrc.yaml',
  '.shadowauditrc.yml',
  '.shadowauditrc.js',
  '.shadowauditrc.cjs',
  '.shadowaudit.yml',
  '.shadowaudit.yaml',
  'shadowaudit.config.js',
  'shadowaudit.config.cjs',
];

/**
 * Loads and merges shadowaudit configuration from two sources:
 *
 *   1. CLI flags (highest priority — always wins)
 *   2. .shadowaudit.yml / .shadowauditrc / shadowaudit.config.js
 *      discovered by cosmiconfig (used when no CLI flag is provided)
 *
 * Any value still missing after the merge falls back to built-in defaults.
 */
const VALID_KEYS = new Set<string>([
  'spec',
  'dir',
  'format',
  'failOn',
  'authPatterns',
  'ignore',
]);

const VALID_FORMATS = new Set<string>(['table', 'json', 'sarif']);
const VALID_FAIL_ON = new Set<string>(['critical', 'high', 'info']);

/**
 * v0.5.0: Validates the config file for typos, wrong types, and invalid enum
 * values. Logs warnings (not errors) so the scan still runs — the user can
 * fix the config at their own pace.
 */
function validateConfig(fileConfig: Partial<Config>): void {
  if (!fileConfig || typeof fileConfig !== 'object') return;

  // Check for unknown keys (typos)
  for (const key of Object.keys(fileConfig)) {
    if (!VALID_KEYS.has(key)) {
      logger.warn(
        `Unknown config key '${key}' — check for typos in .shadowaudit.yml. Valid keys: ${[...VALID_KEYS].join(', ')}`,
      );
    }
  }

  // Check format value
  if (fileConfig.format && !VALID_FORMATS.has(fileConfig.format)) {
    logger.warn(
      `Invalid format '${fileConfig.format}' — must be one of: table, json, sarif. Using default: table`,
    );
  }

  // Check failOn value
  if (fileConfig.failOn && !VALID_FAIL_ON.has(fileConfig.failOn)) {
    logger.warn(
      `Invalid failOn '${fileConfig.failOn}' — must be one of: critical, high, info. Using default: critical`,
    );
  }

  // Check authPatterns is an array
  if (fileConfig.authPatterns && !Array.isArray(fileConfig.authPatterns)) {
    logger.warn(
      `authPatterns must be an array of strings — got ${typeof fileConfig.authPatterns}. Ignoring.`,
    );
  }

  // Check ignore is an array
  if (fileConfig.ignore && !Array.isArray(fileConfig.ignore)) {
    logger.warn(
      `ignore must be an array of strings — got ${typeof fileConfig.ignore}. Ignoring.`,
    );
  }
}

export async function loadConfig(cliFlags: Partial<Config>): Promise<Config> {
  const explorer = cosmiconfig('shadowaudit', { searchPlaces: SEARCH_PLACES });
  const searched = await explorer.search(process.cwd());

  let fileConfig: Partial<Config> = {};
  if (searched && searched.isEmpty !== true && searched.config) {
    logger.info(`Config loaded from: ${searched.filepath}`);
    fileConfig = searched.config as Partial<Config>;
    // v0.5.0: Validate the config file for typos and invalid values
    validateConfig(fileConfig);
  } else {
    logger.info('No config file found, using defaults');
  }

  const merged: Config = {
    ...DEFAULTS,
    ...fileConfig,
    ...cliFlags,
  };

  return merged;
}

export default loadConfig;
