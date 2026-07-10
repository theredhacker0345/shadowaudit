import { readFile } from 'fs/promises';
import globCb, { GlobOptions } from 'glob';
import * as path from 'path';
import { Route, MountPoint } from '../types';
import { logger } from '../utils/logger';

// glob v8 exposes a callback-style API; promisify it manually so we get a
// clean Promise<string[]> without depending on @types/glob. (Same pattern
// as src/scanners/express.ts.)
function glob(pattern: string, options: GlobOptions): Promise<string[]> {
  return new Promise((resolve, reject) => {
    globCb(
      pattern,
      options,
      (err: Error | null, matches: string[] | undefined) => {
        if (err) reject(err);
        else resolve(matches ?? []);
      },
    );
  });
}

const HTTP_METHODS = new Set<string>([
  'get',
  'post',
  'put',
  'delete',
  'patch',
  'options',
  'head',
]);

/**
 * Hardcoded FastAPI auth patterns — ALWAYS checked regardless of the user's
 * `authPatterns` config. These cover the most common FastAPI auth idioms:
 *
 *   - `Depends(get_current_user)`     — dependency injection (most common)
 *   - `Security(get_current_user)`    — security scopes
 *   - `oauth2_scheme`                 — OAuth2 password flow
 *   - `HTTPBearer` / `HTTPBasic`      — HTTP auth schemes
 *   - `APIKeyHeader` / `APIKeyQuery`  — API key auth
 *   - `login_required` / `jwt_required` — decorator-style auth (Flask-Login
 *     and Flask-JWT patterns, sometimes ported to FastAPI)
 */
const HARDCODED_PATTERNS: readonly string[] = [
  'Depends(',
  'Security(',
  'oauth2_scheme',
  'get_current_user',
  'verify_token',
  'HTTPBearer',
  'HTTPBasic',
  'APIKeyHeader',
  'APIKeyQuery',
  'require_auth',
  'login_required',
  'jwt_required',
  'current_user',
];

/**
 * How many lines AFTER the decorator to scan for auth. FastAPI function
 * signatures routinely span 5-10 lines when they have typed parameters with
 * `Depends()` defaults, so 10 lines catches the full signature in virtually
 * all real-world code.
 */
const AUTH_WINDOW_BELOW = 10;

/**
 * Matches a FastAPI route decorator line.
 *
 *   @app.get('/users')
 *   @router.post("/products/{id}")
 *   @api.put("/items")
 *
 * Capture groups:
 *   1 — leading whitespace (ignored)
 *   2 — object name (app, router, api, anything)
 *   3 — HTTP method (lowercased)
 *   4 — path string (single or double quoted)
 *
 * The regex is case-insensitive on the HTTP method so `@app.GET('/x')` also
 * matches (non-idiomatic but legal Python).
 */
