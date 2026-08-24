"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseRoutesFromCode = parseRoutesFromCode;
exports.detectMountPoints = detectMountPoints;
exports.applyMountPrefixes = applyMountPrefixes;
exports.scanExpress = scanExpress;
const glob_1 = __importDefault(require("glob"));
const path = __importStar(require("path"));
const parser_1 = require("@babel/parser");
const traverse_1 = __importDefault(require("@babel/traverse"));
const logger_1 = require("../utils/logger");
const auth_1 = require("./auth");
const parallel_1 = require("./utils/parallel");
const auth_context_1 = require("../utils/auth-context");
// @babel/traverse ships with __esModule:true and exports.default = traverse,
// so `import traverse from '@babel/traverse'` resolves correctly under
// esModuleInterop. We keep the defensive unwrap in case the bundle shape
// changes in a future patch release.
const traverse = traverse_1.default.default ?? traverse_1.default;
// glob v8 exposes a callback-style API; promisify it manually so we get a
// clean Promise<string[]> without depending on @types/glob.
function glob(pattern, options) {
    return new Promise((resolve, reject) => {
        (0, glob_1.default)(pattern, options, (err, matches) => {
            if (err)
                reject(err);
            else
                resolve(matches ?? []);
        });
    });
}
const HTTP_METHODS = new Set([
    'get',
    'post',
    'put',
    'delete',
    'patch',
    'all',
    'use',
]);
const CHAIN_METHODS = new Set([
    'get',
    'post',
    'put',
    'delete',
    'patch',
    'all',
]);
/**
 * Object names that are recognized as Express app/router instances.
 * Used by `isMemberCall()` to filter out false positives like
 * `config.get('key')` or `settings.get('env')` — these are NOT Express
 * route definitions.
 *
 * v0.3.0: Added object-name filtering to eliminate config.get() false
 * positives found during the Ghost CMS VDP test (11 false positives).
 */
const EXPRESS_OBJECT_NAMES = new Set([
    'app',
    'router',
    'api',
    'server',
    'express',
]);
/**
 * Checks if a Babel node is an Identifier whose name is a recognized Express
 * object name. Used to filter out `config.get()`, `settings.get()`, etc.
 */
function isExpressObject(node) {
    if (!node || node.type !== 'Identifier')
        return false;
    const name = node.name;
    return EXPRESS_OBJECT_NAMES.has(name);
}
function isMemberCall(node) {
    if (!node || node.type !== 'CallExpression')
        return false;
    const callee = node.callee;
    if (!callee || callee.type !== 'MemberExpression')
        return false;
    const prop = callee.property;
    if (!prop || prop.type !== 'Identifier')
        return false;
    const computed = callee.computed;
    if (computed || !HTTP_METHODS.has(prop.name))
        return false;
    // v0.3.0: Object-name filtering — only match route calls on recognized
    // Express objects (app, router, api, server) OR on chained CallExpressions
    // (e.g. `router.route('/x').get(handler)` — the .get() is called on the
    // result of .route(), which is a CallExpression, not an Identifier).
    // This prevents false positives like `config.get('paths')` while still
    // supporting method chaining.
    const obj = callee.object;
    if (!obj)
        return false;
    // If the object is a recognized Express object name, accept it.
    if (isExpressObject(obj))
        return true;
    // If the object is a CallExpression (method chaining like .route().get()),
    // accept it — the chain anchor was already validated by isRouteCall().
    if (obj.type === 'CallExpression')
        return true;
    return false;
}
function isRouteCall(node) {
    if (!node || node.type !== 'CallExpression')
        return false;
    const callee = node.callee;
    if (!callee || callee.type !== 'MemberExpression')
        return false;
    const prop = callee.property;
    if (!prop || prop.type !== 'Identifier' || prop.name !== 'route')
        return false;
    const computed = callee.computed;
    if (computed)
        return false;
    const firstArg = node.arguments[0];
    if (!firstArg || firstArg.type !== 'StringLiteral')
        return false;
    return true;
}
/**
 * Walks the callee.object chain (the chain of method calls that the current
 * method is invoked on) looking for the `.route('/path')` CallExpression that
 * anchors the chain. Returns the path string if found, null otherwise.
 *
 * For `router.route('/orders').get(handler).post(handler)`:
 *   - starting at `.post(handler)`, callee.object = `.get(handler)` CallExpression
 *   - that is a CallExpression but not a route call → keep walking
 *   - its callee.object = `.route('/orders')` CallExpression → route call! return '/orders'
 */
