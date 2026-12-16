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
export declare function resolveSpreadAuth(fileContent: string, routeLine: number): boolean;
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
export declare function detectAuthFromCallArgs(args: unknown[]): boolean;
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
export declare function detectAuth(fileContent: string, routeLine: number, authPatterns: string[]): boolean;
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
export declare function detectAuthInRoute(fileContent: string, routeLine: number, routePath: string, authPatterns: string[]): boolean;
export default detectAuthInRoute;
//# sourceMappingURL=auth.d.ts.map