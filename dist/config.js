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
async function loadConfig(cliFlags) {
    const explorer = (0, cosmiconfig_1.cosmiconfig)('shadowaudit', { searchPlaces: SEARCH_PLACES });
    const searched = await explorer.search(process.cwd());
    let fileConfig = {};
    if (searched && searched.isEmpty !== true && searched.config) {
        logger_1.logger.info(`Config loaded from: ${searched.filepath}`);
        fileConfig = searched.config;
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