function findRoutePathInChain(node) {
    let current = node;
    while (current && current.type === 'CallExpression') {
        const callee = current.callee;
        if (!callee || callee.type !== 'MemberExpression')
            return null;
        const obj = callee.object;
        if (!obj)
            return null;
        if (obj.type === 'CallExpression') {
            if (isRouteCall(obj)) {
                const routeArg = obj.arguments[0];
                return routeArg ? routeArg.value : null;
            }
            // Another chained method call — keep walking inward.
            current = obj;
        }
        else {
            return null;
        }
    }
    return null;
}
function extractRoutes(ast, filename, fileContent, authPatterns) {
    const routes = [];
    traverse(ast, {
        CallExpression(p) {
            const node = p.node;
            if (!isMemberCall(node))
                return;
            const methodName = node.callee.property.name;
            const firstArg = node.arguments[0];
            const line = node.loc?.start.line ?? 0;
            // v0.3.0: AST-based auth detection — check the route's middleware
            // arguments directly. This catches custom auth names like `authAdminApi`
            // that the string-based pattern matching would miss.
            const hasAuthFromAST = (0, auth_1.detectAuthFromCallArgs)(node.arguments);
            // v1.8.0: Resolve spread-element middleware arrays. When code uses
            // `[...middlewares, ...inboxMiddlewares]`, the AST check returns false
            // because it can't resolve the variable contents. resolveSpreadAuth()
            // looks up the variable declaration in the file content and checks
            // each array element for auth indicators.
            const hasAuthFromSpread = !hasAuthFromAST && (0, auth_1.resolveSpreadAuth)(fileContent, line);
            // PATTERN 1+2 — direct method call with StringLiteral path:
            //   app.get('/path', handler)
            //   router.post('/path', handler)
            if (firstArg && firstArg.type === 'StringLiteral') {
                const routePath = firstArg.value;
                const hasAuth = hasAuthFromAST || hasAuthFromSpread ||
                    (0, auth_1.detectAuthInRoute)(fileContent, line, routePath, authPatterns);
                // v1.7.0: Best-effort advanced auth context detection.
                const envOnly = !hasAuth && (0, auth_context_1.isEnvOnlyRouteAST)(p);
                const controllerAuth = !hasAuth && !envOnly && (0, auth_context_1.hasControllerAuth)(fileContent, line);
                const upstreamAuth = !hasAuth && !envOnly && !controllerAuth &&
                    (0, auth_context_1.hasUpstreamAuth)(fileContent, line);
                routes.push({
                    method: methodName.toUpperCase(),
                    path: routePath,
                    file: filename,
                    line,
                    hasAuth,
                    envOnly,
                    controllerAuth,
                    upstreamAuth,
                });
                return;
            }
            // v1.0.1: PATTERN 1b — array of paths:
            //   app.get(['/health', '/ping'], handler)
            if (firstArg && firstArg.type === 'ArrayExpression') {
                const arrayNode = firstArg;
                for (const el of arrayNode.elements) {
                    if (el && el.type === 'StringLiteral' && typeof el.value === 'string') {
                        const routePath = el.value;
                        const hasAuth = hasAuthFromAST || hasAuthFromSpread ||
                            (0, auth_1.detectAuthInRoute)(fileContent, line, routePath, authPatterns);
                        const envOnly = !hasAuth && (0, auth_context_1.isEnvOnlyRouteAST)(p);
                        const controllerAuth = !hasAuth && !envOnly && (0, auth_context_1.hasControllerAuth)(fileContent, line);
                        const upstreamAuth = !hasAuth && !envOnly && !controllerAuth &&
                            (0, auth_context_1.hasUpstreamAuth)(fileContent, line);
                        routes.push({
                            method: methodName.toUpperCase(),
                            path: routePath,
                            file: filename,
                            line,
                            hasAuth,
                            envOnly,
                            controllerAuth,
                            upstreamAuth,
                        });
                    }
                }
                return;
            }
            // PATTERN 3+4 — chained method on a `.route('/path')` anchor:
            //   router.route('/path').get(handler).post(handler)
            //   app.route('/path').delete(handler)
            if (CHAIN_METHODS.has(methodName)) {
                const routePath = findRoutePathInChain(node);
                if (routePath !== null) {
                    const hasAuth = hasAuthFromAST || hasAuthFromSpread ||
                        (0, auth_1.detectAuthInRoute)(fileContent, line, routePath, authPatterns);
                    const envOnly = !hasAuth && (0, auth_context_1.isEnvOnlyRouteAST)(p);
                    const controllerAuth = !hasAuth && !envOnly && (0, auth_context_1.hasControllerAuth)(fileContent, line);
                    const upstreamAuth = !hasAuth && !envOnly && !controllerAuth &&
                        (0, auth_context_1.hasUpstreamAuth)(fileContent, line);
                    routes.push({
                        method: methodName.toUpperCase(),
                        path: routePath,
                        file: filename,
                        line,
                        hasAuth,
                        envOnly,
                        controllerAuth,
                        upstreamAuth,
                    });
                }
            }
        },
    });
    return routes;
}
function dedupRoutes(routes) {
    const seen = new Set();
    const result = [];
    for (const r of routes) {
        const key = `${r.method}|${r.path}|${r.file}`;
        if (!seen.has(key)) {
            seen.add(key);
            result.push(r);
        }
    }
    return result;
}
function shouldExcludeFile(absPath, ignore) {
    const segments = absPath.split(path.sep);
    // Exclude any path that contains a segment from the ignore array.
    for (const ig of ignore) {
        if (segments.includes(ig))
            return true;
    }
    // v1.0.4: Expanded test/mock infrastructure exclusion
    const TEST_DIRS = new Set(['__tests__', '__mocks__', '__fixtures__', 'mirage', 'stories', 'e2e', 'cypress']);
    for (const seg of segments) {
        if (TEST_DIRS.has(seg))
            return true;
    }
    // v1.0.4: Exclude test/spec/mock file patterns
    const basename = path.basename(absPath);
    if (basename.endsWith('.test.ts') ||
        basename.endsWith('.spec.ts') ||
        basename.endsWith('.test.js') ||
        basename.endsWith('.spec.js') ||
        basename.endsWith('.test.tsx') ||
        basename.endsWith('.spec.tsx') ||
        basename.endsWith('.test.jsx') ||
        basename.endsWith('.spec.jsx') ||
        basename.endsWith('.stories.ts') ||
        basename.endsWith('.stories.js') ||
        basename.endsWith('.stories.tsx') ||
        basename.endsWith('.stories.jsx') ||
        basename.endsWith('.e2e-spec.ts') ||
        basename.endsWith('.e2e-spec.js') ||
        basename.endsWith('.e2e.ts') ||
        basename.endsWith('.e2e.js')) {
        return true;
    }
    // v1.0.4: Exclude files with mock/test/e2e prefixes
    if (basename.startsWith('mock-') ||
        basename.startsWith('test-') ||
        basename.startsWith('e2e-')) {
        return true;
    }
    // v1.8.0: Exclude Vue.js composable files (use-*.ts/use-*.js)
    // These are Vue frontend composables, NOT Express server routes.
    // Directus, Nuxt, and other Vue-based projects use these for
    // frontend routing — they look like Express routes but aren't.
    if (basename.startsWith('use-') && (basename.endsWith('.ts') || basename.endsWith('.js') ||
        basename.endsWith('.tsx') || basename.endsWith('.jsx'))) {
        return true;
    }
    // v1.8.0: Exclude CLI command directories (cli/commands/)
    // Strapi, NestJS, and other frameworks put CLI route definitions in
    // src/cli/commands/ — these look like Express routes but are CLI handlers.
    if (segments.includes('cli') && segments.includes('commands')) {
        return true;
    }
    // v1.8.0: Exclude example/tutorial directories
    // KeystoneJS and other frameworks put demo routes in examples/ — these
    // are not production code and generate false positives.
    if (segments.includes('examples') || segments.includes('example')) {
        return true;
    }
    return false;
}
/**
 * Parse a single source string and return the routes detected in it.
 *
 * Performs steps B (AST parsing) and C (route detection) only — no file
 * discovery, no deduplication, no sorting. Exposed for unit testing so AST
 * behavior can be verified without writing fixtures to disk.
 *
 * `code` is also fed to `detectAuthInRoute` as the `fileContent` argument
 * so auth detection can scan the surrounding scope of each route.
 */
