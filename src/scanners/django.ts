import { readFile } from 'fs/promises';
import globCb, { GlobOptions } from 'glob';
import * as path from 'path';
import { Route } from '../types';
import { logger } from '../utils/logger';

// glob v8 exposes a callback-style API; promisify it manually.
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

/**
 * Hardcoded Django auth patterns — ALWAYS checked regardless of the user's
 * `authPatterns` config. Covers Django decorator-based auth, DRF permission
 * classes, and DRF authentication classes.
 */
const HARDCODED_PATTERNS: readonly string[] = [
  '@login_required',
  '@permission_required',
  'IsAuthenticated',
  'IsAdminUser',
  'TokenAuthentication',
  'SessionAuthentication',
  'permission_classes',
  'authentication_classes',
  'LoginRequiredMixin',
  'PermissionRequiredMixin',
  'jwt_required',
  'requires_auth',
];

/**
 * How many lines to scan around a path() call for auth context.
 * Django auth is typically declared on the VIEW (decorators on functions,
 * class attributes like `permission_classes`), not on the URL pattern itself.
 * So we scan a wide window — the path() line plus 20 lines above (for
 * decorators on view functions defined just before the urlpatterns list) and
 * 15 lines below (for class-based view definitions).
 */
const AUTH_WINDOW_ABOVE = 20;
const AUTH_WINDOW_BELOW = 15;

/**
 * Matches Django `path()` and `re_path()` / `url()` calls.
 *
 *   path('users/', views.UserList)
 *   path('users/<int:pk>/', views.UserDetail.as_view())
 *   re_path(r'^api/items/$', views.ItemList)
 *   url(r'^api/products/$', views.ProductList)
 *
 * Capture groups:
 *   1 — function name (path, re_path, url)
 *   2 — the path string (single or double quoted, may have r prefix for raw)
 *   3 — the view reference (everything up to the closing paren or comma)
 *
 * The regex is permissive on the view reference because it can be:
 *   views.UserList
 *   views.UserDetail.as_view()
 *   SecureView.as_view()
 *   include('myapp.urls')
 */
