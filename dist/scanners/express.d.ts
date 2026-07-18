import { Route, MountPoint } from '../types';
/**
 * Parse a single source string and return the routes detected in it.
 *
 * Performs steps B (AST parsing) and C (route detection) only — no file
 * discovery, no deduplication, no sorting. Exposed for unit testing so AST
 * behavior can be verified without writing fixtures to disk.
 *
 * `code` is also fed to `detectAuthInRoute` as the `fileContent` argument
 * so auth detection can scan the surrounding scope of each route.
 */
export declare function parseRoutesFromCode(code: string, filename: string, authPatterns?: string[]): Promise<Route[]>;
/**
 * Detects `app.use('/prefix', router)` mount points in a source file.
 *
 * A mount point is an `app.use()` (or `router.use()`) call where:
 *   - The first argument is a StringLiteral (the mount prefix)
 *   - The prefix is NOT just '/' (that's a global middleware, not a mount)
 *   - The second argument is a router variable (Identifier) or a
 *     `require('./path')` call
 *
 * Mount points are returned as MountPoint[] so the scanner can prepend the
 * prefix to routes defined in the mounted router file.
 *
 *   app.use('/api/v1', userRouter)              → { prefix: '/api/v1', target: 'userRouter' }
 *   app.use('/api/v1', require('./routes/users')) → { prefix: '/api/v1', target: './routes/users' }
 *   app.use('/', globalMiddleware)              → SKIPPED (prefix is '/')
 *
 * VARIABLE NAME RESOLUTION: When the target is a variable name (e.g.
 * `userRouter`), we look for `const userRouter = require('./path')`
 * declarations in the SAME file. If found, we resolve the variable to its
 * require path so `applyMountPrefixes` can map it to an actual file.
 */
export declare function detectMountPoints(fileContent: string, filePath: string): MountPoint[];
/**
 * Applies mount prefixes to routes based on detected mount points.
 *
 * Heuristic:
 *   1. For each MountPoint with a `target` that's a require path (e.g.
 *      './routes/users'), resolve it to an actual file. All routes in that
 *      file get the prefix prepended.
 *   2. For each MountPoint with a `target` that's a variable name, we can't
 *      resolve it without full module graph analysis — skip it (best-effort).
 *   3. Never double-apply a prefix: if a route's path already starts with
 *      the prefix, leave it as-is.
 *   4. If a route file is mounted at MULTIPLE prefixes (rare), duplicate the
 *      route with each prefix.
 *
 * This is a heuristic — it won't catch every real-world mount pattern, but
 * it fixes the most common case (`app.use('/api/v1', require('./routes/x'))`)
 * which was producing 100% false positives in v0.1.0.
 */
/**
 * v1.0.1: FIX 6 — Graph-based mount prefix resolution for deep router chains.
 *
 * Replaces the old 1-level resolution with a recursive graph walk.
 *
 * Algorithm:
 *   1. Build a mount graph: Map<targetFile, Array<{prefix, sourceFile}>>
 *   2. For each route file, DFS backwards through the graph to find ALL mount
 *      chains leading to it, accumulating prefixes as we go.
 *   3. Apply the full accumulated prefix to each route.
 *   4. Cycle detection: if we revisit a file, break and warn.
 *   5. Max depth: 20 hops (safety limit).
 */
export declare function applyMountPrefixes(routes: Route[], mountPoints: MountPoint[], allFiles: string[]): Route[];
/**
 * Recursively scan a directory for Express.js route definitions.
 *
 * Pipeline:
 *   A. Discover all .js / .ts files (excluding ignore segments, test files,
 *      spec files, and __tests__ directories).
 *   B. Parse each file with @babel/parser (errorRecovery enabled so one bad
 *      file doesn't crash the scan).
 *   C. Walk each AST with @babel/traverse, extracting route definitions.
 *      For each route, run `detectAuthInRoute` against the file content +
 *      `authPatterns` to set `route.hasAuth`.
 *   D. Detect `app.use('/prefix', router)` mount points in every file.
 *   E. Apply mount prefixes to routes whose source file is mounted.
 *   F. Deduplicate by (method, path, file) — keep first occurrence.
 *      Dedup runs AFTER prefix application so prefixed routes dedup correctly.
 *   G. Sort by file (alphabetical) then line (ascending).
 */
export declare function scanExpress(dir: string, ignore: string[], authPatterns?: string[], concurrency?: number): Promise<Route[]>;
export default scanExpress;
//# sourceMappingURL=express.d.ts.map