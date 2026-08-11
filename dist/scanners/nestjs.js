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
exports.parseRoutesFromNestJS = parseRoutesFromNestJS;
exports.scanNestJS = scanNestJS;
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
 * Hardcoded NestJS auth patterns.
 * NestJS uses Guards for auth — @UseGuards(JwtAuthGuard), @UseGuards(AuthGuard), etc.
 *
 * v0.7.0 ADVERSARIAL FIX: Removed the bare 'Public' pattern — it falsely
 * matched class names like `PublicController`, `PublicAPI`, `PublicRoute`
 * and triggered false-positive auth detection. The @Public() decorator is
 * detected separately via PUBLIC_REGEX (with required parens), so removing
 * the bare word from this list is safe.
 */
const HARDCODED_PATTERNS = [
    '@UseGuards',
    'JwtAuthGuard',
    'AuthGuard',
    'RolesGuard',
    'PermissionGuard',
    'JwtStrategy',
    'AuthService',
    'accessToken',
    'isAuthenticated',
    '@Public()',
];
const AUTH_WINDOW_BELOW = 5;
/**
 * Matches NestJS route decorators:
 *
 *   @Get('/users')
 *   @Post('/users')
 *   @Put('/users/:id')
 *   @Delete('/users/:id')
 *   @Patch('/users/:id')
 *   @All('/users')
 *   @Head('/users')
 *   @Options('/users')
 *
 * Also matches without a path (controller-level prefix only):
 *   @Get()
 *
 * Capture groups:
 *   1 — HTTP method (get, post, put, delete, patch, all, head, options)
 *   2 — path string (single or double quoted, or empty if no path)
 */
