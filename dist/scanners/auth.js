"use strict";
/**
 * Auth middleware detector.
 *
 * The Express scanner (prompt 3) records each route's `hasAuth` as `false`
 * because detecting auth at AST time would have coupled the scanner to the
 * config-provided `authPatterns` list. This module is invoked AFTER route
 * extraction, with both the file content and the user's configured auth
 * patterns in scope, to flip `hasAuth` to `true` when middleware is found.
 *
 * v0.3.0: Added AST-based auth detection (`detectAuthFromCallExpression`)
 * which walks the route's CallExpression arguments directly. This catches
 * ANY auth-named middleware (including custom names like `authAdminApi`)
 * without needing a pattern list, and eliminates false positives from
 * comments and surrounding scope.
 *
 * The string-based window scan (`detectAuth` / `detectAuthInRoute`) is kept
 * as a fallback for auth declared in surrounding scope (imports, helper
 * functions) that isn't passed directly as a route argument.
 *
 * Two windows are scanned per route:
 *   - INLINE (route line + up to 5 continuation lines) — catches auth
 *     passed directly as middleware to THIS route:
 *       router.get('/admin', authMiddleware, handler)
 *       router.get('/profile',
 *         passport.authenticate('jwt', { session: false }),
 *         getProfile)
 *   - SURROUNDING SCOPE (15 lines above, 5 below) — catches auth declared
 *     in the file's surrounding scope: imports (`const authenticate =
 *     require('./auth')`), helper functions (`function verifyRequest(req) {
 *     jwt.verify(...) }`), or top-level middleware mounts
 *     (`app.use(authenticate)`).
 *
 *     IMPORTANT: lines that are themselves route declarations
 *     (`router.X('/...')` / `app.X('/...')`) are STRIPPED from the
 *     surrounding-scope window before pattern matching. Otherwise auth
 *     middleware used by sibling routes would leak into this route's
 *     window and produce false positives — e.g. a public `/health`
 *     route declared 5 lines below `/api/users` (which has `authenticate`)
 *     would wrongly report `hasAuth: true`.
 *
 *     Local middleware DECLARATIONS are stripped too: `const
 *     authMiddleware = (req, res, next) => next();` merely defines the
 *     middleware — declaration ≠ application — so its bare name must not
 *     mark a route below it as authed. Imports (`const authenticate =
 *     require('./auth')`) and application lines (`app.use(authenticate)`)
 *     still count.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveSpreadAuth = resolveSpreadAuth;
exports.detectAuthFromCallArgs = detectAuthFromCallArgs;
exports.detectAuth = detectAuth;
exports.detectAuthInRoute = detectAuthInRoute;
const SCAN_WINDOW_ABOVE = 15;
const SCAN_WINDOW_BELOW = 5;
// ─────────────────────────────────────────────────────────────────────────────
// v0.3.0: AST-based auth detection
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Identifier names that indicate auth middleware when found in a route's
 * CallExpression arguments. The check is case-insensitive and matches any
 * identifier CONTAINING one of these substrings.
 *
 * This catches custom middleware names like `authAdminApi`, `authenticatePublic`,
 * `requireRole`, `checkPermissions`, etc. without needing a config pattern list.
 */
const AUTH_NAME_SUBSTRINGS = [
    'auth',
    'login',
    'session',
    'token',
    'jwt',
    'bearer', // v1.9.0: validateBearer / bearerGuard etc. (brutal-test agent 6-b FN-2)
    'passport',
    'permission',
    'isadmin',
    'isauthenticated',
    'require',
    'protect',
    'secure',
    'verify',
];
/**
 * v1.x deny-list: identifier substrings that mark a middleware as OPTIONAL
 * auth — the route can be accessed WITHOUT auth.
 *
 * The Express ecosystem has a convention where `auth.optional` (or its
 * camelCase / snake_case variants `authOptional`, `optionalAuth`) signals
 * that authentication is OPTIONAL. Without this deny-list, the auth
 * detector would flag any route using these middleware as auth-required
 * (because the substring "auth" matches `AUTH_NAME_SUBSTRINGS`), producing
 * false negatives on shadow-route detection.
 *
 * Real-world examples caught by this deny-list:
 *
 *   router.get('/profile', auth.optional, getProfile)   ← public fallback
 *   router.get('/feed', authOptional, getFeed)          ← auth if present
 *   router.get('/search', optionalAuth, search)         ← auth if present
 *
 * All three should report `hasAuth: false` because the route can be
 * reached without authentication.
 */
