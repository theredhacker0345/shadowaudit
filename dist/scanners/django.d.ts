import { Route } from '../types';
/**
 * v0.6.0: Extracts class-based view routes from a Django source file.
 *
 * Detects:
 *   - ModelViewSet via router.register() — generates 6 CRUD routes
 *   - APIView subclasses with explicit method definitions
 *   - DRF generic views (ListCreateAPIView, RetrieveUpdateDestroyAPIView, etc.)
 *
 * Limitation: Only single-file detection. Cross-file CBV detection
 * (ViewSet in views.py, registered in urls.py) requires two-pass scanning
 * and is planned for a future release.
 *
 * @param code       Raw Python source text
 * @param filename   Relative path
 * @param authPatterns  User-configured auth patterns
 * @returns Array of Route objects from class-based views
 */
export declare function extractCBVRoutes(code: string, filename: string): Route[];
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
export declare function parseRoutesFromDjangoFile(code: string, filename: string, authPatterns: string[], viewFileContent?: string): Promise<Route[]>;
/**
 * Recursively scan a directory for Django route definitions.
 *
 * Pipeline:
 *   A. Discover all .py files (excluding ignore segments, test files,
 *      test/ and tests/ directories).
 *   B. Cache ALL file contents (needed for cross-file auth detection).
 *   C. Filter to only urls.py and *_urls.py files (Django URLconfs).
 *   D. For each urls.py file, find the corresponding views.py in the same
 *      directory for cross-file auth detection.
 *   E. Detect include() mount points and apply prefixes to included files.
 *   F. For each route, scan the surrounding context + view file for auth.
 *   G. Deduplicate by (method, path, file) — keep first occurrence.
 *   H. Sort by file (alphabetical) then line (ascending).
 *
 * v0.3.1 improvements:
 *   - include('app.urls') prefix reconciliation (Option B)
 *   - Cross-file auth detection via views.py (Option E)
 */
export declare function scanDjango(dir: string, ignore: string[], authPatterns: string[], concurrency?: number): Promise<Route[]>;
export default scanDjango;
//# sourceMappingURL=django.d.ts.map