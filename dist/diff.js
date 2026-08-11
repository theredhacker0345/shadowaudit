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
exports.CACHE_FILENAME = exports.CACHE_VERSION = void 0;
exports.loadCache = loadCache;
exports.saveCache = saveCache;
exports.computeDiff = computeDiff;
exports.ensureGitignore = ensureGitignore;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const logger_1 = require("./utils/logger");
exports.CACHE_VERSION = '0.6.0';
exports.CACHE_FILENAME = '.shadowaudit-cache.json';
/**
 * Generates a cache key for a finding — used to compare findings across scans.
 * Two findings are "same" if method + path + file match.
 */
function findingKey(f) {
    return `${f.method}|${f.path}|${f.file}`;
}
/**
 * Converts a Finding to a CacheFinding for storage.
 */
function findingToCache(f) {
    return {
        method: f.route.method,
        path: f.route.path,
        file: f.route.file,
        line: f.route.line,
        severity: f.severity,
        hasAuth: f.route.hasAuth,
    };
}
/**
 * Converts a CacheFinding back to a Finding for comparison.
 */
function cacheToFinding(f) {
    return {
        route: {
            method: f.method,
            path: f.path,
            file: f.file,
            line: f.line,
            hasAuth: f.hasAuth,
        },
        severity: f.severity,
        reason: f.severity === 'CRITICAL'
            ? 'Undocumented route with no authentication middleware detected — publicly accessible shadow API'
            : 'Undocumented route — missing from OpenAPI spec but authentication middleware is present',
    };
}
/**
 * Loads the diff cache from disk.
 * Returns null if:
 *   - File doesn't exist (first run)
 *   - File is corrupted/invalid JSON
 *   - File exists but can't be parsed as DiffCache
 */
function loadCache(cacheFile) {
    if (!fs.existsSync(cacheFile)) {
        return null;
    }
    try {
        const content = fs.readFileSync(cacheFile, 'utf-8');
        const parsed = JSON.parse(content);
        // Validate basic structure
        if (!parsed.version ||
            !parsed.timestamp ||
            !parsed.scanMeta ||
            !Array.isArray(parsed.findings)) {
            logger_1.logger.warn('Cache file corrupted, running full scan');
            try {
                fs.unlinkSync(cacheFile);
            }
            catch { /* best effort */ }
            return null;
        }
        return parsed;
    }
    catch {
        logger_1.logger.warn('Cache file corrupted, running full scan');
        try {
            fs.unlinkSync(cacheFile);
        }
        catch { /* best effort */ }
        return null;
    }
}
/**
 * Saves the diff cache to disk.
 */
function saveCache(cacheFile, findings, meta) {
    const cache = {
        version: exports.CACHE_VERSION,
        timestamp: new Date().toISOString(),
        scanMeta: meta,
        findings: findings.map(findingToCache),
    };
    try {
        fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 2), 'utf-8');
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger_1.logger.warn(`Could not save diff cache: ${msg}`);
    }
}
/**
 * Computes the diff between current findings and cached findings.
 *
 * A finding is "same" if method + path + file match.
 * Severity change on same route = counts as NEW finding.
 *
 * - newFindings: in current, not in cache (or severity changed)
 * - resolvedFindings: in cache, not in current (fixed!)
 * - unchangedFindings: in both, same severity
 */
function computeDiff(current, cached) {
    const cachedMap = new Map();
    for (const f of cached) {
        cachedMap.set(findingKey(f.route), f);
    }
    const currentMap = new Map();
    for (const f of current) {
        currentMap.set(findingKey(f.route), f);
    }
    const newFindings = [];
    const unchangedFindings = [];
    for (const f of current) {
        const key = findingKey(f.route);
        const cachedFinding = cachedMap.get(key);
        if (!cachedFinding) {
            // Not in cache → new finding
            newFindings.push(f);
        }
        else if (cachedFinding.severity !== f.severity) {
            // Same route, different severity → counts as new
            newFindings.push(f);
        }
        else {
            // Same route, same severity → unchanged
            unchangedFindings.push(f);
        }
    }
    // Resolved: in cache but not in current
    const resolvedFindings = [];
    for (const f of cached) {
        const key = findingKey(f.route);
        if (!currentMap.has(key)) {
            resolvedFindings.push(f);
        }
    }
    return { newFindings, resolvedFindings, unchangedFindings };
}
/**
 * Ensures .shadowaudit-cache.json is in .gitignore.
 * Appends if not present. Checks first to avoid duplicates.
 */
function ensureGitignore(cacheDir) {
    const gitignorePath = path.join(cacheDir, '.gitignore');
    const entry = '.shadowaudit-cache.json';
    try {
        let content = '';
        if (fs.existsSync(gitignorePath)) {
            content = fs.readFileSync(gitignorePath, 'utf-8');
            if (content.includes(entry))
                return; // Already present
        }
        // Append
        const newContent = content.endsWith('\n') || content === ''
            ? `${content}${entry}\n`
            : `${content}\n${entry}\n`;
        fs.writeFileSync(gitignorePath, newContent, 'utf-8');
    }
    catch {
        // Best effort — don't crash if .gitignore can't be written
    }
}
exports.default = { loadCache, saveCache, computeDiff, ensureGitignore, CACHE_FILENAME: exports.CACHE_FILENAME, CACHE_VERSION: exports.CACHE_VERSION };
//# sourceMappingURL=diff.js.map