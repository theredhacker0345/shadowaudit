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
exports.parseRoutesFromPython = parseRoutesFromPython;
exports.detectFastAPIMountPoints = detectFastAPIMountPoints;
exports.scanFastAPI = scanFastAPI;
const glob_1 = __importDefault(require("glob"));
const path = __importStar(require("path"));
const logger_1 = require("../utils/logger");
const parallel_1 = require("./utils/parallel");
const auth_context_1 = require("../utils/auth-context");
// glob v8 exposes a callback-style API; promisify it manually so we get a
// clean Promise<string[]> without depending on @types/glob. (Same pattern
// as src/scanners/express.ts.)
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
    'options',
    'head',
]);
/**
 * Hardcoded FastAPI auth patterns — ALWAYS checked regardless of the user's
 * `authPatterns` config. These cover the most common FastAPI auth idioms:
 *
 *   - `Depends(get_current_user)`     — dependency injection (most common)
 *   - `Security(get_current_user)`    — security scopes
 *   - `oauth2_scheme`                 — OAuth2 password flow
 *   - `HTTPBearer` / `HTTPBasic`      — HTTP auth schemes
 *   - `APIKeyHeader` / `APIKeyQuery`  — API key auth
 *   - `login_required` / `jwt_required` — decorator-style auth (Flask-Login
 *     and Flask-JWT patterns, sometimes ported to FastAPI)
 */
const HARDCODED_PATTERNS = [
    'Depends(',
    'Security(',
    'oauth2_scheme',
    'get_current_user',
    'verify_token',
    'HTTPBearer',
    'HTTPBasic',
    'APIKeyHeader',
    'APIKeyQuery',
    'require_auth',
    'login_required',
    'jwt_required',
    'current_user',
];
/**
 * How many lines AFTER the decorator to scan for auth. FastAPI function
 * signatures routinely span 5-10 lines when they have typed parameters with
 * `Depends()` defaults, so 10 lines catches the full signature in virtually
 * all real-world code.
 */
const AUTH_WINDOW_BELOW = 10;
/**
 * Matches a FastAPI route decorator line.
 *
 *   @app.get('/users')
 *   @router.post("/products/{id}")
 *   @api.put("/items")
 *
 * Capture groups:
 *   1 — leading whitespace (ignored)
 *   2 — object name (app, router, api, anything)
 *   3 — HTTP method (lowercased)
 *   4 — path string (single or double quoted)
 *
 * The regex is case-insensitive on the HTTP method so `@app.GET('/x')` also
 * matches (non-idiomatic but legal Python).
 */