const NESTJS_ROUTE_REGEX = /^(\s*)@(Get|Post|Put|Delete|Patch|All|Head|Options)\s*(?:\(\s*['"](.*?)['"]\s*\))?/;
/**
 * Matches NestJS @Version() decorator:
 *
 *   @Version('1')       → version '1'
 *   @Version('2')       → version '2'
 *   @Version(['1','2']) → versions ['1', '2']
 *   @Version(VERSION_NEUTRAL) → no version prefix
 *
 * Capture groups:
 *   1 — version string (single version)
 *   2 — array contents (multiple versions)
 */
const VERSION_REGEX = /@Version\s*\(\s*(?:['"](\w+)['"]|\[([^\]]+)\])/;
/**
 * Parse @Version() decorator value into an array of version strings.
 * Returns null if no @Version() found, or if VERSION_NEUTRAL is used.
 */
function parseVersionDecorator(lines, controllerLineIdx, classLineIdx) {
    // Check lines above @Controller and between @Controller and class declaration
    const searchStart = Math.max(0, controllerLineIdx - 5);
    const searchEnd = classLineIdx >= 0 ? classLineIdx : controllerLineIdx + 5;
    for (let j = searchStart; j <= searchEnd; j++) {
        const line = lines[j];
        if (!line.includes('@Version'))
            continue;
        // Check for VERSION_NEUTRAL constant
        if (line.includes('VERSION_NEUTRAL')) {
            return null; // No version prefix
        }
        const match = line.match(VERSION_REGEX);
        if (!match)
            continue;
        if (match[1]) {
            // Single version: @Version('2')
            return [match[1]];
        }
        else if (match[2]) {
            // Array: @Version(['1', '2'])
            return match[2]
                .split(/[,\s]+/)
                .map((s) => s.replace(/['"]/g, '').trim())
                .filter(Boolean);
        }
    }
    // Also check for method-level @Version() during route parsing
    return null;
}
/**
 * Matches NestJS controller decorators:
 *
 *   @Controller('users')
 *   @Controller('api/v1/users')
 *   @Controller()
 *
 * Capture groups:
 *   1 — controller path prefix (without leading/trailing slashes)
 */
const CONTROLLER_REGEX = /^(\s*)@Controller\s*\(\s*['"]?([^'")\s]*)['"]?\s*\)/;
/**
 * Matches NestJS Guard decorators on methods or classes:
 *
 *   @UseGuards(JwtAuthGuard)
 *   @UseGuards(AuthGuard('jwt'))
 *   @UseGuards(RolesGuard, JwtAuthGuard)
 */
const USE_GUARDS_REGEX = /@UseGuards\s*\(/;
/**
 * Matches @Public() decorator (NestJS public route marker)
 */
const PUBLIC_REGEX = /@Public\s*\(\s*\)/;
/**
 * Detects auth on a NestJS route by scanning the decorator line and a few
 * lines above (for @UseGuards on the method) and checking if the controller
 * class has @UseGuards (applies to all methods in the controller).
 *
 * v0.7.0 ADVERSARIAL FIX (sibling route stripping):
 *   When scanning the window around a route decorator, we now STRIP lines
 *   that belong to a DIFFERENT route's decorator stack. Without this, the
 *   @UseGuards from `@Post() @UseGuards(JwtAuthGuard) create()` would leak
 *   into the auth window of a sibling `@Delete(':id') remove()` below it,
 *   causing false-positive auth detection on the DELETE route.
 *
 *   The stripping works by detecting sibling route decorator lines (@Get,
 *   @Post, @Put, @Delete, @Patch, @All, @Head, @Options) that are NOT the
 *   route decorator we're scanning for. When we encounter one, we skip it
 *   AND any immediately-following stacked decorator lines (@UseGuards,
 *   @Public, @Roles, etc.) until we hit a method-declaration line.
 *
 *   This mirrors the same fix applied to FastAPI in v0.5.1 (sibling
 *   decorator stripping) and Express in v0.3.0 (paren-depth tracking).
 */
function detectNestJSAuth(lines, decoratorLineIdx, controllerHasGuards, authPatterns) {
    const startIdx = Math.max(0, decoratorLineIdx - 5);
    const endIdx = Math.min(lines.length - 1, decoratorLineIdx + 3); // +3 for stacked decorators below
    const windowLines = [];
    // Track whether we're inside a sibling route's decorator stack.
    // Once we see a sibling route decorator, we skip ALL subsequent stacked
    // decorator lines (@UseGuards, @Public, @Roles, etc.) until we hit a
    // non-decorator line (the method signature).
    let skippingSibling = false;
    for (let i = startIdx; i <= endIdx; i++) {
        const line = lines[i] ?? '';
        const trimmed = line.trim();
        // Skip import lines — they contain class names that match auth patterns
        if (trimmed.startsWith('import '))
            continue;
        // Is this line a route decorator?
        const isRouteDecorator = /^@(?:Get|Post|Put|Delete|Patch|All|Head|Options)\s*\(/.test(trimmed);
        // Is this line any other decorator (@UseGuards, @Public, @Roles, etc.)?
        const isOtherDecorator = /^@\w+\s*\(/.test(trimmed);
        if (isRouteDecorator && i !== decoratorLineIdx) {
            // This is a sibling route decorator — start skipping its stack
            skippingSibling = true;
            continue;
        }
        if (skippingSibling) {
            // We're inside a sibling's decorator stack — keep skipping decorator
            // lines until we hit the method signature (non-decorator, non-empty)
            if (isOtherDecorator)
                continue;
            if (trimmed === '')
                continue;
            // Non-decorator, non-empty line = method signature — stop skipping
            skippingSibling = false;
            // Don't include the method body line either — it's not relevant
            continue;
        }
        windowLines.push(line);
    }
    const windowText = windowLines.join('\n');
    // Check for @Public() — if present, route is public (no auth)
    if (PUBLIC_REGEX.test(windowText)) {
        return false;
    }
    // Check for @UseGuards on the method
    if (USE_GUARDS_REGEX.test(windowText)) {
        return true;
    }
    // Check user-configured patterns in the window
    for (const p of authPatterns) {
        if (p && windowText.includes(p))
            return true;
    }
    // Check hardcoded patterns in the window
    for (const p of HARDCODED_PATTERNS) {
        if (windowText.includes(p))
            return true;
    }
    // If controller has @UseGuards, all methods inherit auth
    // (unless overridden by @Public())
    if (controllerHasGuards) {
        return true;
    }
    return false;
}
/**
 * Parse a NestJS TypeScript source string and return the routes detected in it.
 *
 * NestJS uses a two-level routing system:
 *   1. @Controller('prefix') — sets a path prefix for all routes in the class
 *   2. @Get('/path'), @Post('/path'), etc. — individual route handlers
 *
 * The full route path = controller prefix + method path.
 *
 * Auth detection:
 *   - @UseGuards on the controller class → all methods have auth
 *   - @UseGuards on the method → that method has auth
 *   - @Public() on the method → overrides controller-level guards (no auth)
 */
async function parseRoutesFromNestJS(code, filename, authPatterns) {
    const lines = code.split('\n');
    const routes = [];
    const controllers = [];
    for (let i = 0; i < lines.length; i++) {
        const controllerMatch = lines[i].match(CONTROLLER_REGEX);
        if (!controllerMatch)
            continue;
        // Find the class name — look at the next few lines (decorators may be between)
        let className = 'Unknown';
        let classLineIdx = -1;
        for (let j = i + 1; j < Math.min(i + 10, lines.length); j++) {
            const classNameMatch = lines[j].match(/export\s+class\s+(\w+)/);
            if (classNameMatch) {
                className = classNameMatch[1];
                classLineIdx = j;
                break;
            }
        }
        const prefix = controllerMatch[2] || '';
        // Check if @UseGuards is on the controller — it can be above OR below
        // the @Controller decorator (NestJS allows multiple decorators stacked)
        let hasGuards = false;
        // Check lines above @Controller
        for (let j = Math.max(0, i - 5); j <= i; j++) {
            if (USE_GUARDS_REGEX.test(lines[j])) {
                hasGuards = true;
                break;
            }
        }
        // Also check lines between @Controller and the class definition
        if (!hasGuards && classLineIdx >= 0) {
            for (let j = i + 1; j < classLineIdx; j++) {
                if (USE_GUARDS_REGEX.test(lines[j])) {
                    hasGuards = true;
                    break;
                }
            }
        }
        // Find the end of the class (next class or end of file)
        // Start searching from the class definition line, not from i+2
        let endLine = lines.length - 1;
        const searchStart = classLineIdx >= 0 ? classLineIdx + 1 : i + 2;
        for (let j = searchStart; j < lines.length; j++) {
            if (/^export\s+class\s+\w+/.test(lines[j].trim())) {
                endLine = j - 1;
                break;
            }
        }
        // v1.0.1: Parse @Version() decorator (class-level)
        const versions = parseVersionDecorator(lines, i, classLineIdx);
        controllers.push({
            name: className,
            prefix,
            hasGuards,
            versions,
            startLine: i,
            endLine,
        });
    }
    // Second pass: find route decorators within each controller
    for (const controller of controllers) {
        for (let i = controller.startLine; i <= controller.endLine; i++) {
            const match = lines[i].match(NESTJS_ROUTE_REGEX);
            if (!match)
                continue;
            const method = match[2].toUpperCase();
            const methodPath = match[3] || ''; // Empty if @Get() with no path
            // Combine controller prefix + method path
            let fullPath = '';
            if (controller.prefix && methodPath) {
                fullPath = `/${controller.prefix}/${methodPath}`;
            }
            else if (controller.prefix) {
                fullPath = `/${controller.prefix}`;
            }
            else if (methodPath) {
                fullPath = `/${methodPath}`;
            }
            else {
                fullPath = '/';
            }
            // Normalize: remove double slashes, trailing slash (unless root)
            fullPath = fullPath.replace(/\/+/g, '/');
            if (fullPath.length > 1 && fullPath.endsWith('/')) {
                fullPath = fullPath.slice(0, -1);
            }
            // Convert Express :param syntax to OpenAPI {param} (NestJS uses Express syntax)
            fullPath = fullPath.replace(/:(\w+)/g, '{$1}');
            const lineNum = i + 1;
            const hasAuth = detectNestJSAuth(lines, i, controller.hasGuards, authPatterns);
            // v1.0.1: @Version() support
            // If controller has @Version('n'), prepend /v{n} to the path.
            // If @Version(['1','2']), emit the route for EACH version.
            if (controller.versions && controller.versions.length > 0) {
                for (const ver of controller.versions) {
                    routes.push({
                        method,
                        path: `/v${ver}${fullPath}`,
                        file: filename,
                        line: lineNum,
                        hasAuth,
                    });
                }
            }
            else {
                routes.push({
                    method,
                    path: fullPath,
                    file: filename,
                    line: lineNum,
                    hasAuth,
                });
            }
        }
    }
    // Also handle routes outside of controllers (shouldn't happen in NestJS, but be safe)
    // Skip for now — all NestJS routes must be inside @Controller classes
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
    // v1.0.4: Expanded exclusion list
    const TEST_DIRS = new Set(['test', 'tests', '__tests__', '__mocks__', '__fixtures__', 'stories', 'e2e', 'cypress']);
    for (const seg of segments) {
        if (TEST_DIRS.has(seg))
            return true;
    }
    const basename = path.basename(absPath);
    if (basename.endsWith('.spec.ts') || basename.endsWith('.test.ts'))
        return true;
    if (basename.endsWith('.spec.tsx') || basename.endsWith('.test.tsx'))
        return true;
    if (basename.endsWith('.stories.ts') || basename.endsWith('.stories.tsx'))
        return true;
    if (basename.endsWith('.e2e-spec.ts') || basename.endsWith('.e2e.ts'))
        return true;
    return false;
}
/**
 * Recursively scan a directory for NestJS route definitions.
 *
 * Detects @Controller('prefix') + @Get('/path') / @Post('/path') / etc.
 * Combines controller prefix with method path for full route path.
 * Detects @UseGuards for auth, @Public() for public routes.
 *
 * Supports:
 *   - Controller-level @UseGuards (applies to all methods)
 *   - Method-level @UseGuards (overrides per method)
 *   - @Public() decorator (marks route as public, overrides guards)
 *   - Express :param syntax (converted to {param} for OpenAPI)
 */
async function scanNestJS(dir, ignore, authPatterns, concurrency = parallel_1.DEFAULT_CONCURRENCY) {
    const absDir = path.resolve(dir);
    const allRoutes = [];
    let allFiles;
    try {
        allFiles = await glob('**/*.{ts,js}', {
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
        // Quick filter: skip files that don't contain @Controller or route decorators
        if (!content.includes('@Controller') && !content.includes('@Get') && !content.includes('@Post')) {
            continue;
        }
        const relPath = path.relative(absDir, absPath).replace(/\\/g, '/');
        const routes = await parseRoutesFromNestJS(content, relPath, authPatterns);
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
exports.default = scanNestJS;
//# sourceMappingURL=nestjs.js.map