const AUTH_OPTIONAL_DENYLIST = [
    'auth.optional',
    'authoptional',
    'optionalauth',
    // v1.9.0 additions (brutal-test agent 6-b FP-1) — the optional-auth
    // convention extends beyond the exact "optionalAuth" forms:
    'maybeauth', // maybeAuth / maybe_auth — auth attempted, never enforced
    'maybeauthenticate',
    'ifauth', // ifAuthenticated / if_auth — conditional attach-user
    'optionalsession', // optionalSession — session middleware in optional mode
    'optionaltoken',
    'optionaljwt',
    'optionallogin',
    'optionalsignin',
];
/**
 * Checks whether a (lower-cased) identifier/name is on the optional-auth
 * deny-list. Used by BOTH the AST path (`isAuthIdentifierName`,
 * `checkNodeForAuth`) and the string-based path (`matchesAnyPattern`).
 *
 * The check is a substring match so we catch variants like
 * `myAuthOptionalMiddleware`, `optionalAuthWrapper`, etc.
 */
function isOptionalAuthName(lower) {
    return AUTH_OPTIONAL_DENYLIST.some((d) => lower.includes(d));
}
/**
 * Checks if an identifier name suggests auth middleware.
 * Case-insensitive substring match against AUTH_NAME_SUBSTRINGS.
 *
 *   authAdminApi     → true (contains 'auth')
 *   authenticatePublic → true (contains 'auth')
 *   requireAuth      → true (contains 'auth' and 'require')
 *   logRequest       → false
 *   corsHandler      → false
 *   rateLimit        → false
 *   authOptional     → false (deny-listed: optional auth ≠ required auth)
 *   optionalAuth     → false (deny-listed: optional auth ≠ required auth)
 */
function isAuthIdentifierName(name) {
    const lower = name.toLowerCase();
    // Deny-list: identifiers containing the optional-auth markers mean auth
    // is OPTIONAL, not required. They contain "auth" so they'd otherwise
    // match AUTH_NAME_SUBSTRINGS — but the route can be reached without auth.
    if (isOptionalAuthName(lower)) {
        return false;
    }
    return AUTH_NAME_SUBSTRINGS.some((sub) => lower.includes(sub));
}
/**
 * v1.8.0: Resolve spread-element middleware arrays by looking up the
 * variable declaration in the file content.
 *
 * When code uses:
 *   const middlewares = [middleware.activitypub.assertS2S, middleware.activitypub.verify];
 *   app.post('/inbox', [...middlewares, ...inboxMiddlewares], handler);
 *
 * The SpreadElement check in checkNodeForAuth() only checks the variable NAME
 * (e.g., "middlewares" → no auth indicator). This function resolves the
 * variable's array declaration and checks each element for auth indicators.
 *
 * @param fileContent The full file content (for variable lookup)
 * @param routeLine   1-indexed line number of the route declaration
 * @returns true if any spread-variable's array contains auth middleware
 */