const DECORATOR_REGEX = /^(\s*)@(\w+)\.(get|post|put|delete|patch|options|head)\s*\(\s*['"](.*?)['"]/i;
/**
 * v0.5.0: Matches FastAPI's `@app.api_route('/path', methods=['GET', 'POST'])`
 * multi-method decorator.
 *
 * Capture groups:
 *   1 — leading whitespace (ignored)
 *   2 — object name (app, router, api, anything)
 *   3 — path string (single or double quoted)
 *
 * The methods array is extracted separately by extractMethodsFromArray().
 */
const API_ROUTE_REGEX = /^(\s*)@(\w+)\.api_route\s*\(\s*['"](.*?)['"]/i;
/**
 * Extracts HTTP methods from a `methods=['GET', 'POST']` parameter.
 * Returns an array of uppercase method strings, or null if no methods= found.
 */
function extractMethodsFromArray(line) {
    const methodsMatch = line.match(/methods\s*=\s*\[([^\]]+)\]/);
    if (!methodsMatch)
        return null;
    const methodsStr = methodsMatch[1];
    const methods = [];
    const methodRegex = /['"](\w+)['"]/g;
    let m;
    while ((m = methodRegex.exec(methodsStr)) !== null) {
        methods.push(m[1].toUpperCase());
    }
    return methods.length > 0 ? methods : null;
}
/**
 * Detects auth in a FastAPI route by scanning the decorator line itself
 * plus up to 10 lines below (the function signature where `Depends()`,
 * `Security()`, and typed parameters with auth defaults live).
 *
 * IMPORTANT: sibling decorator lines (other `@app.get(...)` /
 * `@router.post(...)` declarations) are STRIPPED from the window before
 * pattern matching. Otherwise auth middleware used by a SIBLING route
 * (e.g. `Depends(get_current_user)` on the next route down) would leak
 * into the current route's auth check and produce false positives.
 *
 * Returns true on the first pattern match (user-configured OR hardcoded).
 */
function detectPythonAuth(lines, decoratorLine, authPatterns) {
    // decoratorLine is 1-indexed; convert to 0-indexed array access.
    const startIdx = decoratorLine - 1;
    const endIdx = Math.min(lines.length - 1, startIdx + AUTH_WINDOW_BELOW);
    // Build the window text, stripping sibling decorator lines to prevent
    // auth leakage between adjacent route definitions.
    const kept = [];
    for (let i = startIdx; i <= endIdx; i++) {
        const line = lines[i] ?? '';
        // The first line (i === startIdx) is THIS route's decorator — keep it
        // (it may contain inline `dependencies=[Depends(...)]`). Subsequent
        // decorator lines belong to sibling routes — strip them.
        //
        // v0.5.1: Fix BUG 3 — also check API_ROUTE_REGEX so @app.api_route()
        // siblings don't leak Depends() into the current route's auth window.
        if (i !== startIdx &&
            (DECORATOR_REGEX.test(line) || API_ROUTE_REGEX.test(line))) {
            // Once we hit a sibling decorator, stop scanning — everything after
            // belongs to the sibling's function, not this route.
            break;
        }
        kept.push(line);
    }
    const windowText = kept.join('\n');
    // User-configured patterns first (cheap, often fewer than hardcoded).
    for (const p of authPatterns) {
        if (p && windowText.includes(p))
            return true;
    }
    // Then hardcoded FastAPI patterns.
    for (const p of HARDCODED_PATTERNS) {
        if (windowText.includes(p))
            return true;
    }
    return false;
}
/**
 * Parse a Python source string and return the FastAPI routes detected in it.
 *
 * Performs route detection (regex) and auth detection (window scan) only —
 * no file discovery, no deduplication, no sorting. Exposed for unit testing
 * so the regex and auth logic can be verified without writing fixtures to
 * disk.
 *
 * @param code       Raw Python source text
 * @param filename   Relative path (for the Route.file field)
 * @param authPatterns  User-configured auth patterns (merged with hardcoded)
 */
async function parseRoutesFromPython(code, filename, authPatterns) {
    const lines = code.split('\n');
    const routes = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // v0.5.0: Check for api_route decorator first (multi-method)
        const apiRouteMatch = line.match(API_ROUTE_REGEX);
        if (apiRouteMatch) {
            const routePath = apiRouteMatch[3];
            const lineNum = i + 1;
            const hasAuth = detectPythonAuth(lines, lineNum, authPatterns);
            // v1.7.0: Advanced auth context detection (best-effort).
            const fileContent = lines.join('\n');
            const envOnly = !hasAuth && (0, auth_context_1.isEnvOnlyRoute)(fileContent, lineNum);
            const controllerAuth = !hasAuth && !envOnly && (0, auth_context_1.hasControllerAuth)(fileContent, lineNum);
            const upstreamAuth = !hasAuth && !envOnly && !controllerAuth &&
                (0, auth_context_1.hasUpstreamAuth)(fileContent, lineNum);
            // Extract methods from the methods=['GET', 'POST'] parameter
            const methods = extractMethodsFromArray(line);
            if (methods && methods.length > 0) {
                for (const method of methods) {
                    if (!HTTP_METHODS.has(method.toLowerCase()))
                        continue;
                    routes.push({
                        method,
                        path: routePath,
                        file: filename,
                        line: lineNum,
                        hasAuth,
                        envOnly,
                        controllerAuth,
                        upstreamAuth,
                    });
                }
            }
            else {
                // No methods= specified — FastAPI defaults to GET
                routes.push({
                    method: 'GET',
                    path: routePath,
                    file: filename,
                    line: lineNum,
                    hasAuth,
                    envOnly,
                    controllerAuth,
                    upstreamAuth,
                });
            }
            continue;
        }
        // Standard single-method decorator: @app.get('/path'), @router.post('/path')
        const match = line.match(DECORATOR_REGEX);
        if (!match)
            continue;
        const method = match[3].toUpperCase();
        const routePath = match[4];
        // Defensive: skip if method somehow isn't a real HTTP method.
        if (!HTTP_METHODS.has(method.toLowerCase()))
            continue;
        const lineNum = i + 1; // 1-indexed for the Route.line field
        const hasAuth = detectPythonAuth(lines, lineNum, authPatterns);
        // v1.7.0: Advanced auth context detection (best-effort).
        const fileContent2 = lines.join('\n');
        const envOnly2 = !hasAuth && (0, auth_context_1.isEnvOnlyRoute)(fileContent2, lineNum);
        const controllerAuth2 = !hasAuth && !envOnly2 && (0, auth_context_1.hasControllerAuth)(fileContent2, lineNum);
        const upstreamAuth2 = !hasAuth && !envOnly2 && !controllerAuth2 &&
            (0, auth_context_1.hasUpstreamAuth)(fileContent2, lineNum);
        routes.push({
            method,
            path: routePath,
            file: filename,
            line: lineNum,
            hasAuth,
            envOnly: envOnly2,
            controllerAuth: controllerAuth2,
            upstreamAuth: upstreamAuth2,
        });
    }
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
    // Exclude files inside test/ or tests/ directories.
    if (segments.includes('test') || segments.includes('tests'))
        return true;
    if (segments.includes('__tests__'))
        return true;
    // Exclude Python test files (pytest convention):
    //   test_*.py and *_test.py
    const basename = path.basename(absPath);
    if (basename.startsWith('test_') && basename.endsWith('.py'))
        return true;
    if (basename.endsWith('_test.py'))
        return true;
    return false;
}
/**
 * Matches `app.include_router(router, prefix='/api/v1')` calls.
 *
 * Capture groups:
 *   1 — router variable name
 *   2 — prefix string (single or double quoted)
 */
const INCLUDE_ROUTER_REGEX = /\bapp\.include_router\s*\(\s*(\w+)\s*,\s*prefix\s*=\s*['"](.*?)['"]/;
/**
 * Matches `router = APIRouter(prefix='/api/v1')` assignments.
 *
 * Capture groups:
 *   1 — variable name (e.g. 'router', 'user_router')
 *   2 — prefix string (single or double quoted), or undefined if no prefix
 */
const APIROUTER_PREFIX_REGEX = /\b(\w+)\s*=\s*APIRouter\s*\(\s*(?:.*?prefix\s*=\s*['"](.*?)['"])?/;
/**
 * Matches `from .module import name` and `from .module import name as alias`.
 *
 * Capture groups:
 *   1 — module path (e.g. '.routes.users', 'app.routers.users')
 *   2 — original name (e.g. 'router')
 *   3 — alias name (optional, e.g. 'user_router')
 */
const IMPORT_REGEX = /\bfrom\s+([\w.]+)\s+import\s+(\w+)(?:\s+as\s+(\w+))?/;
/**
 * Detects `app.include_router(router, prefix='/api/v1')` mount points in a
 * FastAPI source file.
 */
function detectFastAPIMountPoints(fileContent, filePath) {
    const lines = fileContent.split('\n');
    const mountPoints = [];
    for (let i = 0; i < lines.length; i++) {
        const match = lines[i].match(INCLUDE_ROUTER_REGEX);
        if (!match)
            continue;
        const routerVar = match[1];
        const prefix = match[2];
        if (prefix === '/')
            continue;
        mountPoints.push({
            prefix,
            file: filePath,
            line: i + 1,
            target: routerVar,
        });
    }
    return mountPoints;
}
/**
 * Detects `router = APIRouter(prefix='/api/v1')` assignments in a file.
 * Returns the variable name and optional constructor prefix.
 */
function detectRouterAssignments(fileContent, filePath) {
    const lines = fileContent.split('\n');
    const assignments = [];
    for (const line of lines) {
        const match = line.match(APIROUTER_PREFIX_REGEX);
        if (!match)
            continue;
        assignments.push({
            file: filePath,
            varName: match[1],
            prefix: match[2], // undefined if no prefix in constructor
        });
    }
    return assignments;
}
/**
 * Parses Python import statements from a file.
 * Returns a map: localName → { modulePath, originalName }
 */
function detectImports(fileContent) {
    const imports = new Map();
    const lines = fileContent.split('\n');
    for (const line of lines) {
        const match = line.match(IMPORT_REGEX);
        if (!match)
            continue;
        const modulePath = match[1];
        const originalName = match[2];
        const aliasName = match[3] || originalName;
        imports.set(aliasName, { modulePath, originalName });
    }
    return imports;
}
/**
 * Resolves a Python module path (e.g. '.routes.users' or 'app.routers.users')
 * to an actual file path by trying common patterns.
 *
 *   '.routes.users' → 'routes/users.py' or 'routes/users/__init__.py'
 *   'app.routers.users' → 'app/routers/users.py'
 */
function resolvePythonModule(modulePath, allFiles) {
    // Normalize: strip leading dots, convert dots to slashes
    const normalized = modulePath.replace(/^\.+/, '').replace(/\./g, '/');
    // Try direct file match
    const candidates = [
        `${normalized}.py`,
        `${normalized}/__init__.py`,
    ];
    for (const candidate of candidates) {
        if (allFiles.includes(candidate))
            return candidate;
    }
    return null;
}
/**
 * Applies mount prefixes to FastAPI routes based on detected include_router
 * mount points and APIRouter assignments.
 *
 * v0.3.1: Implements full prefix reconciliation for FastAPI:
 *   1. `app.include_router(router, prefix='/api')` — resolves the router
 *      variable to its source file via import tracking, then prepends the
 *      prefix to all routes in that file that use the same router variable.
 *   2. `router = APIRouter(prefix='/api')` — applies the constructor prefix
 *      to all routes using that router variable in the same file.
 *
 * Never double-applies a prefix (checks if route path already starts with it).
 */
function applyFastAPIMountPrefixes(routes, mountPoints, routerAssignments, importsPerFile, allFiles) {
    if (mountPoints.length === 0 && routerAssignments.length === 0)
        return routes;
    // Build a map: (file, routerVarName) → list of prefixes to apply
    const fileVarToPrefixes = new Map();
    // Process include_router mount points
    for (const mp of mountPoints) {
        if (!mp.target)
            continue;
        // Check if the router var is imported in the mount point's file
        const fileImports = importsPerFile.get(mp.file);
        let sourceFile = null;
        let sourceVarName = mp.target;
        if (fileImports && fileImports.has(mp.target)) {
            const importInfo = fileImports.get(mp.target);
            // Resolve the module path to a file
            sourceFile = resolvePythonModule(importInfo.modulePath, allFiles);
            sourceVarName = importInfo.originalName;
        }
        else {
            // The router var is defined locally in the same file
            sourceFile = mp.file;
        }
        if (!sourceFile)
            continue;
        const key = `${sourceFile}::${sourceVarName}`;
        const existing = fileVarToPrefixes.get(key) ?? [];
        if (!existing.includes(mp.prefix)) {
            existing.push(mp.prefix);
        }
        fileVarToPrefixes.set(key, existing);
    }
    // Process APIRouter constructor prefixes
    for (const ra of routerAssignments) {
        if (!ra.prefix || ra.prefix === '/')
            continue;
        const key = `${ra.file}::${ra.varName}`;
        const existing = fileVarToPrefixes.get(key) ?? [];
        if (!existing.includes(ra.prefix)) {
            existing.push(ra.prefix);
        }
        fileVarToPrefixes.set(key, existing);
    }
    if (fileVarToPrefixes.size === 0)
        return routes;
    // Apply prefixes to routes
    const result = [];
    for (const route of routes) {
        // We need to know which router variable was used for this route.
        // The DECORATOR_REGEX captured the object name, but we didn't store it
        // on the Route object. We can re-derive it by checking which router
        // variables are assigned in this file.
        const fileAssignments = routerAssignments.filter((ra) => ra.file === route.file);
        let prefixApplied = false;
        for (const ra of fileAssignments) {
            const key = `${route.file}::${ra.varName}`;
            const prefixes = fileVarToPrefixes.get(key);
            if (!prefixes)
                continue;
            for (const prefix of prefixes) {
                const normalizedPrefix = prefix.endsWith('/')
                    ? prefix.slice(0, -1)
                    : prefix;
                if (route.path.startsWith(normalizedPrefix + '/') ||
                    route.path === normalizedPrefix) {
                    // Already has prefix — don't double-apply
                    result.push(route);
                    prefixApplied = true;
                    break;
                }
                const p = normalizedPrefix;
                const r = route.path.startsWith('/')
                    ? route.path
                    : `/${route.path}`;
                result.push({ ...route, path: `${p}${r}` });
                prefixApplied = true;
            }
            if (prefixApplied)
                break;
        }
        if (!prefixApplied) {
            result.push(route);
        }
    }
    return result;
}
/**
 * Recursively scan a directory for FastAPI route definitions.
 *
 * Pipeline:
 *   A. Discover all .py files (excluding ignore segments, test files,
 *      test/ and tests/ directories).
 *   B. For each file, regex-scan line-by-line for `@obj.method('/path')`
 *      decorator patterns.
 *   C. For each route, scan the decorator line + 10 lines below for auth
 *      patterns (Depends(), Security(), etc.).
 *   D. Detect `app.include_router(router, prefix='/api')` mount points AND
 *      `router = APIRouter(prefix='/api')` constructor prefixes.
 *   E. Apply mount prefixes to routes via import tracking + module resolution.
 *   F. Deduplicate by (method, path, file) — keep first occurrence.
 *   G. Sort by file (alphabetical) then line (ascending).
 *
 * v0.3.1: Full prefix reconciliation for FastAPI:
 *   - `app.include_router(router, prefix='/api')` prefixes are applied
 *   - `router = APIRouter(prefix='/api')` constructor prefixes are applied
 *   - Cross-file import resolution (`from .routes import router`) is supported
 */
async function scanFastAPI(dir, ignore, authPatterns, concurrency = parallel_1.DEFAULT_CONCURRENCY) {
    const absDir = path.resolve(dir);
    const allRoutes = [];
    const allMountPoints = [];
    const allRouterAssignments = [];
    const importsPerFile = new Map();
    let allAbsFiles;
    try {
        allAbsFiles = await glob('**/*.py', {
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
    // Build the list of relative file paths (for module resolution)
    const allRelFiles = allAbsFiles
        .filter((abs) => !shouldExcludeFile(abs, ignore))
        .map((abs) => path.relative(absDir, abs).replace(/\\/g, '/'));
    // Filter out excluded files BEFORE reading to avoid wasted I/O
    const filesToRead = allAbsFiles.filter((abs) => !shouldExcludeFile(abs, ignore));
    // v0.7.0: Parallel file reads (preserves input order for deterministic output)
    const readResults = await (0, parallel_1.readFilesParallel)(filesToRead, concurrency);
    for (const { absPath, content } of readResults) {
        if (content === null)
            continue;
        const relPath = path.relative(absDir, absPath).replace(/\\/g, '/');
        // Extract routes
        const routes = await parseRoutesFromPython(content, relPath, authPatterns);
        allRoutes.push(...routes);
        // Detect mount points and router assignments
        const mountPoints = detectFastAPIMountPoints(content, relPath);
        allMountPoints.push(...mountPoints);
        const routerAssignments = detectRouterAssignments(content, relPath);
        allRouterAssignments.push(...routerAssignments);
        // Detect imports for cross-file resolution
        const imports = detectImports(content);
        importsPerFile.set(relPath, imports);
    }
    // Apply mount prefixes (v0.3.1)
    const prefixedRoutes = applyFastAPIMountPrefixes(allRoutes, allMountPoints, allRouterAssignments, importsPerFile, allRelFiles);
    const deduped = dedupRoutes(prefixedRoutes);
    deduped.sort((a, b) => {
        if (a.file !== b.file)
            return a.file < b.file ? -1 : 1;
        return a.line - b.line;
    });
    return deduped;
}
exports.default = scanFastAPI;
//# sourceMappingURL=fastapi.js.map