const DECORATOR_REGEX =
  /^(\s*)@(\w+)\.(get|post|put|delete|patch|options|head)\s*\(\s*['"](.*?)['"]/i;

/**
 * Detects auth in a FastAPI route by scanning the decorator line itself
 * plus up to 10 lines below (the function signature where `Depends()`,
 * `Security()`, and typed parameters with auth defaults live).
 *
 * IMPORTANT: sibling decorator lines (other `@app.get(...)` /
 * `@router.post(...)` declarations) are STRIPPED from the window before
 * pattern matching. Otherwise auth middleware used by a SIBLING route
 * (e.g. `Depends(get_current_user)` on the next route down) would leak
 * into the current route's auth check and produce false positives.
 *
 * Returns true on the first pattern match (user-configured OR hardcoded).
 */
function detectPythonAuth(
  lines: string[],
  decoratorLine: number,
  authPatterns: string[],
): boolean {
  // decoratorLine is 1-indexed; convert to 0-indexed array access.
  const startIdx = decoratorLine - 1;
  const endIdx = Math.min(
    lines.length - 1,
    startIdx + AUTH_WINDOW_BELOW,
  );

  // Build the window text, stripping sibling decorator lines to prevent
  // auth leakage between adjacent route definitions.
  const kept: string[] = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const line = lines[i] ?? '';
    // The first line (i === startIdx) is THIS route's decorator — keep it
    // (it may contain inline `dependencies=[Depends(...)]`). Subsequent
    // decorator lines belong to sibling routes — strip them.
    if (i !== startIdx && DECORATOR_REGEX.test(line)) {
      // Once we hit a sibling decorator, stop scanning — everything after
      // belongs to the sibling's function, not this route.
      break;
    }
    kept.push(line);
  }
  const windowText = kept.join('\n');

  // User-configured patterns first (cheap, often fewer than hardcoded).
  for (const p of authPatterns) {
    if (p && windowText.includes(p)) return true;
  }
  // Then hardcoded FastAPI patterns.
  for (const p of HARDCODED_PATTERNS) {
    if (windowText.includes(p)) return true;
  }
  return false;
}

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
export async function parseRoutesFromPython(
  code: string,
  filename: string,
  authPatterns: string[],
): Promise<Route[]> {
  const lines = code.split('\n');
  const routes: Route[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(DECORATOR_REGEX);
    if (!match) continue;

    const method = match[3].toUpperCase();
    const routePath = match[4];

    // Defensive: skip if method somehow isn't a real HTTP method.
    if (!HTTP_METHODS.has(method.toLowerCase())) continue;

    const lineNum = i + 1; // 1-indexed for the Route.line field
    const hasAuth = detectPythonAuth(lines, lineNum, authPatterns);

    routes.push({
      method,
      path: routePath,
      file: filename,
      line: lineNum,
      hasAuth,
    });
  }

  return routes;
}

function dedupRoutes(routes: Route[]): Route[] {
  const seen = new Set<string>();
  const result: Route[] = [];
  for (const r of routes) {
    const key = `${r.method}|${r.path}|${r.file}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(r);
    }
  }
  return result;
}

function shouldExcludeFile(absPath: string, ignore: string[]): boolean {
  const segments = absPath.split(path.sep);

  // Exclude any path that contains a segment from the ignore array.
  for (const ig of ignore) {
    if (segments.includes(ig)) return true;
  }

  // Exclude files inside test/ or tests/ directories.
  if (segments.includes('test') || segments.includes('tests')) return true;
  if (segments.includes('__tests__')) return true;

  // Exclude Python test files (pytest convention):
  //   test_*.py and *_test.py
  const basename = path.basename(absPath);
  if (basename.startsWith('test_') && basename.endsWith('.py')) return true;
  if (basename.endsWith('_test.py')) return true;

  return false;
}

/**
 * Matches `app.include_router(router, prefix='/api/v1')` calls.
 *
 * Capture groups:
 *   1 — router variable name
 *   2 — prefix string (single or double quoted)
 *
 *   app.include_router(router, prefix='/api/v1')  →  ('router', '/api/v1')
 *   app.include_router(user_router, prefix="/api") →  ('user_router', '/api')
 */
const INCLUDE_ROUTER_REGEX =
  /\bapp\.include_router\s*\(\s*(\w+)\s*,\s*prefix\s*=\s*['"](.*?)['"]/;

/**
 * Detects `app.include_router(router, prefix='/api/v1')` mount points in a
 * FastAPI source file.
 *
 * Returns MountPoint[] — same structure as Express mount points — so the
 * same `applyMountPrefixes` heuristic from the Express scanner could be
 * applied. However, FastAPI routers are typically defined in the SAME file
 * as the include_router call (or imported by name), so cross-file require-path
 * resolution doesn't apply the same way it does for Express.
 *
 * For v0.2.0, mount points are detected and logged but prefix application is
 * a known limitation — routes are scanned as-defined. Full reconciliation
 * requires tracking `router = APIRouter()` variable assignments across files.
 */
export function detectFastAPIMountPoints(
  fileContent: string,
  filePath: string,
): MountPoint[] {
  const lines = fileContent.split('\n');
  const mountPoints: MountPoint[] = [];

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(INCLUDE_ROUTER_REGEX);
    if (!match) continue;

    const routerVar = match[1];
    const prefix = match[2];

    // Skip '/' — that's not a real prefix.
    if (prefix === '/') continue;

    mountPoints.push({
      prefix,
      file: filePath,
      line: i + 1,
      target: routerVar,
    });
  }

  return mountPoints;
}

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
 *   D. Detect `app.include_router(router, prefix='/api')` mount points.
 *      (Mount prefix application is a known limitation for v0.2.0 — see note
 *      in detectFastAPIMountPoints.)
 *   E. Deduplicate by (method, path, file) — keep first occurrence.
 *   F. Sort by file (alphabetical) then line (ascending).
 *
 * KNOWN LIMITATION: `router = APIRouter(prefix='/api/v1')` and
 * `app.include_router(router, prefix='/api')` prefixes are detected but NOT
 * applied to routes. Full reconciliation requires tracking APIRouter variable
 * assignments across files, which is planned for v0.3.0.
 */
export async function scanFastAPI(
  dir: string,
  ignore: string[],
  authPatterns: string[],
): Promise<Route[]> {
  const absDir = path.resolve(dir);
  const allRoutes: Route[] = [];
  const allMountPoints: MountPoint[] = [];

  let allFiles: string[];
  try {
    allFiles = await glob('**/*.py', {
      cwd: absDir,
      absolute: true,
      dot: false,
      nodir: true,
    });
  } catch {
    logger.warn(`Could not scan directory: ${absDir}`);
    return [];
  }

  for (const absPath of allFiles) {
    if (shouldExcludeFile(absPath, ignore)) continue;

    let content: string;
    try {
      content = await readFile(absPath, 'utf-8');
    } catch {
      logger.warn(`Could not read: ${absPath}`);
      continue;
    }

    const relPath = path.relative(absDir, absPath).replace(/\\/g, '/');
    const routes = await parseRoutesFromPython(content, relPath, authPatterns);
    allRoutes.push(...routes);

    // Detect include_router mount points (for future prefix application).
    const mountPoints = detectFastAPIMountPoints(content, relPath);
    allMountPoints.push(...mountPoints);
  }

  // Log detected mount points for debugging (prefix application is a known
  // limitation for v0.2.0).
  if (allMountPoints.length > 0) {
    logger.info(
      `Detected ${allMountPoints.length} FastAPI include_router mount point(s) — prefix application is a known limitation (see issue #1)`,
    );
  }

  const deduped = dedupRoutes(allRoutes);

  deduped.sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    return a.line - b.line;
  });

  return deduped;
}

export default scanFastAPI;
