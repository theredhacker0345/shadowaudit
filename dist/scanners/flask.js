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
exports.parseRoutesFromFlask = parseRoutesFromFlask;
exports.scanFlask = scanFlask;
const glob_1 = __importDefault(require("glob"));
const path = __importStar(require("path"));
const logger_1 = require("../utils/logger");
const parallel_1 = require("./utils/parallel");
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
 * Hardcoded Flask auth patterns — always checked regardless of config.
 * Flask uses decorator-based auth similar to FastAPI.
 */
const HARDCODED_PATTERNS = [
    '@login_required',
    '@permission_required',
    'login_required',
    'permission_required',
    'current_user',
    'g.user',
    'session.get',
    'jwt_required',
    'token_required',
    'requires_auth',
    'is_authenticated',
    'check_auth',
    'authenticate',
    'authorize',
];
const AUTH_WINDOW_BELOW = 10;
/**
 * Matches Flask route decorators:
 *
 *   @app.route('/users')
 *   @app.route('/users/<id>', methods=['GET', 'POST'])
 *   @bp.route('/products')
 *   @blueprint.route('/items/<int:id>')
 *
 * Capture groups:
 *   1 — object name (app, bp, blueprint, anything)
 *   2 — path string (single or double quoted)
 */
const FLASK_ROUTE_REGEX = /^(\s*)@(\w+)\.route\s*\(\s*['"](.*?)['"]/;
/**
 * Matches the `methods=` parameter in Flask route decorators.
 * v0.5.1: Fixed BUG 2 — now matches BOTH list and tuple syntax:
 *   methods=['GET', 'POST']     (list with square brackets)
 *   methods=("GET", "POST")     (tuple with parens)
 *   methods=('GET',)            (single-item tuple with trailing comma)
 *   methods=["GET", "POST"]     (list with double quotes)
 *
 * Returns an array of method strings if found, null otherwise.
 */
function extractMethods(line) {
    // Match methods=[...] (list) OR methods=(...) (tuple)
    const methodsMatch = line.match(/methods\s*=\s*[\[\(]([^\]\)]+)[\]\)]/);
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
 * Converts Flask path parameters to OpenAPI {param} syntax.
 *
 *   /users/<id>          →  /users/{id}
 *   /users/<int:id>      →  /users/{id}
 *   /users/<string:name> →  /users/{name}
 */
function convertFlaskParams(flaskPath) {
    return flaskPath.replace(/<(?:\w+:)?(\w+)>/g, '{$1}');
}
/**
 * Detects auth in a Flask route by scanning the decorator line + 10 lines below.
 */
function detectFlaskAuth(lines, decoratorLine, authPatterns) {
    const startIdx = decoratorLine - 1;
    const endIdx = Math.min(lines.length - 1, startIdx + AUTH_WINDOW_BELOW);
    const windowText = lines.slice(startIdx, endIdx + 1).join('\n');
    for (const p of authPatterns) {
        if (p && windowText.includes(p))
            return true;
    }
    for (const p of HARDCODED_PATTERNS) {
        if (windowText.includes(p))
            return true;
    }
    return false;
}
/**
 * Parse a Python source string and return the Flask routes detected in it.
 *
 * v1.0.3: Added Blueprint url_prefix detection.
 * When a Blueprint is created with url_prefix='/api/v1', all routes
 * decorated with @bp_name.route() get that prefix prepended.
 *
 * Also detects app.register_blueprint(bp, url_prefix='/api/v2') form.
 */
async function parseRoutesFromFlask(code, filename, authPatterns) {
    const lines = code.split('\n');
    const routes = [];
    // v1.0.3: Build map of Blueprint object name → url_prefix
    // Pattern 1: bp = Blueprint('name', __name__, url_prefix='/api/v1')
    // Pattern 2: app.register_blueprint(bp, url_prefix='/api/v2')
    const blueprintPrefixes = new Map();
    for (const line of lines) {
        const bpMatch = line.match(/(\w+)\s*=\s*Blueprint\s*\([^)]*url_prefix\s*=\s*['"]([^'"]+)['"]/);
        if (bpMatch) {
            blueprintPrefixes.set(bpMatch[1], bpMatch[2]);
        }
        const regMatch = line.match(/register_blueprint\s*\(\s*(\w+)\s*,\s*[^)]*url_prefix\s*=\s*['"]([^'"]+)['"]/);
        if (regMatch) {
            blueprintPrefixes.set(regMatch[1], regMatch[2]);
        }
    }
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const match = line.match(FLASK_ROUTE_REGEX);
        if (!match)
            continue;
        const objectName = match[2]; // e.g. 'app', 'bp', 'api'
        const routePath = match[3];
        const lineNum = i + 1;
        const hasAuth = detectFlaskAuth(lines, lineNum, authPatterns);
        // Convert Flask <param> syntax to {param}
        const normalizedPath = convertFlaskParams(routePath);
        // v1.0.3: Apply Blueprint url_prefix if this route is on a Blueprint
        let finalPath = normalizedPath;
        const prefix = blueprintPrefixes.get(objectName);
        if (prefix) {
            const cleanPrefix = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
            const cleanPath = finalPath.startsWith('/') ? finalPath : `/${finalPath}`;
            finalPath = `${cleanPrefix}${cleanPath}`;
        }
        // Check for explicit methods= parameter
        const methods = extractMethods(line);
        if (methods && methods.length > 0) {
            // Generate one route per method
            for (const method of methods) {
                routes.push({
                    method,
                    path: finalPath,
                    file: filename,
                    line: lineNum,
                    hasAuth,
                });
            }
        }
        else {
            // Flask defaults to GET only
            routes.push({
                method: 'GET',
                path: finalPath,
                file: filename,
                line: lineNum,
                hasAuth,
            });
        }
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
    for (const ig of ignore) {
        if (segments.includes(ig))
            return true;
    }
    if (segments.includes('test') || segments.includes('tests'))
        return true;
    const basename = path.basename(absPath);
    if (basename.startsWith('test_') && basename.endsWith('.py'))
        return true;
    if (basename.endsWith('_test.py'))
        return true;
    return false;
}
/**
 * Recursively scan a directory for Flask route definitions.
 *
 * Detects @app.route('/path') and @bp.route('/path') decorators.
 * Supports methods=['GET', 'POST'] parameter for multi-method routes.
 * Converts Flask <param> syntax to {param}.
 */
async function scanFlask(dir, ignore, authPatterns, concurrency = parallel_1.DEFAULT_CONCURRENCY) {
    const absDir = path.resolve(dir);
    const allRoutes = [];
    let allFiles;
    try {
        allFiles = await glob('**/*.py', {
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
    // Filter out excluded files BEFORE reading to avoid wasted I/O
    const filesToRead = allFiles.filter((abs) => !shouldExcludeFile(abs, ignore));
    // v0.7.0: Parallel file reads (preserves input order for deterministic output)
    const readResults = await (0, parallel_1.readFilesParallel)(filesToRead, concurrency);
    for (const { absPath, content } of readResults) {
        if (content === null)
            continue;
        const relPath = path.relative(absDir, absPath).replace(/\\/g, '/');
        const routes = await parseRoutesFromFlask(content, relPath, authPatterns);
        allRoutes.push(...routes);
    }
    const deduped = dedupRoutes(allRoutes);
    deduped.sort((a, b) => {
        if (a.file !== b.file)
            return a.file < b.file ? -1 : 1;
        return a.line - b.line;
    });
    return deduped;
}
exports.default = scanFlask;
//# sourceMappingURL=flask.js.map