async function parseRoutesFromCode(code, filename, authPatterns = []) {
    let ast;
    try {
        ast = (0, parser_1.parse)(code, {
            sourceType: 'module',
            errorRecovery: true,
            plugins: [
                'typescript',
                'jsx',
                'decorators-legacy',
                'classProperties',
                'optionalChaining',
                'nullishCoalescingOperator',
            ],
        });
    }
    catch {
        logger_1.logger.warn(`Could not parse: ${filename}`);
        return [];
    }
    return extractRoutes(ast, filename, code, authPatterns);
}
// ─────────────────────────────────────────────────────────────────────────────
// MOUNT PREFIX RECONCILIATION
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Extracts the string value from a Babel node if it's a StringLiteral.
 * Returns null for any other node type.
 */
function getStringLiteralValue(node) {
    if (!node)
        return null;
    if (node.type === 'StringLiteral') {
        return node.value;
    }
    return null;
}
/**
 * Extracts the identifier name from a Babel node if it's an Identifier.
 * Returns null for any other node type.
 */
function getIdentifierName(node) {
    if (!node)
        return null;
    if (node.type === 'Identifier') {
        return node.name;
    }
    return null;
}
/**
 * Extracts the require path from a `require('./path')` CallExpression.
 * Returns the string argument if the call is a require() with a StringLiteral,
 * null otherwise.
 *
 *   require('./routes/users')  →  './routes/users'
 *   require('./routes/users')  →  './routes/users'
 *   userRouter                 →  null (not a require call)
 */
