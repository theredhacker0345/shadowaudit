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
exports.loadIgnoreFile = loadIgnoreFile;
exports.shouldIgnoreRoute = shouldIgnoreRoute;
exports.filterIgnoredRoutes = filterIgnoredRoutes;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const minimatch_1 = __importDefault(require("minimatch"));
const DEFAULT_IGNORE_FILENAMES = ['.shadowauditignore'];
/**
 * Load a .shadowauditignore file from the given directory.
 *
 * Looks for `.shadowauditignore` in the scan directory. If found, parses
 * it into a list of patterns. If not found, returns an empty IgnoreFile
 * (no patterns — nothing gets ignored).
 *
 * @param scanDir The directory being scanned (where .shadowauditignore lives)
 * @returns IgnoreFile object with parsed patterns + count
 */
function loadIgnoreFile(scanDir) {
    for (const filename of DEFAULT_IGNORE_FILENAMES) {
        const fullPath = path.join(scanDir, filename);
        try {
            const content = fs.readFileSync(fullPath, 'utf8');
            const patterns = parseIgnoreContent(content);
            return { patterns, fileCount: patterns.length };
        }
        catch {
            // File doesn't exist — try next filename, or return empty
            continue;
        }
    }
    return { patterns: [], fileCount: 0 };
}
/**
 * Parse the content of a .shadowauditignore file into IgnorePattern objects.
 *
 * Lines starting with # are comments. Empty lines are skipped. Lines
 * starting with ! are negated patterns (re-include previously excluded
 * routes). Trailing/leading whitespace is stripped from each pattern.
 *
 * @param content The raw file content
 * @returns Array of IgnorePattern objects
 */
function parseIgnoreContent(content) {
    if (!content || typeof content !== 'string')
        return [];
    const patterns = [];
    const lines = content.split('\n');
    for (const rawLine of lines) {
        if (typeof rawLine !== 'string')
            continue;
        // Strip trailing comments (only if # is at start of line or after whitespace)
        // Actually — keep it simple: # only starts a comment if the line begins with #
        const trimmed = rawLine.trim();
        // Skip empty lines + comments
        if (!trimmed || trimmed.startsWith('#')) {
            continue;
        }
        // Check for negation (line starts with !)
        const negated = trimmed.startsWith('!');
        const pattern = negated ? trimmed.slice(1).trim() : trimmed;
        if (!pattern)
            continue;
        patterns.push({ raw: rawLine, pattern, negated });
    }
    return patterns;
}
/**
 * Check whether a route path matches any ignore pattern.
 *
 * A route is ignored if it matches at least one positive pattern AND
 * doesn't match any later negated pattern (re-include).
 *
 * Uses minimatch for glob matching. Supports:
 *   *        matches anything except /
 *   **       matches anything including /
 *   ?        matches a single character except /
 *   [abc]    matches one of the chars
 *   {a,b}    matches a or b
 *
 * @param ignore Loaded IgnoreFile
 * @param routePath The route path to check (e.g., /api/users/:id)
 * @returns true if the route should be ignored (excluded from output)
 */
function shouldIgnoreRoute(ignore, routePath) {
    if (ignore.patterns.length === 0)
        return false;
    if (!routePath || typeof routePath !== 'string')
        return false;
    let ignored = false;
    for (const { pattern, negated } of ignore.patterns) {
        const isMatch = (0, minimatch_1.default)(routePath, pattern, { dot: true });
        if (negated) {
            // Re-include the route if it matches a negated pattern
            if (isMatch)
                ignored = false;
        }
        else {
            // Exclude the route if it matches a positive pattern
            if (isMatch)
                ignored = true;
        }
    }
    return ignored;
}
/**
 * Filter an array of items, removing any whose `path` matches the
 * .shadowauditignore patterns. Returns a new array — does not mutate.
 *
 * Supports two item shapes:
 *   1. Flat:    { path: '/api/users' }                  (Route objects)
 *   2. Nested:  { route: { path: '/api/users' }, ... }  (Finding objects)
 *
 * @param ignore Loaded IgnoreFile (or null if no file found)
 * @param items Array of routes or findings
 * @returns Filtered array (items that should be included)
 */
function filterIgnoredRoutes(ignore, items) {
    if (!ignore || ignore.patterns.length === 0)
        return items;
    return items.filter((item) => {
        // Resolve the path — either at top-level (Route) or nested (Finding).
        const routePath = item.path ?? item.route?.path;
        if (!routePath)
            return true; // can't check it — keep
        return !shouldIgnoreRoute(ignore, routePath);
    });
}
//# sourceMappingURL=ignore-file.js.map