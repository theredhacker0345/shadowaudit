"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractSpecPrefixes = extractSpecPrefixes;
exports.compareRoutes = compareRoutes;
const url_1 = require("url");
const spec_1 = require("./parsers/spec");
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
function extractSpecPrefixes(specRaw) {
    if (!specRaw || typeof specRaw !== 'object' || Array.isArray(specRaw)) {
        return {};
    }
    const spec = specRaw;
    // Swagger 2.0 — basePath
    if (spec.swagger === '2.0' && typeof spec.basePath === 'string') {
        const bp = spec.basePath.trim();
        if (bp.length > 0) {
            return { basePath: bp };
        }
        return {};
    }
    // OpenAPI 3.x — servers[0].url
    if (typeof spec.openapi === 'string' && spec.openapi.startsWith('3.')) {
        if (Array.isArray(spec.servers) && spec.servers.length > 0) {
            const first = spec.servers[0];
            if (typeof first.url === 'string') {
                try {
                    // URL constructor requires an absolute URL. If the server url is
                    // relative (rare but legal in OpenAPI 3.1), prepend a dummy origin.
                    const urlStr = first.url;
                    const absUrl = /^https?:\/\//i.test(urlStr)
                        ? urlStr
                        : `http://placeholder.local${urlStr.startsWith('/') ? '' : '/'}${urlStr}`;
                    const u = new url_1.URL(absUrl);
                    const pathname = u.pathname || '/';
                    // Strip trailing slash (unless it's just '/')
                    const cleaned = pathname.length > 1 && pathname.endsWith('/')
                        ? pathname.slice(0, -1)
                        : pathname;
                    if (cleaned === '' || cleaned === '/') {
                        return {};
                    }
                    return { serverPrefix: cleaned };
                }
                catch {
                    return {};
                }
            }
        }
        return {};
    }
    return {};
}
/**
 * Prepends a prefix to a path BEFORE normalization. Handles the case where
 * prefix and path both start/end with `/` so we don't end up with `//`.
 *
 *   joinPrefix('/api', '/users')   → '/api/users'
 *   joinPrefix('/api', '/')        → '/api'
 *   joinPrefix('/v1', '/orders')   → '/v1/orders'
 */
function joinPrefix(prefix, routePath) {
    const p = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    const r = routePath.startsWith('/') ? routePath : `/${routePath}`;
    return `${p}${r}`;
}
/**
 * Builds the canonical lookup key for a route: 'METHOD:normalizedPath'.
 *
 * For documented routes (which may have a Swagger `basePath` or OpenAPI 3.x
 * `servers` prefix to apply), the prefix is joined BEFORE normalization so
 * that `normalizePath` can then handle `{param}` → `:param`, lowercase, and
 * trailing-slash strip uniformly across both sides.
 */
function documentedKey(route, options) {
    let p = route.path;
    if (options.specBasePath) {
        p = joinPrefix(options.specBasePath, p);
    }
    else if (options.specServerPrefix) {
        p = joinPrefix(options.specServerPrefix, p);
    }
    return `${route.method.toUpperCase()}:${(0, spec_1.normalizePath)(p)}`;
}
function scannedKey(route) {
    return `${route.method.toUpperCase()}:${(0, spec_1.normalizePath)(route.path)}`;
}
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
function compareRoutes(scannedRoutes, documentedRoutes, options = {}) {
    // BUG 5 FIX — No spec provided → no findings.
    // When documentedRoutes is empty, we can't determine what's undocumented.
    // Return 0 findings so the CI pipeline doesn't fail on every route.
    // The caller should skip comparison entirely when no spec is provided,
    // but this is the safety net.
    if (documentedRoutes.length === 0) {
        const useCount = scannedRoutes.filter((r) => r.method.toUpperCase() === 'USE').length;
        const consideredCount = scannedRoutes.length - useCount;
        return {
            scannedRoutes,
            documentedRoutes,
            undocumentedRoutes: [],
            findings: [],
            stats: {
                total: consideredCount,
                documented: consideredCount,
                undocumented: 0,
                critical: 0,
                high: 0,
                info: 0,
            },
        };
    }
    // STEP A — Build documented lookup set
    const documentedKeys = new Set();
    for (const dr of documentedRoutes) {
        documentedKeys.add(documentedKey(dr, options));
    }
    // STEP B+C — Find undocumented routes (skip USE-method routes entirely).
    // USE routes are Express middleware mounts (app.use / router.use) — they
    // are not HTTP endpoints and specs never document them. This includes
    // mount-point USE routes — the prefix has already been applied to the
    // actual routes by the scanner, so the USE route itself is excluded.
    const undocumentedRoutes = [];
    const findings = [];
    let consideredCount = 0;
    for (const route of scannedRoutes) {
        if (route.method.toUpperCase() === 'USE')
            continue;
        consideredCount++;
        const key = scannedKey(route);
        if (documentedKeys.has(key))
            continue;
        undocumentedRoutes.push(route);
        // STEP D — Generate finding
        const severity = route.hasAuth === true ? 'HIGH' : 'CRITICAL';
        const reason = severity === 'CRITICAL'
            ? 'Undocumented route with no authentication middleware detected — publicly accessible shadow API'
            : 'Undocumented route — missing from OpenAPI spec but authentication middleware is present';
        findings.push({ route, severity, reason });
    }
    // STEP E — Build stats and return
    let critical = 0;
    let high = 0;
    let info = 0;
    for (const f of findings) {
        if (f.severity === 'CRITICAL')
            critical++;
        else if (f.severity === 'HIGH')
            high++;
        else
            info++;
    }
    const documentedCount = consideredCount - undocumentedRoutes.length;
    return {
        scannedRoutes,
        documentedRoutes,
        undocumentedRoutes,
        findings,
        stats: {
            total: consideredCount,
            documented: documentedCount,
            undocumented: undocumentedRoutes.length,
            critical,
            high,
            info,
        },
    };
}
exports.default = compareRoutes;
//# sourceMappingURL=comparator.js.map