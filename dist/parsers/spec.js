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
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizePath = normalizePath;
exports.parseSpec = parseSpec;
exports.parseSpecRaw = parseSpecRaw;
const promises_1 = require("fs/promises");
const path = __importStar(require("path"));
const yaml = __importStar(require("js-yaml"));
const logger_1 = require("../utils/logger");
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
 * Normalizes a route path for cross-format comparison.
 *
 * 1. Converts OpenAPI `{param}` syntax to Express `:param` syntax.
 *      '/api/users/{id}'        → '/api/users/:id'
 *      '/api/{v}/items/{id}'    → '/api/:v/items/:id'
 * 2. Lowercases the entire path so '/API/Users' and '/api/users' compare equal.
 * 3. Strips a trailing slash (unless the path is just '/').
 *
 * Exported now even though only the delta comparator (Prompt 5) consumes it —
 * keeps path-normalization logic in one place and makes it unit-testable.
 */
function normalizePath(routePath) {
    // 1. {param} → :param
    let normalized = routePath.replace(/\{([^}]+)\}/g, ':$1');
    // 2. lowercase
    normalized = normalized.toLowerCase();
    // 3. strip trailing slash unless the path is exactly '/'
    if (normalized.length > 1 && normalized.endsWith('/')) {
        normalized = normalized.slice(0, -1);
    }
    return normalized;
}
function detectFormat(specPath) {
    const ext = path.extname(specPath).toLowerCase();
    if (ext === '.json')
        return 'json';
    if (ext === '.yaml' || ext === '.yml')
        return 'yaml';
    return 'unknown';
}
function detectVersion(parsed) {
    if (typeof parsed.openapi === 'string' && parsed.openapi.startsWith('3.')) {
        return 'openapi3';
    }
    if (parsed.swagger === '2.0') {
        return 'swagger2';
    }
    return 'unknown';
}
function extractRoutes(parsed) {
    const paths = parsed.paths;
    if (!paths || typeof paths !== 'object' || Object.keys(paths).length === 0) {
        logger_1.logger.warn('Spec has no paths defined');
        return [];
    }
    const routes = [];
    for (const routePath of Object.keys(paths)) {
        const pathItem = paths[routePath];
        if (!pathItem || typeof pathItem !== 'object')
            continue;
        for (const method of Object.keys(pathItem)) {
            // Only include real HTTP method keys — ignore `parameters`, `summary`,
            // `description`, `servers`, `x-*` extensions, etc.
            if (!HTTP_METHODS.has(method.toLowerCase()))
                continue;
            routes.push({
                method: method.toUpperCase(),
                path: routePath,
            });
        }
    }
    return routes;
}
/**
 * Parses an OpenAPI 3.x or Swagger 2.0 spec file and returns the list of
 * documented routes in the same shape the express scanner emits, so the two
 * can be diffed by the delta comparator.
 *
 * The function is total — it never throws. On any failure (missing file,
 * unsupported extension, malformed content, unrecognized version) it logs a
 * warning and returns an empty array.
 */
async function parseSpec(specPath) {
    // STEP A — File Detection
    try {
        await (0, promises_1.access)(specPath);
    }
    catch {
        logger_1.logger.warn(`Spec file not found: ${specPath}`);
        return [];
    }
    // STEP B — Format Detection
    const format = detectFormat(specPath);
    if (format === 'unknown') {
        const ext = path.extname(specPath) || '<no extension>';
        logger_1.logger.warn(`Unsupported spec format: ${ext}`);
        return [];
    }
    let content;
    try {
        content = await (0, promises_1.readFile)(specPath, 'utf-8');
    }
    catch {
        logger_1.logger.warn(`Could not read spec file: ${specPath}`);
        return [];
    }
    let parsed;
    try {
        if (format === 'json') {
            parsed = JSON.parse(content);
        }
        else {
            parsed = yaml.load(content);
        }
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger_1.logger.warn(`Could not parse spec file: ${msg}`);
        return [];
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        logger_1.logger.warn('Spec content is not a valid object');
        return [];
    }
    const typedSpec = parsed;
    // STEP C — Version Detection
    const version = detectVersion(typedSpec);
    if (version === 'unknown') {
        logger_1.logger.warn('Unrecognized spec format — expected OpenAPI 3.x or Swagger 2.0');
        return [];
    }
    if (version === 'openapi3') {
        logger_1.logger.info('Detected spec: OpenAPI 3.x');
    }
    else {
        logger_1.logger.info('Detected spec: Swagger 2.0');
    }
    // STEP D — Route Extraction
    const routes = extractRoutes(typedSpec);
    // STEP E — Validation & Logging
    logger_1.logger.info(`Spec contains ${routes.length} documented routes`);
    // STEP F — Sort by path then method (alphabetical)
    routes.sort((a, b) => {
        if (a.path !== b.path)
            return a.path < b.path ? -1 : 1;
        return a.method < b.method ? -1 : a.method > b.method ? 1 : 0;
    });
    return routes;
}
/**
 * Reads and parses a spec file (steps A+B of parseSpec) but returns the raw
 * parsed object instead of extracting routes. Used by the comparator to
 * extract Swagger `basePath` and OpenAPI 3.x `servers[0].url` prefixes that
 * are not part of the `paths` object.
 *
 * Returns null if the file is missing, has an unsupported extension, fails
 * to parse, or is not a valid top-level object. Never throws.
 */
async function parseSpecRaw(specPath) {
    try {
        await (0, promises_1.access)(specPath);
    }
    catch {
        logger_1.logger.warn(`Spec file not found: ${specPath}`);
        return null;
    }
    const format = detectFormat(specPath);
    if (format === 'unknown') {
        const ext = path.extname(specPath) || '<no extension>';
        logger_1.logger.warn(`Unsupported spec format: ${ext}`);
        return null;
    }
    let content;
    try {
        content = await (0, promises_1.readFile)(specPath, 'utf-8');
    }
    catch {
        logger_1.logger.warn(`Could not read spec file: ${specPath}`);
        return null;
    }
    let parsed;
    try {
        if (format === 'json') {
            parsed = JSON.parse(content);
        }
        else {
            parsed = yaml.load(content);
        }
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger_1.logger.warn(`Could not parse spec file: ${msg}`);
        return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        logger_1.logger.warn('Spec content is not a valid object');
        return null;
    }
    return parsed;
}
exports.default = parseSpec;
//# sourceMappingURL=spec.js.map