function getRequirePath(node) {
    if (!node || node.type !== 'CallExpression')
        return null;
    const callee = node.callee;
    if (!callee || callee.type !== 'Identifier')
        return null;
    if (callee.name !== 'require')
        return null;
    const arg = node.arguments[0];
    return getStringLiteralValue(arg);
}
/**
 * Detects `app.use('/prefix', router)` mount points in a source file.
 *
 * A mount point is an `app.use()` (or `router.use()`) call where:
 *   - The first argument is a StringLiteral (the mount prefix)
 *   - The prefix is NOT just '/' (that's a global middleware, not a mount)
 *   - The second argument is a router variable (Identifier) or a
 *     `require('./path')` call
 *
 * Mount points are returned as MountPoint[] so the scanner can prepend the
 * prefix to routes defined in the mounted router file.
 *
 *   app.use('/api/v1', userRouter)              → { prefix: '/api/v1', target: 'userRouter' }
 *   app.use('/api/v1', require('./routes/users')) → { prefix: '/api/v1', target: './routes/users' }
 *   app.use('/', globalMiddleware)              → SKIPPED (prefix is '/')
 *
 * VARIABLE NAME RESOLUTION: When the target is a variable name (e.g.
 * `userRouter`), we look for `const userRouter = require('./path')`
 * declarations in the SAME file. If found, we resolve the variable to its
 * require path so `applyMountPrefixes` can map it to an actual file.
 */
