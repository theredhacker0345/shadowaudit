import { Config } from './types';
/**
 * Loads and merges shadowaudit configuration from two sources:
 *
 *   1. CLI flags (highest priority — always wins)
 *   2. .shadowaudit.yml / .shadowauditrc / shadowaudit.config.js
 *      discovered by cosmiconfig (used when no CLI flag is provided)
 *
 * Any value still missing after the merge falls back to built-in defaults.
 */
export declare function loadConfig(cliFlags: Partial<Config>): Promise<Config>;
export default loadConfig;
//# sourceMappingURL=config.d.ts.map