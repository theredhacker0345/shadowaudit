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
exports.extractCBVRoutes = extractCBVRoutes;
exports.parseRoutesFromDjangoFile = parseRoutesFromDjangoFile;
exports.scanDjango = scanDjango;
const glob_1 = __importDefault(require("glob"));
const path = __importStar(require("path"));
const logger_1 = require("../utils/logger");
const parallel_1 = require("./utils/parallel");
// glob v8 exposes a callback-style API; promisify it manually.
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
/**
 * Hardcoded Django auth patterns — ALWAYS checked regardless of the user's
 * `authPatterns` config. Covers Django decorator-based auth, DRF permission
 * classes, and DRF authentication classes.
 */
const HARDCODED_PATTERNS = [
    '@login_required',
    '@permission_required',
    'IsAuthenticated',
    'IsAdminUser',
    'TokenAuthentication',
    'SessionAuthentication',
    'permission_classes',
    'authentication_classes',
    'LoginRequiredMixin',
    'PermissionRequiredMixin',
    'jwt_required',
    'requires_auth',
];
/**
 * How many lines to scan around a path() call for auth context.
 * Django auth is typically declared on the VIEW (decorators on functions,
 * class attributes like `permission_classes`), not on the URL pattern itself.
 * So we scan a wide window — the path() line plus 20 lines above (for
 * decorators on view functions defined just before the urlpatterns list) and
 * 15 lines below (for class-based view definitions).
 */
const AUTH_WINDOW_ABOVE = 20;
const AUTH_WINDOW_BELOW = 15;
/**
 * Matches Django `path()` and `re_path()` / `url()` calls.
 *
 *   path('users/', views.UserList)
 *   path('users/<int:pk>/', views.UserDetail.as_view())
 *   re_path(r'^api/items/$', views.ItemList)
 *   url(r'^api/products/$', views.ProductList)
 *
 * Capture groups:
 *   1 — function name (path, re_path, url)
 *   2 — the path string (single or double quoted, may have r prefix for raw)
 *   3 — the view reference (everything up to the closing paren or comma)
 *
 * The regex is permissive on the view reference because it can be:
 *   views.UserList
 *   views.UserDetail.as_view()
 *   SecureView.as_view()
 *   include('myapp.urls')
 */
