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
export async function loadConfig(cliFlags: Partial<Config>): Promise<Config> {
  const explorer = cosmiconfig('shadowaudit', { searchPlaces: SEARCH_PLACES });
  const searched = await explorer.search(process.cwd());

  let fileConfig: Partial<Config> = {};
  if (searched && searched.isEmpty !== true && searched.config) {
    logger.info(`Config loaded from: ${searched.filepath}`);
    fileConfig = searched.config as Partial<Config>;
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
