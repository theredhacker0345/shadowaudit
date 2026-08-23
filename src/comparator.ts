import { URL } from 'url';
import {
  Route,
  DocumentedRoute,
  Finding,
  ComparisonResult,
} from './types';
import { normalizePath } from './parsers/spec';

export interface CompareOptions {
  specBasePath?: string;    // Swagger 2.0 basePath
  specServerPrefix?: string; // OpenAPI 3.x servers[0].url path component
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
export function extractSpecPrefixes(specRaw: unknown): SpecPrefixes {
  if (!specRaw || typeof specRaw !== 'object' || Array.isArray(specRaw)) {
    return {};
  }
  const spec = specRaw as {
    swagger?: unknown;
    openapi?: unknown;
    basePath?: unknown;
    servers?: unknown;
  };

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
      const first = spec.servers[0] as { url?: unknown };
      if (typeof first.url === 'string') {
        try {
          // URL constructor requires an absolute URL. If the server url is
          // relative (rare but legal in OpenAPI 3.1), prepend a dummy origin.
          const urlStr = first.url;
          const absUrl = /^https?:\/\//i.test(urlStr)
            ? urlStr
            : `http://placeholder.local${urlStr.startsWith('/') ? '' : '/'}${urlStr}`;
          const u = new URL(absUrl);
          const pathname = u.pathname || '/';
          // Strip trailing slash (unless it's just '/')
          const cleaned =
            pathname.length > 1 && pathname.endsWith('/')
              ? pathname.slice(0, -1)
              : pathname;
          if (cleaned === '' || cleaned === '/') {
            return {};
          }
          return { serverPrefix: cleaned };
        } catch {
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
function joinPrefix(prefix: string, routePath: string): string {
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
function documentedKey(
  route: DocumentedRoute,
  options: CompareOptions,
): string {
  let p = route.path;
  if (options.specBasePath) {
    p = joinPrefix(options.specBasePath, p);
  } else if (options.specServerPrefix) {
    p = joinPrefix(options.specServerPrefix, p);
  }
  return `${route.method.toUpperCase()}:${normalizePath(p)}`;
}

function scannedKey(route: Route): string {
  return `${route.method.toUpperCase()}:${normalizePath(route.path)}`;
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
 * v0.5.1: Fixed BUG 4 — the safety net that returns 0 findings when
 * documentedRoutes is empty was also firing for legitimate specs with
 * empty paths (paths:{}). Now the caller (index.ts) passes
 * an explicit `hasSpec` flag to distinguish:
 *   - No spec file provided → hasSpec=false → safety net fires (0 findings)
 *   - Spec file with empty paths:{} → hasSpec=true → all routes flagged
 *     as undocumented (correct behavior)
 */
export function compareRoutes(
  scannedRoutes: Route[],
  documentedRoutes: DocumentedRoute[],
  options: CompareOptions = {},
  hasSpec = true,
): ComparisonResult {
  // Safety net — only fires when NO spec was provided (not when spec has
  // empty paths). v0.5.1: Added hasSpec parameter to distinguish.
  if (!hasSpec) {
    const useCount = scannedRoutes.filter(
      (r) => r.method.toUpperCase() === 'USE',
    ).length;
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
  const documentedKeys = new Set<string>();
  for (const dr of documentedRoutes) {
    documentedKeys.add(documentedKey(dr, options));
  }

  // STEP B+C — Find undocumented routes (skip USE-method routes entirely).
  // USE routes are Express middleware mounts (app.use / router.use) — they
  // are not HTTP endpoints and specs never document them. This includes
  // mount-point USE routes — the prefix has already been applied to the
  // actual routes by the scanner, so the USE route itself is excluded.
  const undocumentedRoutes: Route[] = [];
  const findings: Finding[] = [];
  let consideredCount = 0;

  for (const route of scannedRoutes) {
    if (route.method.toUpperCase() === 'USE') continue;
    consideredCount++;

    const key = scannedKey(route);
    if (documentedKeys.has(key)) continue;

    undocumentedRoutes.push(route);

    // STEP D — Generate finding
    // v1.7.0: Routes with envOnly / controllerAuth / upstreamAuth are NOT
    // CRITICAL — they're downgraded to INFO since auth is enforced via a
    // pattern the basic hasAuth check missed.
    //
    // Severity matrix:
    //   hasAuth === true             → HIGH   (undocumented but route-level auth)
    //   upstreamAuth === true        → INFO   (auth applied globally upstream)
    //   controllerAuth === true      → INFO   (auth checked inside handler)
    //   envOnly === true             → INFO   (route only in dev/test env)
    //   none of the above            → CRITICAL (publicly accessible shadow API)
    let severity: Finding['severity'];
    let reason: string;

    if (route.hasAuth === true) {
      severity = 'HIGH';
      reason = 'Undocumented route — missing from OpenAPI spec but authentication middleware is present';
    } else if (route.envOnly === true) {
      severity = 'INFO';
      reason = 'Undocumented route mounted inside an environment check (dev/test only) — not exposed in production';
    } else if (route.controllerAuth === true) {
      severity = 'INFO';
      reason = 'Undocumented route — auth checked inside the controller/handler function body';
    } else if (route.upstreamAuth === true) {
      severity = 'INFO';
      reason = 'Undocumented route — auth middleware applied globally upstream via app.use()';
    } else {
      severity = 'CRITICAL';
      reason = 'Undocumented route with no authentication middleware detected — publicly accessible shadow API';
    }

    findings.push({ route, severity, reason });
  }

  // STEP E — Build stats and return
  let critical = 0;
  let high = 0;
  let info = 0;
  for (const f of findings) {
    if (f.severity === 'CRITICAL') critical++;
    else if (f.severity === 'HIGH') high++;
    else info++;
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

export default compareRoutes;

// ─────────────────────────────────────────────────────────────────────
// v1.0.0: Reverse mode — find spec entries NOT in code (dead spec entries)
// ─────────────────────────────────────────────────────────────────────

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
export function reverseCompareRoutes(
  scannedRoutes: Route[],
  documentedRoutes: DocumentedRoute[],
  options: CompareOptions = {},
): ReverseComparisonResult {
  // Build a set of all scanned route keys
  const scannedKeys = new Set<string>();
  for (const route of scannedRoutes) {
    if (route.method.toUpperCase() === 'USE') continue;
    scannedKeys.add(scannedKey(route));
  }

  // Check each documented route — is it in the scanned set?
  const deadEntries: DeadSpecEntry[] = [];
  for (const dr of documentedRoutes) {
    const key = documentedKey(dr, options);
    if (!scannedKeys.has(key)) {
      deadEntries.push({
        method: dr.method,
        path: dr.path,
        reason: 'Route documented in spec but not found in scanned code — endpoint may have been removed, renamed, or the spec path may have a typo',
      });
    }
  }

  return {
    deadSpecEntries: deadEntries,
    stats: {
      totalSpecRoutes: documentedRoutes.length,
      matchedInCode: documentedRoutes.length - deadEntries.length,
      deadEntries: deadEntries.length,
    },
  };
}

// ─────────────────────────────────────────────────────────────────────
// v1.0.0: Spec coverage scoring — how complete is your OpenAPI spec?
// ─────────────────────────────────────────────────────────────────────

export interface SpecCoverage {
  totalDocumented: number;
  withDescription: number;    // path has 'description' or 'summary'
  withParameters: number;     // has 'parameters' array
  withResponses: number;      // has 'responses' with at least one schema
  withSecurity: number;       // has 'security' or auth scheme defined
  score: number;              // overall completeness percentage (0-100)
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
export function scoreSpecCoverage(specRaw: unknown): SpecCoverage {
  const empty: SpecCoverage = {
    totalDocumented: 0,
    withDescription: 0,
    withParameters: 0,
    withResponses: 0,
    withSecurity: 0,
    score: 0,
  };

  if (!specRaw || typeof specRaw !== 'object' || Array.isArray(specRaw)) {
    return empty;
  }

  const spec = specRaw as {
    paths?: Record<string, Record<string, unknown>>;
    security?: unknown;
    securitySchemes?: unknown;
    components?: { securitySchemes?: unknown };
    basePath?: string;
    servers?: unknown[];
  };

  if (!spec.paths || typeof spec.paths !== 'object') {
    return empty;
  }

  const HTTP_METHODS = ['get', 'post', 'put', 'delete', 'patch', 'head', 'options'];
  let total = 0;
  let hasDesc = 0;
  let hasParams = 0;
  let hasResponses = 0;
  let hasSecurity = 0;

  // Check if spec has global security defined
  const hasGlobalSecurity = !!spec.security || !!spec.securitySchemes || !!spec.components?.securitySchemes;

  for (const [pathStr, pathItem] of Object.entries(spec.paths)) {
    if (!pathItem || typeof pathItem !== 'object') continue;

    for (const method of HTTP_METHODS) {
      const operation = (pathItem as Record<string, unknown>)[method];
      if (!operation || typeof operation !== 'object') continue;

      total++;

      const op = operation as {
        description?: unknown;
        summary?: unknown;
        parameters?: unknown;
        responses?: unknown;
        security?: unknown;
      };

      // Description or summary
      if (typeof op.description === 'string' && op.description.length > 0) {
        hasDesc++;
      } else if (typeof op.summary === 'string' && op.summary.length > 0) {
        hasDesc++;
      } else if (typeof (pathItem as Record<string, unknown>).description === 'string') {
        // Fall back to path-level description
        hasDesc++;
      }

      // Parameters
      if (Array.isArray(op.parameters) && op.parameters.length > 0) {
        hasParams++;
      }

      // Responses with at least one schema
      if (op.responses && typeof op.responses === 'object') {
        const responses = op.responses as Record<string, unknown>;
        const hasSchema = Object.values(responses).some(
          (r) => r && typeof r === 'object' && (
            'schema' in (r as object) ||
            'content' in (r as object)
          ),
        );
        if (hasSchema || Object.keys(responses).length > 0) {
          hasResponses++;
        }
      }

      // Security (operation-level or global)
      if (Array.isArray(op.security) || hasGlobalSecurity) {
        hasSecurity++;
      }
    }
  }

  if (total === 0) return empty;

  const descScore = (hasDesc / total) * 25;
  const paramScore = (hasParams / total) * 25;
  const respScore = (hasResponses / total) * 25;
  const secScore = (hasSecurity / total) * 25;
  const score = Math.round(descScore + paramScore + respScore + secScore);

  return {
    totalDocumented: total,
    withDescription: hasDesc,
    withParameters: hasParams,
    withResponses: hasResponses,
    withSecurity: hasSecurity,
    score,
  };
}
