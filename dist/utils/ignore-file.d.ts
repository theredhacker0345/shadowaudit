/**
 * .shadowauditignore — like .gitignore but for routes.
 *
 * Each line is a glob pattern that matches against ROUTE PATHS (not file paths).
 * Routes matching any pattern are excluded from the scan output.
 *
 * Example .shadowauditignore:
 *   # Health checks — no auth needed
 *   /health
 *   /healthz
 *   /ready
 *
 *   # Internal metrics — intentionally exposed for monitoring
 *   /metrics
 *   /api/internal/*
 *
 *   # Debug routes — disabled in production
 *   /debug/*
 *
 * Lines starting with # are comments. Empty lines are ignored.
 * Patterns are matched with minimatch — same syntax as .gitignore.
 *
 * Usage:
 *   const ignore = loadIgnoreFile('./src');
 *   if (ignore.matches('/api/internal/metrics')) { /* skip this route *\/ }
 */
export interface IgnorePattern {
    raw: string;
    pattern: string;
    negated: boolean;
}
export interface IgnoreFile {
    patterns: IgnorePattern[];
    fileCount: number;
}
/**
 * Load a .shadowauditignore file from the given directory.
 *
 * Looks for `.shadowauditignore` in the scan directory. If found, parses
 * it into a list of patterns. If not found, returns an empty IgnoreFile
 * (no patterns — nothing gets ignored).
 *
 * @param scanDir The directory being scanned (where .shadowauditignore lives)
 * @returns IgnoreFile object with parsed patterns + count
 */
export declare function loadIgnoreFile(scanDir: string): IgnoreFile;
/**
 * Check whether a route path matches any ignore pattern.
 *
 * A route is ignored if it matches at least one positive pattern AND
 * doesn't match any later negated pattern (re-include).
 *
 * Uses minimatch for glob matching. Supports:
 *   *        matches anything except /
 *   **       matches anything including /
 *   ?        matches a single character except /
 *   [abc]    matches one of the chars
 *   {a,b}    matches a or b
 *
 * @param ignore Loaded IgnoreFile
 * @param routePath The route path to check (e.g., /api/users/:id)
 * @returns true if the route should be ignored (excluded from output)
 */
export declare function shouldIgnoreRoute(ignore: IgnoreFile, routePath: string): boolean;
/**
 * Filter an array of items, removing any whose `path` matches the
 * .shadowauditignore patterns. Returns a new array — does not mutate.
 *
 * Supports two item shapes:
 *   1. Flat:    { path: '/api/users' }                  (Route objects)
 *   2. Nested:  { route: { path: '/api/users' }, ... }  (Finding objects)
 *
 * @param ignore Loaded IgnoreFile (or null if no file found)
 * @param items Array of routes or findings
 * @returns Filtered array (items that should be included)
 */
export declare function filterIgnoredRoutes<T extends {
    path?: string;
    route?: {
        path?: string;
    };
}>(ignore: IgnoreFile | null, items: T[]): T[];
//# sourceMappingURL=ignore-file.d.ts.map