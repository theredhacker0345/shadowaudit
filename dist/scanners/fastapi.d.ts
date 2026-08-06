import { Route, MountPoint } from '../types';
/**
 * Parse a Python source string and return the FastAPI routes detected in it.
 *
 * Performs route detection (regex) and auth detection (window scan) only —
 * no file discovery, no deduplication, no sorting. Exposed for unit testing
 * so the regex and auth logic can be verified without writing fixtures to
 * disk.
 *
 * @param code       Raw Python source text
 * @param filename   Relative path (for the Route.file field)
 * @param authPatterns  User-configured auth patterns (merged with hardcoded)
 */
export declare function parseRoutesFromPython(code: string, filename: string, authPatterns: string[]): Promise<Route[]>;
/**
 * Detects `app.include_router(router, prefix='/api/v1')` mount points in a
 * FastAPI source file.
 */
export declare function detectFastAPIMountPoints(fileContent: string, filePath: string): MountPoint[];
/**
 * Recursively scan a directory for FastAPI route definitions.
 *
 * Pipeline:
 *   A. Discover all .py files (excluding ignore segments, test files,
 *      test/ and tests/ directories).
 *   B. For each file, regex-scan line-by-line for `@obj.method('/path')`
 *      decorator patterns.
 *   C. For each route, scan the decorator line + 10 lines below for auth
 *      patterns (Depends(), Security(), etc.).
 *   D. Detect `app.include_router(router, prefix='/api')` mount points AND
 *      `router = APIRouter(prefix='/api')` constructor prefixes.
 *   E. Apply mount prefixes to routes via import tracking + module resolution.
 *   F. Deduplicate by (method, path, file) — keep first occurrence.
 *   G. Sort by file (alphabetical) then line (ascending).
 *
 * v0.3.1: Full prefix reconciliation for FastAPI:
 *   - `app.include_router(router, prefix='/api')` prefixes are applied
 *   - `router = APIRouter(prefix='/api')` constructor prefixes are applied
 *   - Cross-file import resolution (`from .routes import router`) is supported
 */
export declare function scanFastAPI(dir: string, ignore: string[], authPatterns: string[], concurrency?: number): Promise<Route[]>;
export default scanFastAPI;
//# sourceMappingURL=fastapi.d.ts.map