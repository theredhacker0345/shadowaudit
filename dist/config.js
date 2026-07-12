"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadConfig = loadConfig;
const cosmiconfig_1 = require("cosmiconfig");
const logger_1 = require("./utils/logger");
const DEFAULT_AUTH_PATTERNS = [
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
const DEFAULT_IGNORE = ['node_modules', 'dist', '.git', 'coverage'];
const DEFAULTS = {
    dir: process.cwd(),
    format: 'table',
    failOn: 'critical',
    authPatterns: DEFAULT_AUTH_PATTERNS,
    ignore: DEFAULT_IGNORE,
};
// Explicit searchPlaces — ensures `.shadowaudit.yml` is discovered in addition
// to the rc-style files cosmiconfig looks for by default.
const SEARCH_PLACES = [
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
const VALID_KEYS = new Set([
    'spec',
    'dir',
    'format',
    'failOn',
    'authPatterns',
    'ignore',
]);
const VALID_FORMATS = new Set(['table', 'json', 'sarif']);
const VALID_FAIL_ON = new Set(['critical', 'high', 'info']);
/**
 * v0.5.0: Validates the config file for typos, wrong types, and invalid enum
 * values. Logs warnings (not errors) so the scan still runs — the user can
 * fix the config at their own pace.
 */
function validateConfig(fileConfig) {
    if (!fileConfig || typeof fileConfig !== 'object')
        return;
    // Check for unknown keys (typos)
    for (const key of Object.keys(fileConfig)) {
        if (!VALID_KEYS.has(key)) {
            logger_1.logger.warn(`Unknown config key '${key}' — check for typos in .shadowaudit.yml. Valid keys: ${[...VALID_KEYS].join(', ')}`);
        }
    }
    // Check format value
    if (fileConfig.format && !VALID_FORMATS.has(fileConfig.format)) {
        logger_1.logger.warn(`Invalid format '${fileConfig.format}' — must be one of: table, json, sarif. Using default: table`);
    }
    // Check failOn value
    if (fileConfig.failOn && !VALID_FAIL_ON.has(fileConfig.failOn)) {
        logger_1.logger.warn(`Invalid failOn '${fileConfig.failOn}' — must be one of: critical, high, info. Using default: critical`);
    }
    // Check authPatterns is an array
    if (fileConfig.authPatterns && !Array.isArray(fileConfig.authPatterns)) {
        logger_1.logger.warn(`authPatterns must be an array of strings — got ${typeof fileConfig.authPatterns}. Ignoring.`);
    }
    // Check ignore is an array
    if (fileConfig.ignore && !Array.isArray(fileConfig.ignore)) {
        logger_1.logger.warn(`ignore must be an array of strings — got ${typeof fileConfig.ignore}. Ignoring.`);
    }
}
async function loadConfig(cliFlags) {
    const explorer = (0, cosmiconfig_1.cosmiconfig)('shadowaudit', { searchPlaces: SEARCH_PLACES });
    const searched = await explorer.search(process.cwd());
    let fileConfig = {};
    if (searched && searched.isEmpty !== true && searched.config) {
        logger_1.logger.info(`Config loaded from: ${searched.filepath}`);
        fileConfig = searched.config;
        // v0.5.0: Validate the config file for typos and invalid values
        validateConfig(fileConfig);
    }
    else {
        logger_1.logger.info('No config file found, using defaults');
    }
    const merged = {
        ...DEFAULTS,
        ...fileConfig,
        ...cliFlags,
    };
    return merged;
}
exports.default = loadConfig;
//# sourceMappingURL=config.js.map