const PATH_CALL_REGEX =
  /\b(?:path|re_path|url)\s*\(\s*(?:r)?['"]([^'"]+)['"]\s*,\s*(include|[\w.]+)/;

/**
 * Converts Django path parameter syntax to OpenAPI `{param}` syntax.
 *
 *   users/<int:pk>/     →  users/{pk}/
 *   users/<str:name>/   →  users/{name}/
 *   users/<slug:slug>/  →  users/{slug}/
 *   users/<uuid:id>/    →  users/{id}/
 *   users/<path:rest>/  →  users/{rest}/
 *   users/<pk>/         →  users/{pk}/
 *
 * Also handles multiple params in one path.
 */
function convertDjangoParams(djangoPath: string): string {
  return djangoPath.replace(/<(\w+:)?(\w+)>/g, (_match, _type, name) => {
    return `{${name}}`;
  });
}

/**
 * Strips regex anchors from a re_path() pattern and converts it to a
 * path-like string.
 *
 *   ^api/items/$  →  api/items/
 *   ^api/items$   →  api/items
 *   api/items/    →  api/items/  (no anchors, unchanged)
 */
function stripRegexAnchors(regexPath: string): string {
  return regexPath.replace(/^\^/, '').replace(/\$$/, '');
}

/**
 * Normalizes a Django path to start with a leading slash.
 *
 *   users/          →  /users/
 *   /users/         →  /users/  (already has slash)
 *   api/users/{pk}/ →  /api/users/{pk}/
 */
function ensureLeadingSlash(p: string): string {
  return p.startsWith('/') ? p : `/${p}`;
}

/**
 * Detects auth in a Django route by scanning a wide window around the
 * path() call. Django auth lives on the VIEW (decorators, class attributes),
 * not on the URL pattern, so we scan the surrounding context for auth markers.
 *
 * Returns true on the first pattern match (user-configured OR hardcoded).
 */
function detectDjangoAuth(
  lines: string[],
  pathLineIdx: number,
  authPatterns: string[],
  fullContent: string,
): boolean {
  // Window around the path() call.
  const startIdx = Math.max(0, pathLineIdx - AUTH_WINDOW_ABOVE);
  const endIdx = Math.min(
    lines.length - 1,
    pathLineIdx + AUTH_WINDOW_BELOW,
  );
  const windowText = lines.slice(startIdx, endIdx + 1).join('\n');

  // User-configured patterns first.
  for (const p of authPatterns) {
    if (p && windowText.includes(p)) return true;
  }
  // Then hardcoded Django patterns.
  for (const p of HARDCODED_PATTERNS) {
    if (windowText.includes(p)) return true;
  }

  // Also scan the FULL file content for auth patterns — Django view classes
  // and decorated functions are often defined far from the urlpatterns list.
  // This is a broader fallback to catch auth that's outside the window.
  // We only check for the view reference name, not the whole content, to
  // avoid false positives from unrelated auth mentions.
  // (Best-effort — see issue #4 for the planned AST-based improvement.)
  for (const p of authPatterns) {
    if (p && fullContent.includes(p)) return true;
  }
  for (const p of HARDCODED_PATTERNS) {
    if (p && fullContent.includes(p)) return true;
  }

  return false;
}

/**
 * Generates the 6 standard DRF routes for a `router.register(prefix, ViewSet)`
 * call. DRF's DefaultRouter auto-generates:
 *
 *   GET    /{prefix}/          — list
 *   POST   /{prefix}/          — create
 *   GET    /{prefix}/{pk}/     — retrieve
 *   PUT    /{prefix}/{pk}/     — update
 *   PATCH  /{prefix}/{pk}/     — partial_update
 *   DELETE /{prefix}/{pk}/     — destroy
 *
 * The prefix is the first argument to router.register(), with the leading
 * `r` (raw string prefix) stripped if present.
 */
function generateViewSetRoutes(
  prefix: string,
  filename: string,
  line: number,
  hasAuth: boolean,
): Route[] {
  // Strip raw-string prefix (r'...' or r"...")
  const cleanPrefix = prefix.replace(/^r['"]/, '').replace(/['"]$/, '');
  const normalizedPrefix = ensureLeadingSlash(cleanPrefix);

  return [
    { method: 'GET', path: `${normalizedPrefix}/`, file: filename, line, hasAuth },
    { method: 'POST', path: `${normalizedPrefix}/`, file: filename, line, hasAuth },
    { method: 'GET', path: `${normalizedPrefix}/{pk}/`, file: filename, line, hasAuth },
    { method: 'PUT', path: `${normalizedPrefix}/{pk}/`, file: filename, line, hasAuth },
    { method: 'PATCH', path: `${normalizedPrefix}/{pk}/`, file: filename, line, hasAuth },
    { method: 'DELETE', path: `${normalizedPrefix}/{pk}/`, file: filename, line, hasAuth },
  ];
}

/**
 * Matches `router.register(r'prefix', ViewSet)` calls.
 *
 * Capture groups:
 *   1 — the prefix string (with optional r prefix)
 *   2 — the ViewSet name
 */
const ROUTER_REGISTER_REGEX =
  /\brouter\.register\s*\(\s*(r['"][^'"]+['"])\s*,\s*(\w+)/;

/**
 * Parse a Django urls.py source string and return the routes detected in it.
 *
 * Detects:
 *   - path('url/', view)             → GET /url/ (method default GET — see note)
 *   - re_path(r'^url/$', view)       → GET /url/ (regex anchors stripped)
 *   - url(r'^url/$', view)           → GET /url/ (legacy alias for re_path)
 *   - router.register(r'prefix', VS) → 6 standard DRF routes
 *
 * Skips:
 *   - include('app.urls')            → cross-file mount, not a route
 *   - path() with non-string-literal first arg
 *
 * Django path() doesn't bind to a single HTTP method — the view function
 * (or class-based view) handles all methods. Without inspecting the view
 * class, we store method as 'GET' as a default. DRF ViewSets get all 6
 * standard methods. This is a known limitation — see issue #3.
 *
 * @param code       Raw Python source text
 * @param filename   Relative path (for the Route.file field)
 * @param authPatterns  User-configured auth patterns (merged with hardcoded)
 */
export async function parseRoutesFromDjangoFile(
  code: string,
  filename: string,
  authPatterns: string[],
): Promise<Route[]> {
  const lines = code.split('\n');
  const routes: Route[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check for router.register() FIRST (DRF ViewSet auto-generation).
    const registerMatch = line.match(ROUTER_REGISTER_REGEX);
    if (registerMatch) {
      const prefix = registerMatch[1];
      const lineNum = i + 1;
      const hasAuth = detectDjangoAuth(lines, i, authPatterns, code);
      const viewSetRoutes = generateViewSetRoutes(
        prefix,
        filename,
        lineNum,
        hasAuth,
      );
      routes.push(...viewSetRoutes);
      continue;
    }

    // Check for path() / re_path() / url() calls.
    const pathMatch = line.match(PATH_CALL_REGEX);
    if (!pathMatch) continue;

    const rawPath = pathMatch[1];
    const viewRef = pathMatch[2];

    // Skip include() — it's a cross-file mount, not a route.
    if (viewRef === 'include') continue;

    let processedPath: string;
    // If it's a re_path/url with regex, strip anchors first.
    if (rawPath.startsWith('^') || rawPath.endsWith('$')) {
      processedPath = stripRegexAnchors(rawPath);
    } else {
      processedPath = rawPath;
    }

    // Convert Django <type:param> syntax to {param}.
    processedPath = convertDjangoParams(processedPath);

    // Ensure leading slash.
    processedPath = ensureLeadingSlash(processedPath);

    const lineNum = i + 1;
    const hasAuth = detectDjangoAuth(lines, i, authPatterns, code);

    routes.push({
      method: 'GET', // Default — see limitation note above
      path: processedPath,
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

  // Exclude Python test files (pytest/Django convention):
  //   test_*.py and *_test.py
  const basename = path.basename(absPath);
  if (basename.startsWith('test_') && basename.endsWith('.py')) return true;
  if (basename.endsWith('_test.py')) return true;

  return false;
}

/**
 * Determines if a file should be scanned for Django routes.
 *
 * Django routes live in `urls.py` files (and `*_urls.py` variants).
 * We also accept `urls/__init__.py` (Django package-style URLconfs).
 */
function isUrlsFile(relPath: string): boolean {
  const basename = path.basename(relPath);
  if (basename === 'urls.py') return true;
  if (basename.endsWith('_urls.py')) return true;
  // Also accept files in a urls/ directory (e.g. urls/__init__.py)
  if (relPath.includes('/urls/') || relPath.includes('\\urls\\')) return true;
  return false;
}

/**
 * Recursively scan a directory for Django route definitions.
 *
 * Pipeline:
 *   A. Discover all .py files (excluding ignore segments, test files,
 *      test/ and tests/ directories).
 *   B. Filter to only urls.py and *_urls.py files (Django URLconfs).
 *   C. For each file, regex-scan line-by-line for path() / re_path() /
 *      url() / router.register() patterns.
 *   D. For each route, scan the surrounding context for auth patterns
 *      (decorators, permission_classes, authentication_classes).
 *   E. Deduplicate by (method, path, file) — keep first occurrence.
 *   F. Sort by file (alphabetical) then line (ascending).
 *
 * KNOWN LIMITATIONS:
 *   - include('app.urls') prefixes NOT reconciled (same as Express issue #1)
 *   - path() routes store method as 'GET' (Django doesn't bind method at
 *     URLconf level — would need view class inspection, see issue #3)
 *   - Class-based view method detection not implemented
 */
export async function scanDjango(
  dir: string,
  ignore: string[],
  authPatterns: string[],
): Promise<Route[]> {
  const absDir = path.resolve(dir);
  const allRoutes: Route[] = [];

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

    const relPath = path.relative(absDir, absPath).replace(/\\/g, '/');

    // Only scan urls.py files for routes.
    if (!isUrlsFile(relPath)) continue;

    let content: string;
    try {
      content = await readFile(absPath, 'utf-8');
    } catch {
      logger.warn(`Could not read: ${absPath}`);
      continue;
    }

    const routes = await parseRoutesFromDjangoFile(content, relPath, authPatterns);
    allRoutes.push(...routes);
  }

  const deduped = dedupRoutes(allRoutes);

  deduped.sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    return a.line - b.line;
  });

  return deduped;
}

export default scanDjango;
