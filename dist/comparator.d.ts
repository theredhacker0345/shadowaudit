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
 * v0.5.1: Fixed BUG 4 — the safety net that returns 0 findings when
 * documentedRoutes is empty was also firing for legitimate specs with
 * empty paths (paths:{}). Now the caller (index.ts/action.ts) passes
 * an explicit `hasSpec` flag to distinguish:
 *   - No spec file provided → hasSpec=false → safety net fires (0 findings)
 *   - Spec file with empty paths:{} → hasSpec=true → all routes flagged
 *     as undocumented (correct behavior)
 */
export declare function compareRoutes(scannedRoutes: Route[], documentedRoutes: DocumentedRoute[], options?: CompareOptions, hasSpec?: boolean): ComparisonResult;
export default compareRoutes;
/**
 * A dead spec entry — a route documented in the OpenAPI spec but NOT found
 * in the scanned code. These indicate:
 *   - Removed endpoints still in docs (confusing API consumers)
 *   - Renamed endpoints with stale docs
 *   - Typos in spec paths
 */
export interface DeadSpecEntry {
    method: string;
    path: string;
    reason: string;
}
export interface ReverseComparisonResult {
    deadSpecEntries: DeadSpecEntry[];
    stats: {
        totalSpecRoutes: number;
        matchedInCode: number;
        deadEntries: number;
    };
}
/**
 * v1.0.0: Reverse comparison — finds routes in the OpenAPI spec that DON'T
 * exist in the scanned code.
 *
 * This is the opposite of compareRoutes(). Instead of finding code routes
 * not in the spec, it finds spec routes not in the code.
 *
 * Use cases:
 *   - Detect removed endpoints still documented (confusing API consumers)
 *   - Detect renamed endpoints with stale spec paths
 *   - Detect typos in spec paths
 *   - Detect copy-paste errors in spec generation
 *
 * @param scannedRoutes     Routes found in code
 * @param documentedRoutes  Routes from OpenAPI spec
 * @param options           Prefix options (same as compareRoutes)
 */
export declare function reverseCompareRoutes(scannedRoutes: Route[], documentedRoutes: DocumentedRoute[], options?: CompareOptions): ReverseComparisonResult;
export interface SpecCoverage {
    totalDocumented: number;
    withDescription: number;
    withParameters: number;
    withResponses: number;
    withSecurity: number;
    score: number;
}
/**
 * v1.0.0: Analyzes a raw OpenAPI/Swagger spec object and scores its
 * documentation completeness.
 *
 * For each documented path+method, checks:
 *   - Has a description or summary?
 *   - Has parameters documented?
 *   - Has response schemas?
 *   - Has a security scheme?
 *
 * Returns a score (0-100) representing the average completeness across
 * all documented endpoints.
 *
 * @param specRaw  The raw parsed OpenAPI/Swagger spec object
 */
export declare function scoreSpecCoverage(specRaw: unknown): SpecCoverage;
//# sourceMappingURL=comparator.d.ts.map