import { Route, DocumentedRoute, ComparisonResult } from './types';
export interface CompareOptions {
    specBasePath?: string;
    specServerPrefix?: string;
}
export interface SpecPrefixes {
    basePath?: string;
    serverPrefix?: string;
}
/**
 * Extracts the route prefix from a parsed OpenAPI/Swagger spec object.
 *
 *   - Swagger 2.0: returns `{ basePath }` if `specRaw.swagger === '2.0'` and
 *     `basePath` is set.
 *   - OpenAPI 3.x: returns `{ serverPrefix }` where `serverPrefix` is the
 *     pathname of `specRaw.servers[0].url`. If the pathname is just '/',
 *     returns `{}` (no prefix to apply).
 *   - Otherwise returns `{}`.
 *
 * Never throws on malformed input — falls through to `{}`.
 */
export declare function extractSpecPrefixes(specRaw: unknown): SpecPrefixes;
/**
 * The HEART of shadowaudit. Cross-references routes found in the codebase
 * against routes documented in an OpenAPI/Swagger spec and produces a list
 * of undocumented shadow routes with severity-scored findings.
 *
 * Pipeline:
 *   A. Normalize every documented route into 'METHOD:normalizedPath' keys.
 *      Apply basePath / serverPrefix BEFORE normalization so the two sides
 *      speak the same path dialect.
 *   B. Normalize every scanned route the same way (no prefix needed —
 *      Express paths are already fully-qualified after mount prefix
 *      reconciliation in the scanner).
 *   C. A scanned route is UNDOCUMENTED if its key is not in the documented
 *      set. `USE`-method routes (Express middleware mounts) are skipped
 *      entirely — they are not HTTP endpoints. This includes mount-point
 *      USE routes like `app.use('/api/v1', router)` — the prefix has
 *      already been applied to the actual routes by the scanner, so the
 *      USE route itself should not generate a finding.
 *   D. Each undocumented route becomes a Finding:
 *        - CRITICAL if hasAuth === false (publicly accessible shadow API)
 *        - HIGH     if hasAuth === true  (undocumented but at least gated)
 *   E. Build ComparisonResult with stats and return.
 *
 * BUG 5 FIX: When no spec is provided (documentedRoutes is empty), the
 * comparator returns an empty findings array rather than flagging every
 * route as undocumented. The "no spec" state is handled by the caller
 * (index.ts / action.ts) which skips the comparison entirely. But as a
 * safety net, if documentedRoutes IS empty, we return 0 findings —
 * treating "no spec" as "everything is documented" is safer than treating
 * it as "everything is undocumented" for the CI exit-code logic.
 */
export declare function compareRoutes(scannedRoutes: Route[], documentedRoutes: DocumentedRoute[], options?: CompareOptions): ComparisonResult;
export default compareRoutes;
//# sourceMappingURL=comparator.d.ts.map