function detectMountPoints(fileContent, filePath) {
    let ast;
    try {
        ast = (0, parser_1.parse)(fileContent, {
            sourceType: 'module',
            errorRecovery: true,
            plugins: [
                'typescript',
                'jsx',
                'decorators-legacy',
                'classProperties',
                'optionalChaining',
                'nullishCoalescingOperator',
            ],
        });
    }
    catch {
        return [];
    }
    // First pass: build a map of variable name → require path by scanning
    // `const varName = require('./path')` declarations.
    const varToRequire = new Map();
    traverse(ast, {
        VariableDeclarator(p) {
            const node = p.node;
            const id = node.id;
            if (!id || id.type !== 'Identifier')
                return;
            const varName = id.name;
            const requirePath = getRequirePath(node.init);
            if (requirePath) {
                varToRequire.set(varName, requirePath);
            }
        },
    });
    const mountPoints = [];
    traverse(ast, {
        CallExpression(p) {
            const node = p.node;
            if (!isMemberCall(node))
                return;
            const methodName = node.callee.property.name;
            if (methodName !== 'use')
                return;
            const firstArg = node.arguments[0];
            const secondArg = node.arguments[1];
            const line = node.loc?.start.line ?? 0;
            const prefix = getStringLiteralValue(firstArg);
            if (!prefix)
                return;
            // Skip '/' — that's a global middleware mount, not a router mount.
            if (prefix === '/')
                return;
            // The second argument tells us WHICH router is being mounted.
            // It can be an Identifier (variable name) or a require() call.
            const targetName = getIdentifierName(secondArg);
            const requirePath = getRequirePath(secondArg);
            // If it's a variable name, try to resolve it to a require path
            // via the varToRequire map built in the first pass.
            let resolvedTarget = requirePath ?? undefined;
            if (!resolvedTarget && targetName) {
                resolvedTarget = varToRequire.get(targetName) ?? targetName;
            }
            mountPoints.push({
                prefix,
                file: filePath,
                line,
                target: resolvedTarget,
            });
        },
    });
    return mountPoints;
}
/**
 * Resolves a require path (e.g. './routes/users') to an actual file path
 * by trying common extensions. Returns the resolved path relative to the
 * mount file's directory, or null if no matching file is found.
 *
 *   requirePath: './routes/users'
 *   mountFileDir: '/project/src'
 *   → tries '/project/src/routes/users.js', '.ts', '/index.js', '/index.ts'
 *   → returns 'routes/users.js' (relative) if found
 */