function resolveSpreadAuth(fileContent, routeLine) {
    const lines = fileContent.split('\n');
    const routeLineText = lines[routeLine - 1] || '';
    // v1.8.0: Collect spread variable names from the route line.
    // Pattern: ...variableName
    const spreadPattern = /\.\.\.([a-zA-Z_$][a-zA-Z0-9_$]*)/g;
    const spreadNames = [];
    let match;
    while ((match = spreadPattern.exec(routeLineText)) !== null) {
        spreadNames.push(match[1]);
    }
    // v1.8.0: Also collect plain identifier middleware names.
    // When code does: app.get('/actor', middlewares, handler)
    // "middlewares" is a plain Identifier, not a spread. We need to
    // resolve it too. Extract all identifiers from the route line that
    // could be middleware variables (not the path string, not the handler).
    const identifierPattern = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\b/g;
    const allIdentifiers = [];
    let idMatch;
    while ((idMatch = identifierPattern.exec(routeLineText)) !== null) {
        const name = idMatch[1];
        // Skip method calls (app, router, get, post, etc.) and keywords
        if (!['app', 'router', 'server', 'api', 'get', 'post', 'put', 'delete',
            'patch', 'all', 'use', 'route', 'tryRoute', 'helpers', 'controllers',
            'middleware', 'require', 'exports', 'module', 'this', 'true', 'false',
            'null', 'undefined', 'next', 'req', 'res'].includes(name)) {
            allIdentifiers.push(name);
        }
    }
    const allNames = [...new Set([...spreadNames, ...allIdentifiers])];
    if (allNames.length === 0)
        return false;
    // For each variable name, look up its declaration (const/let/var X = [...])
    // in the lines ABOVE the route declaration (up to 50 lines back).
    const lookBack = Math.max(0, routeLine - 51);
    for (let i = routeLine - 2; i >= lookBack; i--) {
        const line = lines[i] || '';
        for (const varName of allNames) {
            // Match: const middlewares = [  OR  let middlewares = [  OR  var middlewares = [
            const declPattern = new RegExp(`(?:const|let|var)\\s+${varName}\\s*=\\s*\\[`);
            if (declPattern.test(line)) {
                // Found the declaration. Now check if any element in the array
                // looks like auth middleware.
                // Collect the full array (may span multiple lines).
                let arrayText = line;
                let braceDepth = (arrayText.match(/\[/g) || []).length -
                    (arrayText.match(/\]/g) || []).length;
                let j = i + 1;
                while (braceDepth > 0 && j < routeLine - 1) {
                    arrayText += '\n' + (lines[j] || '');
                    braceDepth += (lines[j]?.match(/\[/g) || []).length;
                    braceDepth -= (lines[j]?.match(/\]/g) || []).length;
                    j++;
                }
                // Check each element in the array for auth indicators.
                const elementPattern = /([a-zA-Z_$][a-zA-Z0-9_.$]*)/g;
                let elementMatch;
                while ((elementMatch = elementPattern.exec(arrayText)) !== null) {
                    const element = elementMatch[1].toLowerCase();
                    if (element === varName.toLowerCase())
                        continue;
                    if (AUTH_NAME_SUBSTRINGS.some(sub => element.includes(sub))) {
                        if (!isOptionalAuthName(element)) {
                            return true;
                        }
                    }
                }
            }
        }
    }
    return false;
}
/**
 * v0.3.0: AST-based auth detection.
 *
 * Walks the arguments of a route's CallExpression node directly, checking
 * each middleware argument for auth indicators. This catches:
 *
 *   - Identifiers: `authMiddleware`, `authAdminApi`, `requireAuth`
 *   - CallExpressions: `auth()`, `passport.authenticate('jwt')`, `verifyToken()`
 *   - ArrayExpressions: `[auth, log]`, `[verifyToken, rateLimiter]`
 *   - MemberExpressions: `mw.authAdminApi`, `auth.authenticate`
 *
 * The first argument (the route path) and the last argument (the handler) are
 * skipped — only middleware arguments (indices 1..n-1) are checked.
 *
 * This function does NOT depend on the string-based authPatterns config — it
 * detects auth by identifier NAME heuristics. This eliminates the 70% false-
 * negative rate found in the Ghost CMS VDP test where `authAdminApi` was not
 * in the hardcoded pattern list.
 *
 * @param args The arguments array from the route's CallExpression node
 * @returns true if any middleware argument looks like auth
 */
