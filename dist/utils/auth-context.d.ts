/**
 * v1.7.0: Advanced auth context detection.
 *
 * Reduces false positives by detecting 3 auth patterns the basic hasAuth
 * check misses:
 *
 *   1. ENV-ONLY: route is mounted inside an `if (NODE_ENV === 'test')` block
 *      → route only exists in dev/test, not production. Not a real finding.
 *
 *   2. CONTROLLER-AUTH: auth is checked INSIDE the handler function body
 *      (e.g. `if (!req.user) return res.status(401)`) rather than via
 *      middleware on the router.
 *
 *   3. UPSTREAM-AUTH: auth middleware is applied globally via `app.use(auth)`
 *      BEFORE the router is mounted in the same file.
 *
 * All three are best-effort. If detection fails, the route keeps its
 * existing hasAuth value (no false negatives).
 *
 * Framework support:
 *   - Express/NestJS: full AST-based detection (Babel parser)
 *   - FastAPI/Flask/Django: string-based detection (Python AST not bundled)
 *   - Rails/Grape/Spring Boot: string-based detection
 */
/**
 * Check whether a route's enclosing `if` block condition references an
 * environment variable. This is the string-based fallback used when we
 * don't have AST context (e.g., for Python/Ruby scanners).
 *
 * Handles BOTH brace-delimited languages (JS/TS/Java) AND indentation-
 * based languages (Python) by checking for both `{` and `:` block openers.
 *
 * @param fileContent  The full file content where the route is defined.
 * @param routeLine    1-indexed line number of the route declaration.
 * @returns true if the route appears to be inside an env-check if-block.
 */
export declare function isEnvOnlyRoute(fileContent: string, routeLine: number): boolean;
/**
 * AST-based env-only detection for JavaScript/TypeScript files.
 *
 * Walks up the AST parent chain from a route's CallExpression node. If any
 * ancestor is an IfStatement whose test expression references an env var,
 * returns true.
 *
 * @param path The Babel NodePath of the route declaration.
 * @returns true if the route is inside an env-check if-block.
 */
export declare function isEnvOnlyRouteAST(path: {
    parentPath: any;
} | null): boolean;
/**
 * Check whether a route handler function body contains auth checks.
 *
 * This is a string-based scan (works across all frameworks). It looks at the
 * lines AFTER the route declaration (up to 30 lines deep) for auth patterns.
 *
 * For Express/Node, this is a fallback — the AST-based version below is
 * preferred since it can resolve the handler function reference exactly.
 *
 * @param fileContent  The full file content.
 * @param routeLine    1-indexed line number of the route declaration.
 * @returns true if auth patterns found in the handler body.
 */
export declare function hasControllerAuth(fileContent: string, routeLine: number): boolean;
/**
 * Check whether a router mount point is preceded by a global auth middleware
 * in the same file.
 *
 * Logic:
 *   1. Find all `app.use(...)` / `server.use(...)` calls in the file.
 *   2. Find the mount line (where the router is mounted).
 *   3. If any `app.use(authMiddleware)` appears BEFORE the mount line AND
 *      the middleware name matches a known auth pattern, return true.
 *
 * This is the string-based version. Works for all frameworks.
 *
 * @param fileContent  The full file content where the router is mounted.
 * @param mountLine    1-indexed line number of the router mount call.
 * @returns true if an auth middleware is registered before the mount.
 */
export declare function hasUpstreamAuth(fileContent: string, mountLine: number): boolean;
/**
 * Combined helper: returns the auth context for a route.
 *
 * Used by the formatter to decide which auth label to display:
 *   - hasAuth (route-level) → '[auth]'
 *   - upstreamAuth → '[upstream-auth]'
 *   - controllerAuth → '[controller-auth]'
 *   - envOnly → '[env-only]'
 *   - none of the above → '[no auth]'
 */
export declare function getAuthLabel(route: {
    hasAuth: boolean;
    envOnly?: boolean;
    controllerAuth?: boolean;
    upstreamAuth?: boolean;
}): string;
/**
 * Returns true if a route has ANY form of auth protection.
 * Used by the risk score calculator to exclude protected routes from
 * CRITICAL/HIGH findings.
 */
export declare function isRouteProtected(route: {
    hasAuth: boolean;
    envOnly?: boolean;
    controllerAuth?: boolean;
    upstreamAuth?: boolean;
}): boolean;
//# sourceMappingURL=auth-context.d.ts.map