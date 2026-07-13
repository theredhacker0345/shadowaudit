import { Finding } from './types';
/**
 * Cache schema for --diff mode.
 * Stored at .shadowaudit-cache.json in process.cwd().
 */
export interface ScanMeta {
    dir: string;
    spec: string;
    framework: string;
}
export interface DiffCache {
    version: string;
    timestamp: string;
    scanMeta: ScanMeta;
    findings: CacheFinding[];
}
export interface CacheFinding {
    method: string;
    path: string;
    file: string;
    line: number;
    severity: 'CRITICAL' | 'HIGH' | 'INFO';
    hasAuth: boolean;
}
export interface DiffResult {
    newFindings: Finding[];
    resolvedFindings: Finding[];
    unchangedFindings: Finding[];
}
export declare const CACHE_VERSION = "0.6.0";
export declare const CACHE_FILENAME = ".shadowaudit-cache.json";
/**
 * Loads the diff cache from disk.
 * Returns null if:
 *   - File doesn't exist (first run)
 *   - File is corrupted/invalid JSON
 *   - File exists but can't be parsed as DiffCache
 */
export declare function loadCache(cacheFile: string): DiffCache | null;
/**
 * Saves the diff cache to disk.
 */
export declare function saveCache(cacheFile: string, findings: Finding[], meta: ScanMeta): void;
/**
 * Computes the diff between current findings and cached findings.
 *
 * A finding is "same" if method + path + file match.
 * Severity change on same route = counts as NEW finding.
 *
 * - newFindings: in current, not in cache (or severity changed)
 * - resolvedFindings: in cache, not in current (fixed!)
 * - unchangedFindings: in both, same severity
 */
export declare function computeDiff(current: Finding[], cached: Finding[]): DiffResult;
/**
 * Ensures .shadowaudit-cache.json is in .gitignore.
 * Appends if not present. Checks first to avoid duplicates.
 */
export declare function ensureGitignore(cacheDir: string): void;
declare const _default: {
    loadCache: typeof loadCache;
    saveCache: typeof saveCache;
    computeDiff: typeof computeDiff;
    ensureGitignore: typeof ensureGitignore;
    CACHE_FILENAME: string;
    CACHE_VERSION: string;
};
export default _default;
//# sourceMappingURL=diff.d.ts.map