function detectAuthFromCallArgs(args) {
    // Skip the first argument (route path) and the last argument (handler).
    // Middleware is everything in between: args[1] .. args[n-2].
    if (args.length < 3)
        return false; // need at least path + middleware + handler
    const middlewareArgs = args.slice(1, -1);
    for (const arg of middlewareArgs) {
        if (checkNodeForAuth(arg)) {
            return true;
        }
    }
    return false;
}
/**
 * Recursively checks a Babel node for auth indicators.
 * Handles Identifiers, CallExpressions, MemberExpressions, and ArrayExpressions.
 */
function checkNodeForAuth(node) {
    if (!node)
        return false;
    switch (node.type) {
        case 'Identifier': {
            const name = node.name;
            return isAuthIdentifierName(name);
        }
        case 'CallExpression': {
            // e.g. `auth()`, `passport.authenticate('jwt')`, `verifyToken()`
            const callee = node.callee;
            if (checkNodeForAuth(callee))
                return true;
            // Also check arguments (e.g. `authenticate('jwt')` — the 'jwt' string
            // is in the args, but we already caught 'authenticate' via the callee)
            return false;
        }
        case 'MemberExpression': {
            // e.g. `mw.authAdminApi`, `auth.authenticate`, `passport.authenticate`
            const prop = node.property;
            const obj = node.object;
            // v1.x deny-list: `auth.optional` (and equivalent forms like
            // `authOptional.optional` / `optionalAuth.x`) means auth is OPTIONAL.
            // The combined `object.property` string is checked against the
            // deny-list BEFORE the per-identifier check below — otherwise the
            // `auth` object would match AUTH_NAME_SUBSTRINGS and the route
            // would be wrongly flagged as auth-required.
            if (obj && obj.type === 'Identifier' &&
                prop && prop.type === 'Identifier') {
                const objName = obj.name;
                const propName = prop.name;
                const combined = `${objName}.${propName}`.toLowerCase();
                if (isOptionalAuthName(combined)) {
                    return false;
                }
            }
            if (prop && prop.type === 'Identifier') {
                const name = prop.name;
                if (isAuthIdentifierName(name))
                    return true;
            }
            // Also check the object (e.g. `auth.authenticate` — 'auth' is the object)
            return checkNodeForAuth(obj);
        }
        case 'ArrayExpression': {
            // e.g. `[auth, log]`, `[verifyToken, rateLimiter]`
            // Also handles `[...middlewares, ...inboxMiddlewares]` (spread arrays)
            const elements = node.elements;
            for (const el of elements) {
                if (checkNodeForAuth(el))
                    return true;
            }
            return false;
        }
        case 'SpreadElement': {
            // v1.8.0: Handle array spread — `[...middlewares, ...authMiddlewares]`
            // The SpreadElement wraps an Identifier (the variable name being spread).
            // We check the variable name itself for auth indicators. For full
            // resolution (looking up the array contents), the caller must use
            // resolveSpreadAuth() with the file content.
            const argument = node.argument;
            return checkNodeForAuth(argument);
        }
        default:
            return false;
    }
}
/**
 * Hardcoded auth patterns — ALWAYS checked regardless of the user's
 * `authPatterns` config. These are the most common auth middleware names
 * across the Node/Express ecosystem, so even if the user hasn't configured
 * anything, we still catch them.
 *
 * v0.2.1: Added `auth(`, `requireAuth(`, `ensureLoggedIn(` (the parenthesized
 * forms) to catch bare function-call middleware like `auth()` and
 * `requireAuth()` which are common in custom Express middleware.
 */
const HARDCODED_PATTERNS = [
    '.authenticate(',
    '.authorize(',
    'requireAuth',
    'requireAuth(',
    'isAuthenticated',
    'verifyToken',
    'checkAuth',
    'ensureLoggedIn',
    'ensureLoggedIn(',
    'passport.authenticate',
    'jwt.verify',
    'bearerAuth',
    'apiKeyAuth',
    'basicAuth',
    'auth(',
];
/**
 * Matches lines that are themselves Express route declarations.
 *
 *   app.get('/x', ...)         → match
 *   router.post('/y', ...)     → match
 *   app.route('/z').get(...)   → match
 *   const authenticate = ...   → NO match (this is what we want to keep)
 *
 * Used to strip sibling route lines from the surrounding-scope window so
 * their auth middleware doesn't leak into the current route's auth check.
 */