const PATH_CALL_REGEX = /\b(?:path|re_path|url)\s*\(\s*(?:r)?['"]([^'"]+)['"]\s*,\s*(include|[\w.]+)/;
/**
 * Converts Django path parameter syntax to OpenAPI `{param}` syntax.
 *
 *   users/<int:pk>/     →  users/{pk}/
 *   users/<str:name>/   →  users/{name}/
 *   users/<slug:slug>/  →  users/{slug}/
 *   users/<uuid:id>/    →  users/{id}/
 *   users/<path:rest>/  →  users/{rest}/
 *   users/<pk>/         →  users/{pk}/
 *
 * Also handles multiple params in one path.
 */
function convertDjangoParams(djangoPath) {
    return djangoPath.replace(/<(\w+:)?(\w+)>/g, (_match, _type, name) => {
        return `{${name}}`;
    });
}
/**
 * Strips regex anchors from a re_path() pattern and converts it to a
 * path-like string.
 *
 *   ^api/items/$  →  api/items/
 *   ^api/items$   →  api/items
 *   api/items/    →  api/items/  (no anchors, unchanged)
 */
function stripRegexAnchors(regexPath) {
    return regexPath.replace(/^\^/, '').replace(/\$$/, '');
}
/**
 * Normalizes a Django path to start with a leading slash.
 *
 *   users/          →  /users/
 *   /users/         →  /users/  (already has slash)
 *   api/users/{pk}/ →  /api/users/{pk}/
 */
function ensureLeadingSlash(p) {
    return p.startsWith('/') ? p : `/${p}`;
}
/**
 * Detects auth in a Django route by scanning a wide window around the
 * path() call AND cross-referencing the view file (views.py) for auth
 * decorators and permission_classes.
 *
 * v0.3.1: Added cross-file auth detection. When a route references
 * `views.ViewName`, we look up the view function/class in the corresponding
 * views.py file and check for auth patterns there.
 *
 * Returns true on the first pattern match (user-configured OR hardcoded).
 */
function detectDjangoAuth(lines, pathLineIdx, authPatterns, fullContent, viewRef, viewFileContent) {
    // Window around the path() call.
    const startIdx = Math.max(0, pathLineIdx - AUTH_WINDOW_ABOVE);
    const endIdx = Math.min(lines.length - 1, pathLineIdx + AUTH_WINDOW_BELOW);
    // v0.6.1: Fix BUG 2 — strip class body lines from the window to prevent
    // CBV permission_classes/authentication_classes from leaking into FBV
    // route auth detection. Class bodies are indented and contain
    // permission_classes, authentication_classes, def get, etc. that are
    // unrelated to the FBV route being checked.
    const windowLines = [];
    let inClassBody = false;
    for (let i = startIdx; i <= endIdx; i++) {
        const line = lines[i] ?? '';
        // Detect class definition start
        if (/^class\s+\w+\s*\(/.test(line.trim())) {
            inClassBody = true;
            // Don't include the class definition line itself
            continue;
        }
        // Detect end of class body (unindented, non-empty line)
        if (inClassBody && line.length > 0 && !line.startsWith(' ') && !line.startsWith('\t')) {
            inClassBody = false;
        }
        if (inClassBody) {
            // Skip class body lines (they contain permission_classes etc.)
            continue;
        }
        windowLines.push(line);
    }
    const windowText = windowLines.join('\n');
    // User-configured patterns first.
    for (const p of authPatterns) {
        if (p && windowText.includes(p))
            return true;
    }
    // Then hardcoded Django patterns.
    for (const p of HARDCODED_PATTERNS) {
        if (windowText.includes(p))
            return true;
    }
    // v0.6.1: Fix BUG 2 — removed full-content fallback scan that caused
    // false positives when CBV classes (with permission_classes = [IsAuthenticated])
    // were in the same file as FBV routes (e.g. path('health/', lambda r: None)).
    // The window scan (±20/15 lines) + cross-file view scan are sufficient.
    // v0.3.1: Cross-file auth detection — check the view file (views.py)
    // for auth decorators and permission_classes on the referenced view.
    if (viewRef && viewFileContent) {
        // Extract the view name from the reference.
        // e.g. 'views.UserList' → 'UserList'
        // e.g. 'views.SecureView.as_view' → 'SecureView' (strip .as_view)
        let viewName = viewRef.split('.').pop() || viewRef;
        if (viewName === 'as_view') {
            const parts = viewRef.split('.');
            if (parts.length >= 2) {
                viewName = parts[parts.length - 2];
            }
        }
        const viewLines = viewFileContent.split('\n');
        for (let i = 0; i < viewLines.length; i++) {
            const line = viewLines[i];
            if (line.includes(`def ${viewName}`) ||
                line.includes(`class ${viewName}`)) {
                const authStart = Math.max(0, i - 5);
                const authEnd = Math.min(viewLines.length - 1, i + 15);
                const viewWindowText = viewLines.slice(authStart, authEnd + 1).join('\n');
                for (const p of authPatterns) {
                    if (p && viewWindowText.includes(p))
                        return true;
                }
                for (const p of HARDCODED_PATTERNS) {
                    if (p && viewWindowText.includes(p))
                        return true;
                }
                break;
            }
        }
    }
    return false;
}
/**
 * Generates the 6 standard DRF routes for a `router.register(prefix, ViewSet)`
 * call. DRF's DefaultRouter auto-generates:
 *
 *   GET    /{prefix}/          — list
 *   POST   /{prefix}/          — create
 *   GET    /{prefix}/{pk}/     — retrieve
 *   PUT    /{prefix}/{pk}/     — update
 *   PATCH  /{prefix}/{pk}/     — partial_update
 *   DELETE /{prefix}/{pk}/     — destroy
 *
 * The prefix is the first argument to router.register(), with the leading
 * `r` (raw string prefix) stripped if present.
 */
function generateViewSetRoutes(prefix, filename, line, hasAuth) {
    // Strip raw-string prefix (r'...' or r"...")
    const cleanPrefix = prefix.replace(/^r['"]/, '').replace(/['"]$/, '');
    const normalizedPrefix = ensureLeadingSlash(cleanPrefix);
    return [
        { method: 'GET', path: `${normalizedPrefix}/`, file: filename, line, hasAuth },
        { method: 'POST', path: `${normalizedPrefix}/`, file: filename, line, hasAuth },
        { method: 'GET', path: `${normalizedPrefix}/{pk}/`, file: filename, line, hasAuth },
        { method: 'PUT', path: `${normalizedPrefix}/{pk}/`, file: filename, line, hasAuth },
        { method: 'PATCH', path: `${normalizedPrefix}/{pk}/`, file: filename, line, hasAuth },
        { method: 'DELETE', path: `${normalizedPrefix}/{pk}/`, file: filename, line, hasAuth },
    ];
}
/**
 * Matches `router.register(r'prefix', ViewSet)` calls.
 *
 * Capture groups:
 *   1 — the prefix string (with optional r prefix)
 *   2 — the ViewSet name
 */
const ROUTER_REGISTER_REGEX = /\brouter\.register\s*\(\s*(r['"][^'"]+['"])\s*,\s*(\w+)/;
// ─── v0.6.0: Class-Based View detection ──────────────────────────────
/**
 * DRF generic view base classes and the HTTP methods they support.
 * Used to infer methods from class inheritance without inspecting method defs.
 */
const GENERIC_VIEW_METHODS = {
    'ListAPIView': ['GET'],
    'CreateAPIView': ['POST'],
    'ListCreateAPIView': ['GET', 'POST'],
    'RetrieveAPIView': ['GET'],
    'UpdateAPIView': ['PUT', 'PATCH'],
    'DestroyAPIView': ['DELETE'],
    'RetrieveUpdateAPIView': ['GET', 'PUT', 'PATCH'],
    'RetrieveDestroyAPIView': ['GET', 'DELETE'],
    'RetrieveUpdateDestroyAPIView': ['GET', 'PUT', 'PATCH', 'DELETE'],
};
/**
 * Matches `class Name(BaseClass1, BaseClass2):` definitions.
 * Captures: class name and comma-separated base classes.
 */
const CLASS_DEF_REGEX = /^class\s+(\w+)\s*\(([^)]+)\)\s*:/;
/**
 * Matches `def get(self`, `def post(self`, etc. inside class bodies.
 */
const METHOD_DEF_REGEX = /^\s+def\s+(get|post|put|patch|delete|head|options)\s*\(/i;
/**
 * Matches `ViewName.as_view` (with or without parens) — extracts the view class name.
 * The PATH_CALL_REGEX captures up to `[\w.]+` which includes the `.as_view` part.
 */
const AS_VIEW_REGEX = /\b(\w+)\.as_view/;
/**
 * Matches `permission_classes = [...]` or `permission_classes = (...)`
 */
const PERMISSION_CLASSES_REGEX = /permission_classes\s*=\s*[\[\(]([^\]\)]*)[\]\)]/;
/**
 * Matches `authentication_classes = [...]` or `authentication_classes = (...)`
 */
const AUTH_CLASSES_REGEX = /authentication_classes\s*=\s*[\[\(]([^\]\)]*)[\]\)]/;
/**
 * Detects auth on a class-based view by scanning the class body.
 * Checks for:
 *   - permission_classes = [IsAuthenticated, ...] → hasAuth true
 *   - permission_classes = [AllowAny] → hasAuth false
 *   - authentication_classes = [...] → hasAuth true
 *   - No permission_classes → hasAuth false
 */
function detectCBVAuth(classBody) {
    const bodyText = classBody.join('\n');
    // Check authentication_classes — if present, auth is required
    if (AUTH_CLASSES_REGEX.test(bodyText)) {
        return true;
    }
    // Check permission_classes
    const permMatch = bodyText.match(PERMISSION_CLASSES_REGEX);
    if (permMatch) {
        const perms = permMatch[1];
        // AllowAny = no auth required
        if (perms.includes('AllowAny')) {
            return false;
        }
        // Any other permission class = auth required
        if (perms.trim().length > 0) {
            return true;
        }
    }
    // No permission_classes → default Django behavior (no auth)
    return false;
}
/**
 * Extracts HTTP methods from a class body by looking for method definitions
 * (def get, def post, etc.). Falls back to generic view inheritance.
 */
function extractCBVMethods(className, baseClasses, classBody) {
    // First: check if any base class is a known DRF generic view
    for (const base of baseClasses.split(',').map(s => s.trim())) {
        const baseName = base.split('.').pop() || base;
        if (GENERIC_VIEW_METHODS[baseName]) {
            return GENERIC_VIEW_METHODS[baseName];
        }
    }
    // Second: look for explicit method definitions in the class body
    const methods = [];
    for (const line of classBody) {
        const match = line.match(METHOD_DEF_REGEX);
        if (match) {
            methods.push(match[1].toUpperCase());
        }
    }
    // If no methods found and class extends ModelViewSet/ViewSet, generate all 6
    const baseClassesUpper = baseClasses.toLowerCase();
    if (baseClassesUpper.includes('modelviewset') ||
        baseClassesUpper.includes('viewset')) {
        return ['GET', 'POST', 'GET', 'PUT', 'PATCH', 'DELETE'];
    }
    // If methods found, return them. If not, default to GET (Django path() default)
    return methods.length > 0 ? methods : ['GET'];
}
/**
 * v0.6.0: Extracts class-based view routes from a Django source file.
 *
 * Detects:
 *   - ModelViewSet via router.register() — generates 6 CRUD routes
 *   - APIView subclasses with explicit method definitions
 *   - DRF generic views (ListCreateAPIView, RetrieveUpdateDestroyAPIView, etc.)
 *
 * Limitation: Only single-file detection. Cross-file CBV detection
 * (ViewSet in views.py, registered in urls.py) requires two-pass scanning
 * and is planned for a future release.
 *
 * @param code       Raw Python source text
 * @param filename   Relative path
 * @param authPatterns  User-configured auth patterns
 * @returns Array of Route objects from class-based views
 */
function extractCBVRoutes(code, filename) {
    const lines = code.split('\n');
    const routes = [];
    // Build a map of class name → { baseClasses, body, startLine }
    const classes = new Map();
    for (let i = 0; i < lines.length; i++) {
        const match = lines[i].match(CLASS_DEF_REGEX);
        if (!match)
            continue;
        const className = match[1];
        const baseClasses = match[2];
        const body = [];
        const startLine = i + 1;
        // Collect class body (indented lines after class definition)
        for (let j = i + 1; j < lines.length; j++) {
            const bodyLine = lines[j];
            // Stop at next class def or unindented line
            if (bodyLine.length > 0 && !bodyLine.startsWith(' ') && !bodyLine.startsWith('\t')) {
                break;
            }
            if (bodyLine.match(/^class\s+/))
                break;
            body.push(bodyLine);
        }
        classes.set(className, { baseClasses, body, startLine });
    }
    // 1. ModelViewSet via router.register()
    for (let i = 0; i < lines.length; i++) {
        const match = lines[i].match(ROUTER_REGISTER_REGEX);
        if (!match)
            continue;
        const prefixRaw = match[1];
        const viewSetName = match[2];
        const line = i + 1;
        // Strip raw-string prefix
        const cleanPrefix = prefixRaw.replace(/^r['"]/, '').replace(/['"]$/, '');
        const normalizedPrefix = ensureLeadingSlash(cleanPrefix);
        // Find the ViewSet class to check auth
        const viewSet = classes.get(viewSetName);
        const hasAuth = viewSet ? detectCBVAuth(viewSet.body) : false;
        // ModelViewSet generates all 6 CRUD routes
        routes.push({ method: 'GET', path: `${normalizedPrefix}/`, file: filename, line, hasAuth }, { method: 'POST', path: `${normalizedPrefix}/`, file: filename, line, hasAuth }, { method: 'GET', path: `${normalizedPrefix}/{pk}/`, file: filename, line, hasAuth }, { method: 'PUT', path: `${normalizedPrefix}/{pk}/`, file: filename, line, hasAuth }, { method: 'PATCH', path: `${normalizedPrefix}/{pk}/`, file: filename, line, hasAuth }, { method: 'DELETE', path: `${normalizedPrefix}/{pk}/`, file: filename, line, hasAuth });
    }
    // 2. APIView / Generic views via .as_view() in path() calls
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // Check for path('url/', ViewName.as_view())
        const pathMatch = line.match(PATH_CALL_REGEX);
        if (!pathMatch)
            continue;
        const rawPath = pathMatch[1];
        const viewRef = pathMatch[2];
        if (viewRef === 'include')
            continue;
        // Check if this is a .as_view() call
        const asViewMatch = viewRef.match(AS_VIEW_REGEX);
        if (!asViewMatch)
            continue;
        const className = asViewMatch[1];
        // Process the path
        let processedPath = rawPath;
        if (rawPath.startsWith('^') || rawPath.endsWith('$')) {
            processedPath = stripRegexAnchors(rawPath);
        }
        processedPath = convertDjangoParams(processedPath);
        processedPath = ensureLeadingSlash(processedPath);
        const lineNum = i + 1;
        // Find the class and extract methods
        const cls = classes.get(className);
        if (!cls) {
            // Class not in this file (cross-file — known limitation)
            // Default to GET
            routes.push({
                method: 'GET',
                path: processedPath,
                file: filename,
                line: lineNum,
                hasAuth: false,
            });
            continue;
        }
        const methods = extractCBVMethods(className, cls.baseClasses, cls.body);
        const hasAuth = detectCBVAuth(cls.body);
        for (const method of methods) {
            routes.push({
                method,
                path: processedPath,
                file: filename,
                line: lineNum,
                hasAuth,
            });
        }
    }
    return routes;
}
/**
 * Parse a Django urls.py source string and return the routes detected in it.
 *
 * Detects:
 *   - path('url/', view)             → GET /url/ (method default GET — see note)
 *   - re_path(r'^url/$', view)       → GET /url/ (regex anchors stripped)
 *   - url(r'^url/$', view)           → GET /url/ (legacy alias for re_path)
 *   - router.register(r'prefix', VS) → 6 standard DRF routes
 *
 * Skips:
 *   - include('app.urls')            → cross-file mount, not a route
 *   - path() with non-string-literal first arg
 *
 * Django path() doesn't bind to a single HTTP method — the view function
 * (or class-based view) handles all methods. Without inspecting the view
 * class, we store method as 'GET' as a default. DRF ViewSets get all 6
 * standard methods. This is a known limitation — see issue #3.
 *
 * @param code       Raw Python source text
 * @param filename   Relative path (for the Route.file field)
 * @param authPatterns  User-configured auth patterns (merged with hardcoded)
 */
async function parseRoutesFromDjangoFile(code, filename, authPatterns, viewFileContent) {
    const lines = code.split('\n');
    const routes = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // v0.6.0: router.register() is now handled by extractCBVRoutes() below.
        // Skip it here to avoid duplicate routes.
        if (ROUTER_REGISTER_REGEX.test(line))
            continue;
        // Check for path() / re_path() / url() calls.
        const pathMatch = line.match(PATH_CALL_REGEX);
        if (!pathMatch)
            continue;
        const rawPath = pathMatch[1];
        const viewRef = pathMatch[2];
        // Skip include() — it's a cross-file mount, not a route.
        if (viewRef === 'include')
            continue;
        // v0.6.0: Skip .as_view() routes ONLY if the class is in the same file
        // (extractCBVRoutes handles same-file CBVs). If the class is in another
        // file (cross-file), fall through to normal path() handling with
        // cross-file auth detection via detectDjangoAuth.
        if (viewRef.includes('.as_view')) {
            // Extract class name and check if it's defined in this file
            const asViewMatch = viewRef.match(AS_VIEW_REGEX);
            if (asViewMatch) {
                const className = asViewMatch[1];
                // Check if this class is defined in the current file
                const classInFile = code.includes(`class ${className}(`);
                if (classInFile) {
                    // Same file — extractCBVRoutes will handle it
                    continue;
                }
                // Cross-file — fall through to normal path() handling
                // This preserves the v0.3.1 cross-file auth detection behavior
            }
        }
        let processedPath;
        // If it's a re_path/url with regex, strip anchors first.
        if (rawPath.startsWith('^') || rawPath.endsWith('$')) {
            processedPath = stripRegexAnchors(rawPath);
        }
        else {
            processedPath = rawPath;
        }
        // Convert Django <type:param> syntax to {param}.
        processedPath = convertDjangoParams(processedPath);
        // Ensure leading slash.
        processedPath = ensureLeadingSlash(processedPath);
        const lineNum = i + 1;
        // v0.3.1: Pass viewRef and viewFileContent for cross-file auth detection
        const hasAuth = detectDjangoAuth(lines, i, authPatterns, code, viewRef, viewFileContent);
        routes.push({
            method: 'GET', // Default — see limitation note above
            path: processedPath,
            file: filename,
            line: lineNum,
            hasAuth,
        });
    }
    // v0.6.0: Extract class-based view routes and merge
    const cbvRoutes = extractCBVRoutes(code, filename);
    routes.push(...cbvRoutes);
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
    // Exclude Python test files (pytest/Django convention):
    //   test_*.py and *_test.py
    const basename = path.basename(absPath);
    if (basename.startsWith('test_') && basename.endsWith('.py'))
        return true;
    if (basename.endsWith('_test.py'))
        return true;
    return false;
}
/**
 * Determines if a file should be scanned for Django routes.
 *
 * Django routes live in `urls.py` files (and `*_urls.py` variants).
 * We also accept `urls/__init__.py` (Django package-style URLconfs).
 */
function isUrlsFile(relPath) {
    const basename = path.basename(relPath);
    if (basename === 'urls.py')
        return true;
    if (basename.endsWith('_urls.py'))
        return true;
    // Also accept files in a urls/ directory (e.g. urls/__init__.py)
    if (relPath.includes('/urls/') || relPath.includes('\\urls\\'))
        return true;
    return false;
}
/**
 * Matches `path('prefix/', include('module.urls'))` calls.
 * Capture groups:
 *   1 — the prefix path
 *   2 — the module path (e.g. 'myapp.urls')
 */
const INCLUDE_PATH_REGEX = /\b(?:path|re_path|url)\s*\(\s*(?:r)?['"]([^'"]+)['"]\s*,\s*include\s*\(\s*['"]([^'"]+)['"]\s*\)/;
/**
 * Detects `path('prefix/', include('module.urls'))` calls in a Django file.
 */
function detectDjangoIncludes(content, filePath) {
    const lines = content.split('\n');
    const mounts = [];
    for (let i = 0; i < lines.length; i++) {
        const match = lines[i].match(INCLUDE_PATH_REGEX);
        if (!match)
            continue;
        mounts.push({
            prefix: match[1],
            modulePath: match[2],
            file: filePath,
            line: i + 1,
        });
    }
    return mounts;
}
/**
 * Resolves a Django module path (e.g. 'myapp.urls') to a file path.
 * Tries: myapp/urls.py, myapp/urls/__init__.py
 */
function resolveDjangoModule(modulePath, allFiles) {
    const normalized = modulePath.replace(/\./g, '/');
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
 * Recursively scan a directory for Django route definitions.
 *
 * Pipeline:
 *   A. Discover all .py files (excluding ignore segments, test files,
 *      test/ and tests/ directories).
 *   B. Cache ALL file contents (needed for cross-file auth detection).
 *   C. Filter to only urls.py and *_urls.py files (Django URLconfs).
 *   D. For each urls.py file, find the corresponding views.py in the same
 *      directory for cross-file auth detection.
 *   E. Detect include() mount points and apply prefixes to included files.
 *   F. For each route, scan the surrounding context + view file for auth.
 *   G. Deduplicate by (method, path, file) — keep first occurrence.
 *   H. Sort by file (alphabetical) then line (ascending).
 *
 * v0.3.1 improvements:
 *   - include('app.urls') prefix reconciliation (Option B)
 *   - Cross-file auth detection via views.py (Option E)
 */
async function scanDjango(dir, ignore, authPatterns, concurrency = parallel_1.DEFAULT_CONCURRENCY) {
    const absDir = path.resolve(dir);
    const allRoutes = [];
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
    // Build the list of relative file paths and cache file contents
    const allRelFiles = allAbsFiles
        .filter((abs) => !shouldExcludeFile(abs, ignore))
        .map((abs) => path.relative(absDir, abs).replace(/\\/g, '/'));
    // v0.7.0: Parallel file reads (preserves input order for deterministic output)
    const filesToRead = allAbsFiles.filter((abs) => !shouldExcludeFile(abs, ignore));
    const fileContentCache = new Map();
    const readResults = await (0, parallel_1.readFilesParallel)(filesToRead, concurrency);
    for (const { absPath, content } of readResults) {
        if (content === null)
            continue;
        const relPath = path.relative(absDir, absPath).replace(/\\/g, '/');
        fileContentCache.set(relPath, content);
    }
    // Track include() mount points across all urls.py files
    const allIncludeMounts = [];
    // First pass: scan urls.py files for routes + include mounts
    for (const absPath of allAbsFiles) {
        if (shouldExcludeFile(absPath, ignore))
            continue;
        const relPath = path.relative(absDir, absPath).replace(/\\/g, '/');
        // Only scan urls.py files for routes.
        if (!isUrlsFile(relPath))
            continue;
        const content = fileContentCache.get(relPath);
        if (!content)
            continue;
        // Detect include() mounts
        const includes = detectDjangoIncludes(content, relPath);
        allIncludeMounts.push(...includes);
        // Find views.py in the same directory for cross-file auth detection
        const dir = path.dirname(relPath);
        const viewsPath = path.join(dir, 'views.py').replace(/\\/g, '/');
        const viewFileContent = fileContentCache.get(viewsPath);
        // Parse routes with cross-file auth support
        const routes = await parseRoutesFromDjangoFile(content, relPath, authPatterns, viewFileContent);
        allRoutes.push(...routes);
    }
    // v0.3.1: Apply include() mount prefixes
    // For each include mount, resolve the module to a file and prepend the prefix
    // to all routes in that file.
    const prefixedRoutes = [];
    for (const route of allRoutes) {
        let prefixApplied = false;
        for (const mount of allIncludeMounts) {
            const includedFile = resolveDjangoModule(mount.modulePath, allRelFiles);
            if (!includedFile)
                continue;
            if (route.file !== includedFile)
                continue;
            // Normalize the prefix
            let prefix = mount.prefix;
            if (prefix.startsWith('^'))
                prefix = prefix.slice(1);
            if (prefix.endsWith('$'))
                prefix = prefix.slice(0, -1);
            if (prefix.endsWith('/'))
                prefix = prefix.slice(0, -1);
            prefix = ensureLeadingSlash(prefix);
            // Don't double-apply
            if (route.path.startsWith(prefix + '/') ||
                route.path === prefix) {
                prefixedRoutes.push(route);
                prefixApplied = true;
                break;
            }
            const p = prefix;
            const r = route.path.startsWith('/') ? route.path : `/${route.path}`;
            prefixedRoutes.push({ ...route, path: `${p}${r}` });
            prefixApplied = true;
            break;
        }
        if (!prefixApplied) {
            prefixedRoutes.push(route);
        }
    }
    const deduped = dedupRoutes(prefixedRoutes);
    deduped.sort((a, b) => {
        if (a.file !== b.file)
            return a.file < b.file ? -1 : 1;
        return a.line - b.line;
    });
    return deduped;
}
exports.default = scanDjango;
//# sourceMappingURL=django.js.map