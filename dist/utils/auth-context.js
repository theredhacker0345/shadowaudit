"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.isEnvOnlyRoute = isEnvOnlyRoute;
exports.isEnvOnlyRouteAST = isEnvOnlyRouteAST;
exports.hasControllerAuth = hasControllerAuth;
exports.hasUpstreamAuth = hasUpstreamAuth;
exports.getAuthLabel = getAuthLabel;
exports.isRouteProtected = isRouteProtected;
// ─────────────────────────────────────────────────────────────────────────────
// ENV-ONLY detection
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Substrings that indicate an environment check in an `if` condition.
 * Match is case-insensitive on the if-condition text.
 *
 * Examples caught:
 *   process.env.NODE_ENV === 'test'
 *   env === 'development'
 *   settings.ENVIRONMENT === 'test'
 *   settings.FASTAPI_ENV == 'development'
 *   Rails.env.development?
 *   app.settings.env === 'test'
 */
const ENV_CHECK_SUBSTRINGS = [
    'node_env',
    'environment',
    'fastapi_env',
    'rails.env',
    'app.settings.env',
    'process.env.env',
    '__env__',
    'is_production', // common: if (!isProduction) { mount debug router }
    'isproduction',
    // v1.7.0 QA fixes: catch more env-var naming conventions
    'settings.env',
    'config.env',
    'app.env',
    'config.app.env',
    'settings.environment', // full path variant
    'app.environment',
];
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
function isEnvOnlyRoute(fileContent, routeLine) {
    const lines = fileContent.split('\n');
    // Walk backwards up to 20 lines looking for an `if` block that opens
    // and contains an env-check substring, AND that hasn't closed before
    // our route line.
    const start = Math.max(0, routeLine - 21);
    // Start from routeLine - 1 (the line immediately above) and walk up.
    for (let i = routeLine - 2; i >= start; i--) {
        const line = (lines[i] || '').toLowerCase();
        if (!line.match(/\bif\s*[\(\{]/) && !line.match(/\bif\s+.+:$/))
            continue;
        if (!ENV_CHECK_SUBSTRINGS.some(s => line.includes(s)))
            continue;
        // Found an env-check if-line. Now verify it hasn't closed before our route.
        // Brace-style: count { and } from the if-line to routeLine-1.
        // Python-style: count indentation — if the if-line is indented less than
        // the route line, the route is inside the if-block (Python indentation).
        let braceDepth = 0;
        let foundOpen = false;
        let pythonClosed = false;
        for (let j = i; j < routeLine; j++) {
            const l = lines[j] || '';
            // Brace counting for { } languages.
            for (const ch of l) {
                if (ch === '{') {
                    braceDepth++;
                    foundOpen = true;
                }
                else if (ch === '}')
                    braceDepth--;
            }
            // Python: if a line at the SAME or LESS indentation than the if-line
            // appears between if and route, the block has closed.
            if (line.match(/:$/)) {
                const ifIndent = (lines[i] || '').match(/^(\s*)/)?.[1].length || 0;
                const thisIndent = (l.match(/^(\s*)/)?.[1].length || 0);
                // Skip empty lines.
                if (l.trim() === '')
                    continue;
                // If we find a non-empty line at indent <= ifIndent AFTER the if-line,
                // the block has closed.
                if (j > i && thisIndent <= ifIndent && l.trim() !== '') {
                    pythonClosed = true;
                    break;
                }
            }
        }
        if (pythonClosed)
            continue;
        // For brace-style: if we found an open brace AND depth is still > 0
        // at the route line, we're inside the block.
        // For Python-style (no braces): if not closed, we're inside.
        if (line.match(/:$/)) {
            // Python-style — if not closed, route is inside.
            return true;
        }
        if (foundOpen && braceDepth > 0) {
            return true;
        }
    }
    return false;
}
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
function isEnvOnlyRouteAST(path) {
    let current = path?.parentPath;
    while (current) {
        const nodeType = current.node?.type;
        // v1.7.0 QA: handle ternary (ConditionalExpression) + short-circuit &&
        // (LogicalExpression) in addition to plain IfStatement.
        if (nodeType === 'IfStatement') {
            if (testReferencesEnv(current.node.test)) {
                return true;
            }
        }
        else if (nodeType === 'ConditionalExpression') {
            // `NODE_ENV === 'test' ? app.use(router) : null`
            if (testReferencesEnv(current.node.test)) {
                return true;
            }
        }
        else if (nodeType === 'LogicalExpression') {
            // `NODE_ENV === 'test' && app.use(router)` — the test is on the left
            if (testReferencesEnv(current.node.left)) {
                return true;
            }
        }
        current = current.parentPath;
    }
    return false;
}
/**
 * Check whether an IfStatement's test expression references env vars.
 * Handles: BinaryExpression (===), LogicalExpression (&&, ||), CallExpression
 * (Rails.env.development?()), and MemberExpression (process.env.NODE_ENV).
 */
function testReferencesEnv(test) {
    if (!test || typeof test !== 'object')
        return false;
    switch (test.type) {
        case 'BinaryExpression':
            return testReferencesEnv(test.left) || testReferencesEnv(test.right);
        case 'LogicalExpression':
            return testReferencesEnv(test.left) || testReferencesEnv(test.right);
        case 'UnaryExpression':
            return testReferencesEnv(test.argument);
        case 'MemberExpression': {
            // Build the full dotted name: process.env.NODE_ENV
            const fullName = flattenMemberExpression(test);
            return ENV_CHECK_SUBSTRINGS.some(s => fullName.includes(s));
        }
        case 'CallExpression':
            // e.g. Rails.env.development?() — check the callee
            return testReferencesEnv(test.callee);
        case 'Identifier':
            // e.g. isProduction (a boolean variable)
            return ENV_CHECK_SUBSTRINGS.some(s => (test.name || '').toLowerCase().includes(s));
        default:
            return false;
    }
}
/**
 * Flatten a nested MemberExpression into a dotted string.
 *   process.env.NODE_ENV → 'process.env.node_env'
 *   settings.ENVIRONMENT → 'settings.environment'
 */
function flattenMemberExpression(node) {
    if (!node)
        return '';
    if (node.type === 'Identifier')
        return (node.name || '').toLowerCase();
    if (node.type === 'MemberExpression') {
        return flattenMemberExpression(node.object) + '.' +
            flattenMemberExpression(node.property);
    }
    return '';
}
// ─────────────────────────────────────────────────────────────────────────────
// CONTROLLER-AUTH detection
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Substrings that indicate an auth check inside a controller/handler body.
 * Match is case-insensitive.
 *
 * Covers the most common patterns across Express, FastAPI, NestJS, Django:
 *   if (!req.user) return res.status(401)
 *   if (!req.accountability) throw new ForbiddenError()
 *   const user = await getCurrentUser(req)
 *   requireAuth(req, res, next)
 *   authenticate(req, res, next)
 *   request.user.is_authenticated
 *   @login_required
 *   user: User = Depends(get_current_user)
 */
const CONTROLLER_AUTH_SUBSTRINGS = [
    // Express/Node patterns
    'req.user',
    'req.accountability',
    'req.auth',
    'req.session',
    'req.jwt',
    'getcurrentuser',
    'requireauth(',
    'requireauth ',
    'authenticate(req',
    'authenticate(req,',
    'isauthenticated',
    'is_authenticated',
    // Python patterns
    'depends(get_current_user)',
    'currentuser',
    'current_user',
    // NestJS / decorators
    '@useguards(authguard',
    '@roles(',
    '@login_required',
    '@permission_required',
    // Django
    'request.user.is_authenticated',
    // Generic
    'throw new forbiddenerror',
    'throw new unauthorizederror',
    'return res.status(401)',
    'return res.status(403)',
    'status(401)',
    'status(403)',
    'unauthorized(',
    'forbidden(',
];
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
function hasControllerAuth(fileContent, routeLine) {
    const lines = fileContent.split('\n');
    // v1.7.0 QA fix: increased from 30 to 200 lines to catch auth checks deep
    // in long handler bodies (QA found handlers with auth on line 76).
    const start = routeLine - 1;
    const end = Math.min(lines.length - 1, start + 200);
    let depth = 0;
    let started = false;
    for (let i = start; i <= end; i++) {
        const line = lines[i] || '';
        // Count braces to know when we exit the handler function body.
        for (const ch of line) {
            if (ch === '{') {
                depth++;
                started = true;
            }
            else if (ch === '}')
                depth--;
        }
        // If we've started the handler body AND depth has returned to 0,
        // we've exited the function — stop scanning.
        if (started && depth <= 0)
            break;
        // v1.7.0 QA fix: strip string literals + block comments before checking.
        // Without this, auth patterns in strings (e.g. error messages like
        // "if (!req.user) return 401") produce false positives.
        let code = line;
        // Strip /* ... */ block comments (single-line fragments)
        code = code.replace(/\/\*.*?\*\//g, '');
        // Strip // line comments
        const commentIdx = code.indexOf('//');
        if (commentIdx >= 0)
            code = code.slice(0, commentIdx);
        // Strip double-quoted string literals
        code = code.replace(/"[^"]*"/g, '""');
        // Strip single-quoted string literals
        code = code.replace(/'[^']*'/g, "''");
        // Strip backtick template literals (single-line fragments)
        code = code.replace(/`[^`]*`/g, '``');
        const lower = code.toLowerCase();
        if (CONTROLLER_AUTH_SUBSTRINGS.some(s => lower.includes(s))) {
            return true;
        }
    }
    return false;
}
// ─────────────────────────────────────────────────────────────────────────────
// UPSTREAM-AUTH detection
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Known auth middleware names. When `app.use(name)` or `app.use(path, name)`
 * appears in a file BEFORE a router mount, all routes in that router are
 * considered upstream-auth-protected.
 *
 * Match is case-insensitive substring against the identifier name.
 */
const UPSTREAM_AUTH_NAMES = [
    'authenticate',
    'isauthenticated',
    'requireauth',
    'verifytoken',
    'jwtmiddleware',
    'passport.authenticate',
    'authmiddleware',
    'checkauth',
    'ensuredloggedin',
    'tokenauth',
    'bearerauth',
    'authguard',
    'verifyjwt',
    'authcheck',
    'isloggedin',
];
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
function hasUpstreamAuth(fileContent, mountLine) {
    const lines = fileContent.split('\n');
    // mountLine is 1-indexed; lines[] is 0-indexed. Scan lines 0..mountLine-2
    // (everything before the mount line) for app.use(authMiddleware) patterns.
    for (let i = 0; i < mountLine - 1 && i < lines.length; i++) {
        const line = lines[i] || '';
        const lower = line.toLowerCase();
        // Must be a `app.use(...)` / `server.use(...)` call.
        // v1.9.0: also accept `router.use(...)` / `api.use(...)` —
        // `router.use(requireAuth)` before route definitions is a very common
        // Express idiom that was previously invisible to this check.
        // (Brutal-test agent 6-b FN-1.)
        if (!lower.match(/\b(?:app|server|express|koa|router|api)\s*\.\s*use\s*\(/))
            continue;
        // Check if any known auth middleware name appears in the line.
        if (UPSTREAM_AUTH_NAMES.some(name => lower.includes(name))) {
            return true;
        }
    }
    return false;
}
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
function getAuthLabel(route) {
    if (route.hasAuth)
        return '[auth]';
    if (route.upstreamAuth)
        return '[upstream-auth]';
    if (route.controllerAuth)
        return '[controller-auth]';
    if (route.envOnly)
        return '[env-only]';
    return '[no auth]';
}
/**
 * Returns true if a route has ANY form of auth protection.
 * Used by the risk score calculator to exclude protected routes from
 * CRITICAL/HIGH findings.
 */
function isRouteProtected(route) {
    return route.hasAuth || route.envOnly === true ||
        route.controllerAuth === true || route.upstreamAuth === true;
}
//# sourceMappingURL=auth-context.js.map