// `.use(` mounts are deliberately not matched: a middleware mount applies
// upstream to every route below it, so `app.use(authX)` near a route is a
// legitimate auth signal, never sibling-route noise.
const ROUTE_DECLARATION_REGEX = /\b(?:app|router|server|api)\s*\.\s*(?:get|post|put|delete|patch|all|route)\s*\(/;
function isRouteDeclarationLine(line) {
    return ROUTE_DECLARATION_REGEX.test(line);
}
/**
 * Matches LOCAL middleware declarations on a single line:
 *
 *   const authMiddleware = (req, res, next) => next();   → match (authMiddleware)
 *   const verifyToken: RequestHandler = factory;         → match (TS annotation)
 *   function verifyRequest(req) { ... }                  → match (verifyRequest)
 *   const { authenticate } = require('./auth')           → NO match (destructured)
 *
 * Group 1 captures everything before the identifier and group 2 the
 * identifier itself, so the identifier's exact position in the line is
 * `match.index + group1.length` — needed to tell name matches apart from
 * matches elsewhere on the line.
 */
const VAR_DECLARATION_REGEX = /^(\s*(?:(?:export|declare)\s+)?(?:const|let|var)\s+)([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=/;
const FUNCTION_DECLARATION_REGEX = /^(\s*(?:export\s+)?(?:async\s+)?function\s+\*?\s*)([A-Za-z_$][\w$]*)\s*[(<]/;
/**
 * Returns the identifier declared by a `const|let|var name =` /
 * `function name(` line, with its start offset in the line, or null.
 */
function getDeclaredName(line) {
    const m = line.match(VAR_DECLARATION_REGEX) ?? line.match(FUNCTION_DECLARATION_REGEX);
    if (!m)
        return null;
    return { name: m[2], start: (m.index ?? 0) + m[1].length };
}
/**
 * True when a window line is a LOCAL middleware declaration whose ONLY
 * auth signal is the declared identifier itself — i.e. every auth-pattern
 * occurrence on the line falls inside the declared name.
 *
 * DECLARATION ≠ APPLICATION: `const authMiddleware = (req, res, next) =>
 * next();` defines the middleware but applies it nowhere, yet the window
 * scan treated the bare name as proof that the route below was protected,
 * masking an unauthenticated route as [auth]. Such lines are dropped from
 * the window.
 *
 * Lines that carry a real signal are unaffected:
 *   - imports — `const authenticate = require('./auth')` wires auth in
 *     from elsewhere, which is what the surrounding-scope window exists
 *     to see;
 *   - matches in the right-hand side — `.authenticate(`, `jwt.verify`,
 *     `passport.authenticate` — occur outside the declared name;
 *   - application lines — `app.use(authenticate)` is not a declaration.
 */
function isDeclarationOnlyAuthLine(line, authPatterns) {
    const declared = getDeclaredName(line);
    if (!declared)
        return false;
    // require(...)/import(...) wire auth in from another module — the
    // documented surrounding-scope purpose — so those declarations stay.
    if (/\b(?:require|import)\s*\(/.test(line)) {
        return false;
    }
    const nameEnd = declared.start + declared.name.length;
    let sawPattern = false;
    for (const p of [...authPatterns, ...HARDCODED_PATTERNS]) {
        if (!p)
            continue;
        let idx = line.indexOf(p);
        while (idx >= 0) {
            sawPattern = true;
            // An occurrence outside the declared name (right-hand side, other
            // identifiers) is a real auth signal — keep the line.
            if (idx < declared.start || idx + p.length > nameEnd) {
                return false;
            }
            idx = line.indexOf(p, idx + 1);
        }
    }
    return sawPattern;
}
/**
 * Strips JavaScript/TypeScript comments from a line of code.
 *
 * Removes:
 *   - `//` line comments (everything from `//` to end of line)
 *   - `/* ... *​/` block comment fragments on a single line
 *
 * This prevents auth patterns mentioned in COMMENTS from producing false
 * positives. For example:
 *
 *   // TODO: add authenticate middleware
 *   router.get('/public', handler)   ← should NOT report hasAuth: true
 *
 * The stripping is intentionally simple — it doesn't track string literals,
 * so `const url = 'http://example.com'` would have `/example.com'` stripped.
 * This is the SAFE direction for a security scanner: stripping too much
 * means fewer false positives, not more false negatives.
 *
 * Multi-line block comments (`/* ... *​/` spanning lines) are handled at
 * the window level by `stripBlockComments` in `buildScopeWindowText`.
 */
function stripLineComment(line) {
    // Remove /* ... */ on the same line (inline block comments)
    let result = line.replace(/\/\*.*?\*\//g, '');
    // Remove // to end of line (line comments)
    const commentIdx = result.indexOf('//');
    if (commentIdx >= 0) {
        result = result.slice(0, commentIdx);
    }
    return result;
}
/**
 * Build the surrounding-scope window text for a route, with sibling route
 * declaration lines AND their continuation/middleware-argument lines
 * stripped out.
 *
 * The scanner walks the window line by line, tracking paren depth. When a
 * line opens a route declaration (`router.get(`/`app.post(`/etc.), the
 * scanner enters "inside-route-call" mode and skips every line until the
 * closing paren of that call is reached. This prevents auth middleware
 * passed to SIBLING routes from leaking into the current route's auth
 * check:
 *
 *   router.get('/api/users',      ← opens route call, depth=1
 *     authenticate,               ← INSIDE — skipped (would otherwise match)
 *     getUsers
 *   )                             ← closes route call, depth=0
 *   router.get('/api/debug/reset', resetEverything)  ← THIS route's line
 *
 * Without this, the `authenticate` on line 2 of the sibling route would
 * be picked up by the window scan and `/api/debug/reset` would wrongly
 * report `hasAuth: true`.
 *
 * The route's OWN line (and its continuation lines) are NOT in this
 * window — they're handled separately by the inline check.
 *
 * Local middleware declarations whose only auth signal is the declared
 * name (`const authMiddleware = (req, res, next) => ...`) are dropped as
 * well — declaration ≠ application. Imports (`const authenticate =
 * require('./auth')`) and application lines (`app.use(authenticate)`)
 * are kept.
 *
 * Note: `routeLine` is 1-indexed (matches Babel's `loc.start.line`).
 */
function buildScopeWindowText(lines, routeLine, authPatterns) {
    const aboveStart = Math.max(0, routeLine - SCAN_WINDOW_ABOVE);
    const belowEnd = Math.min(lines.length - 1, routeLine + SCAN_WINDOW_BELOW);
    const kept = [];
    let parenDepth = 0;
    let insideRouteCall = false;
    let insideBlockComment = false;
    for (let i = aboveStart; i <= belowEnd; i++) {
        let line = lines[i] ?? '';
        // Handle multi-line block comments. If we're inside a /* */ block,
        // skip lines until we find the closing */.
        if (insideBlockComment) {
            const closeIdx = line.indexOf('*/');
            if (closeIdx >= 0) {
                // Found the close — keep everything after */ (stripped of comments)
                insideBlockComment = false;
                line = line.slice(closeIdx + 2);
                line = stripLineComment(line);
            }
            else {
                // Still inside the block comment — skip this line entirely.
                continue;
            }
        }
        else {
            // Check if this line opens a block comment that doesn't close on
            // the same line.
            const openIdx = line.indexOf('/*');
            const closeIdx = line.indexOf('*/');
            if (openIdx >= 0 && (closeIdx < 0 || closeIdx < openIdx)) {
                // Block comment opens but doesn't close on this line.
                // Keep everything before the /*, then enter block-comment mode.
                line = line.slice(0, openIdx);
                insideBlockComment = true;
            }
            else {
                // Normal line — strip inline comments.
                line = stripLineComment(line);
            }
        }
        // Skip empty lines (after comment stripping, some lines may be empty).
        if (line.trim() === '' && !insideRouteCall) {
            continue;
        }
        if (insideRouteCall) {
            // We're inside a sibling route's argument list — count parens to find
            // the end of the call, but don't emit any of these lines.
            for (const ch of line) {
                if (ch === '(')
                    parenDepth++;
                else if (ch === ')') {
                    parenDepth--;
                    if (parenDepth === 0) {
                        insideRouteCall = false;
                        break;
                    }
                }
            }
            continue;
        }
        // Not currently inside a route call. Check if THIS line opens one.
        if (isRouteDeclarationLine(line)) {
            // Count parens on this line to see if the call closes on the same
            // line or continues onto subsequent lines.
            let opens = 0;
            let closes = 0;
            for (const ch of line) {
                if (ch === '(')
                    opens++;
                else if (ch === ')')
                    closes++;
            }
            parenDepth = opens - closes;
            if (parenDepth > 0) {
                insideRouteCall = true;
            }
            // Either way, skip this line (it's a route declaration).
            continue;
        }
        // Drop LOCAL middleware declarations whose only auth signal is the
        // declared name (declaration ≠ application).
        if (isDeclarationOnlyAuthLine(line, authPatterns)) {
            continue;
        }
        kept.push(line);
    }
    return kept.join('\n');
}
/**
 * Finds all character ranges in `text` that are covered by an optional-auth
 * deny-list pattern (`auth.optional`, `authOptional`, `optionalAuth`).
 *
 * Returned ranges are [start, end) (end-exclusive) and are used by
 * `matchesAnyPattern` to skip auth-pattern matches that fall inside an
 * optional-auth context.
 *
 * Example: for text `router.get('/x', auth.optional, h)`, the range
 * covering `auth.optional` is returned. Any auth-pattern match (e.g.
 * the `auth` substring) that overlaps this range is then ignored.
 */
function findOptionalAuthRanges(text) {
    const ranges = [];
    const lower = text.toLowerCase();
    for (const d of AUTH_OPTIONAL_DENYLIST) {
        const needle = d.toLowerCase();
        let idx = lower.indexOf(needle);
        while (idx >= 0) {
            ranges.push([idx, idx + needle.length]);
            idx = lower.indexOf(needle, idx + 1);
        }
    }
    return ranges;
}
/**
 * Returns true if the substring `text.slice(pos, pos + len)` overlaps any
 * of the supplied (start, end) ranges.
 *
 * "Overlaps" means the match and the range share at least one character.
 * This is the right semantics for our use case: if `auth` matches at
 * position 5 inside `auth.optional` (which spans positions 5..18), the
 * match is wholly inside the deny range and must be skipped.
 */
function matchOverlapsAnyRange(pos, len, ranges) {
    const end = pos + len;
    for (const [rStart, rEnd] of ranges) {
        if (pos < rEnd && end > rStart)
            return true;
    }
    return false;
}
function matchesAnyPattern(text, authPatterns) {
    // v1.x deny-list: optional-auth markers (`auth.optional`,
    // `authOptional`, `optionalAuth`) must NOT be counted as auth. We
    // pre-compute the ranges they cover so that auth-pattern matches
    // falling inside these ranges can be skipped.
    //
    // The user-facing rule (from the bug report):
    //   "if the matched pattern contains 'optional', do NOT count it as auth."
    //
    // We interpret "contains" as "the broader identifier/text around the
    // matched substring contains 'optional'" — which is exactly what the
    // deny-list ranges capture.
    const denyRanges = findOptionalAuthRanges(text);
    /**
     * Returns true if `p` matches `text` at a position NOT covered by an
     * optional-auth deny range. Iterates ALL occurrences of `p` (not just
     * the first) so a real auth pattern elsewhere in the window still wins.
     */
    const hasCleanMatch = (p) => {
        let idx = text.indexOf(p);
        while (idx >= 0) {
            if (!matchOverlapsAnyRange(idx, p.length, denyRanges)) {
                return true;
            }
            idx = text.indexOf(p, idx + 1);
        }
        return false;
    };
    // User-configured patterns first (cheap, often fewer than hardcoded).
    for (const p of authPatterns) {
        if (p && hasCleanMatch(p))
            return true;
    }
    // Then hardcoded patterns.
    for (const p of HARDCODED_PATTERNS) {
        if (hasCleanMatch(p))
            return true;
    }
    return false;
}
/**
 * Window-scan auth detector (surrounding scope only, sibling route lines
 * stripped).
 *
 * Looks at a ±15/+5 line window around `routeLine` for any auth pattern
 * (user-configured OR hardcoded), excluding lines that are themselves
 * route declarations and local middleware declarations whose only auth
 * signal is the declared name. Returns `true` on the first match.
 *
 * Exported for direct testing — production code should call
 * `detectAuthInRoute` instead, which adds inline-route-line detection
 * on top of this window scan.
 */
function detectAuth(fileContent, routeLine, authPatterns) {
    const lines = fileContent.split('\n');
    const windowText = buildScopeWindowText(lines, routeLine, authPatterns);
    return matchesAnyPattern(windowText, authPatterns);
}
/**
 * Primary auth detector. Combines two signals:
 *
 *   1. INLINE: the route's own line (and any continuation lines up to +5)
 *      is checked first. This is where Express auth middleware actually
 *      lives in idiomatic code:
 *        router.get('/admin', authMiddleware, handler)
 *        router.get('/secure', [verifyToken, rateLimiter], handler)
 *        router.get('/profile',
 *          passport.authenticate('jwt', { session: false }),
 *          getProfile)
 *
 *   2. SURROUNDING SCOPE: if the inline check fails, fall back to a
 *      ±15/+5 line window scan with sibling route declaration lines
 *      stripped. Catches auth declared in the surrounding file scope
 *      (imports, helper functions, top-level middleware mounts) without
 *      leaking auth from sibling route declarations.
 *
 * The `routePath` parameter is currently unused but reserved for a future
 * enhancement that walks the AST to verify the auth identifier on the
 * route line actually belongs to THIS route (vs. a sibling on the same
 * line). For now, we accept the false-positive risk in exchange for
 * simpler, faster detection.
 */
function detectAuthInRoute(fileContent, routeLine, routePath, authPatterns) {
    // Reserve the parameter for a future AST-verified enhancement; for now
    // suppress the unused-parameter lint without disabling it project-wide.
    void routePath;
    const lines = fileContent.split('\n');
    // INLINE — check the route line itself plus up to SCAN_WINDOW_BELOW
    // continuation lines (catches multi-line middleware arrays).
    // Strip comments from each line so auth patterns in comments don't
    // produce false positives. Also strip SIBLING route declarations —
    // if a line in the inline window is itself a route declaration (e.g.
    // `router.get('/other', requireAuth(), handler)`), stop scanning
    // because everything after belongs to the sibling's function.
    const inlineEnd = Math.min(lines.length - 1, routeLine - 1 + SCAN_WINDOW_BELOW);
    const inlineStart = Math.max(0, routeLine - 1);
    const inlineLines = [];
    for (let i = inlineStart; i <= inlineEnd; i++) {
        const stripped = stripLineComment(lines[i] ?? '');
        // The first line (i === inlineStart) is THIS route's decorator/line —
        // always keep it. Subsequent route-declaration lines belong to
        // siblings — stop scanning.
        if (i !== inlineStart && isRouteDeclarationLine(stripped)) {
            break;
        }
        inlineLines.push(stripped);
    }
    const inlineText = inlineLines.join('\n');
    if (matchesAnyPattern(inlineText, authPatterns)) {
        return true;
    }
    // SURROUNDING SCOPE — fall back to the wider ±15/+5 window scan,
    // with sibling route declaration lines stripped.
    const windowText = buildScopeWindowText(lines, routeLine, authPatterns);
    return matchesAnyPattern(windowText, authPatterns);
}
exports.default = detectAuthInRoute;
//# sourceMappingURL=auth.js.map