function resolveRequirePath(requirePath, mountFileDir, allFiles) {
    // Build the set of candidate absolute paths to try.
    const base = path.resolve(mountFileDir, requirePath);
    const candidates = [
        `${base}.js`,
        `${base}.ts`,
        `${base}.jsx`,
        `${base}.tsx`,
        path.join(base, 'index.js'),
        path.join(base, 'index.ts'),
    ];
    // Build a Set of all files for O(1) lookup. allFiles are relative to the
    // scanned directory, so we normalize candidates to relative too.
    const allFilesSet = new Set(allFiles);
    for (const candidate of candidates) {
        // Check both absolute and relative forms.
        if (allFilesSet.has(candidate))
            return path.relative(mountFileDir, candidate);
        // Also check if the candidate exists relative to the mount file's parent
        // directory — the allFiles list might be relative to a different root.
    }
    // Fallback: check if any file in allFiles ends with the requirePath + ext.
    const requireBase = requirePath.replace(/^\.\//, '');
    for (const f of allFiles) {
        if (f === `${requireBase}.js` ||
            f === `${requireBase}.ts` ||
            f === `${requireBase}.jsx` ||
            f === `${requireBase}.tsx` ||
            f === path.join(requireBase, 'index.js') ||
            f === path.join(requireBase, 'index.ts')) {
            return f;
        }
    }
    return null;
}
/**
 * Applies mount prefixes to routes based on detected mount points.
 *
 * Heuristic:
 *   1. For each MountPoint with a `target` that's a require path (e.g.
 *      './routes/users'), resolve it to an actual file. All routes in that
 *      file get the prefix prepended.
 *   2. For each MountPoint with a `target` that's a variable name, we can't
 *      resolve it without full module graph analysis — skip it (best-effort).
 *   3. Never double-apply a prefix: if a route's path already starts with
 *      the prefix, leave it as-is.
 *   4. If a route file is mounted at MULTIPLE prefixes (rare), duplicate the
 *      route with each prefix.
 *
 * This is a heuristic — it won't catch every real-world mount pattern, but
 * it fixes the most common case (`app.use('/api/v1', require('./routes/x'))`)
 * which was producing 100% false positives in v0.1.0.
 */
/**
 * v1.0.1: FIX 6 — Graph-based mount prefix resolution for deep router chains.
 *
 * Replaces the old 1-level resolution with a recursive graph walk.
 *
 * Algorithm:
 *   1. Build a mount graph: Map<targetFile, Array<{prefix, sourceFile}>>
 *   2. For each route file, DFS backwards through the graph to find ALL mount
 *      chains leading to it, accumulating prefixes as we go.
 *   3. Apply the full accumulated prefix to each route.
 *   4. Cycle detection: if we revisit a file, break and warn.
 *   5. Max depth: 20 hops (safety limit).
 */
function applyMountPrefixes(routes, mountPoints, allFiles) {
    if (mountPoints.length === 0)
        return routes;
    // Build mount graph: targetFile → [{prefix, sourceFile}]
    // This maps "which files mount THIS file, and with what prefix?"
    const mountGraph = new Map();
    for (const mp of mountPoints) {
        if (!mp.target)
            continue;
        if (!mp.target.startsWith('.'))
            continue;
        const mountFileDir = path.dirname(mp.file);
        const resolvedFile = resolveRequirePath(mp.target, mountFileDir, allFiles);
        if (!resolvedFile)
            continue;
        const normalizedTarget = resolvedFile.replace(/\\/g, '/');
        const normalizedSource = mp.file.replace(/\\/g, '/');
        const entry = { prefix: mp.prefix, sourceFile: normalizedSource };
        const existing = mountGraph.get(normalizedTarget) ?? [];
        existing.push(entry);
        mountGraph.set(normalizedTarget, existing);
    }
    if (mountGraph.size === 0)
        return routes;
    /**
     * Recursively walk the mount graph backwards to find all accumulated
     * prefixes for a given file. Returns an array of prefix strings
     * (each is the FULL accumulated prefix from all ancestors).
     *
     * If a file is mounted by multiple parents (e.g. same router used in
     * two places), returns multiple prefixes.
     */
    function getAccumulatedPrefixes(filePath, visited = new Set(), depth = 0) {
        if (depth > 20) {
            // Safety limit — avoid infinite loops on pathological graphs
            return [''];
        }
        // Cycle detection
        if (visited.has(filePath)) {
            return [''];
        }
        visited.add(filePath);
        const mounters = mountGraph.get(filePath);
        if (!mounters || mounters.length === 0) {
            // This file is not mounted by anything — no prefix
            return [''];
        }
        const allPrefixes = [];
        for (const mounter of mounters) {
            // Get the parent's accumulated prefixes (recursive)
            const parentPrefixes = getAccumulatedPrefixes(mounter.sourceFile, new Set(visited), depth + 1);
            for (const parentPrefix of parentPrefixes) {
                // Combine parent prefix + this mount's prefix
                const normalizedMountPrefix = mounter.prefix.endsWith('/')
                    ? mounter.prefix.slice(0, -1)
                    : mounter.prefix;
                const normalizedParentPrefix = parentPrefix.endsWith('/')
                    ? parentPrefix.slice(0, -1)
                    : parentPrefix;
                const combined = `${normalizedParentPrefix}${normalizedMountPrefix}`;
                allPrefixes.push(combined);
            }
        }
        return allPrefixes.length > 0 ? allPrefixes : [''];
    }
    const result = [];
    for (const route of routes) {
        const prefixes = getAccumulatedPrefixes(route.file);
        if (prefixes.length === 0 || (prefixes.length === 1 && prefixes[0] === '')) {
            // No mount prefix applies — keep the route as-is.
            result.push(route);
            continue;
        }
        for (const prefix of prefixes) {
            if (!prefix) {
                // Empty prefix = file is reachable without a mount (root-level)
                result.push(route);
                continue;
            }
            // Never double-apply: if the route path already starts with the prefix
            const normalizedPrefix = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
            if (route.path.startsWith(normalizedPrefix + '/') || route.path === normalizedPrefix) {
                result.push(route);
                continue;
            }
            // Prepend the prefix.
            const p = normalizedPrefix;
            const r = route.path.startsWith('/') ? route.path : `/${route.path}`;
            result.push({
                ...route,
                path: `${p}${r}`,
            });
        }
    }
    return result;
}
/**
 * Recursively scan a directory for Express.js route definitions.
 *
 * Pipeline:
 *   A. Discover all .js / .ts files (excluding ignore segments, test files,
 *      spec files, and __tests__ directories).
 *   B. Parse each file with @babel/parser (errorRecovery enabled so one bad
 *      file doesn't crash the scan).
 *   C. Walk each AST with @babel/traverse, extracting route definitions.
 *      For each route, run `detectAuthInRoute` against the file content +
 *      `authPatterns` to set `route.hasAuth`.
 *   D. Detect `app.use('/prefix', router)` mount points in every file.
 *   E. Apply mount prefixes to routes whose source file is mounted.
 *   F. Deduplicate by (method, path, file) — keep first occurrence.
 *      Dedup runs AFTER prefix application so prefixed routes dedup correctly.
 *   G. Sort by file (alphabetical) then line (ascending).
 */
async function scanExpress(dir, ignore, authPatterns = [], concurrency = parallel_1.DEFAULT_CONCURRENCY) {
    const absDir = path.resolve(dir);
    const allRoutes = [];
    const allMountPoints = [];
    let allAbsFiles;
    try {
        allAbsFiles = await glob('**/*.{js,ts}', {
            cwd: absDir,
            absolute: true,
            dot: false,
            nodir: true,
        });
    }
    catch {
        logger_1.logger.warn(`Could not scan directory: ${absDir}`);
        return [];
    }
    // Build the list of relative file paths (for mount prefix resolution).
    const allRelFiles = allAbsFiles
        .filter((abs) => !shouldExcludeFile(abs, ignore))
        .map((abs) => path.relative(absDir, abs).replace(/\\/g, '/'));
    // v0.7.0: Parallel file reads (preserves input order for deterministic output)
    const filesToRead = allAbsFiles.filter((abs) => !shouldExcludeFile(abs, ignore));
    const readResults = await (0, parallel_1.readFilesParallel)(filesToRead, concurrency);
    for (const { absPath, content } of readResults) {
        if (content === null)
            continue;
        const relPath = path.relative(absDir, absPath).replace(/\\/g, '/');
        // Extract routes from this file.
        const routes = await parseRoutesFromCode(content, relPath, authPatterns);
        allRoutes.push(...routes);
        // Detect mount points in this file (app.use('/prefix', require(...))).
        const mountPoints = detectMountPoints(content, relPath);
        allMountPoints.push(...mountPoints);
    }
    // Apply mount prefixes to routes whose source file is mounted.
    const prefixedRoutes = applyMountPrefixes(allRoutes, allMountPoints, allRelFiles);
    const deduped = dedupRoutes(prefixedRoutes);
    deduped.sort((a, b) => {
        if (a.file !== b.file)
            return a.file < b.file ? -1 : 1;
        return a.line - b.line;
    });
    return deduped;
}
exports.default = scanExpress;
//# sourceMappingURL=express.js.map