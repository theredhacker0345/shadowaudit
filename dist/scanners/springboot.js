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
exports.parseRoutesFromJava = parseRoutesFromJava;
exports.scanSpringBoot = scanSpringBoot;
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
 * Spring Boot auth patterns — checked around each route declaration.
 *
 * Spring Security uses several mechanisms:
 *   1. Method-level annotations: @PreAuthorize, @Secured, @RolesAllowed
 *   2. Class-level annotations: @PreAuthorize on the controller class
 *      applies to all methods
 *   3. Spring Security filter chain: SecurityFilterChain bean configured
 *      in a @Configuration class — applies URL-pattern-based auth
 *   4. Custom annotations: @RequiresAuthentication, @Authenticated
 *   5. Servlet API: request.isUserInRole(), request.getUserPrincipal()
 *
 * This scanner handles 1, 2, and 4 directly. For 3 (SecurityFilterChain),
 * we do a project-wide scan and apply URL patterns to matching routes.
 */
const HARDCODED_METHOD_AUTH_PATTERNS = [
    '@PreAuthorize',
    '@PostAuthorize',
    '@Secured',
    '@RolesAllowed',
    '@RequiresAuthentication',
    '@Authenticated',
    '@AuthorizeRequest',
    '@WithMockUser', // test annotation but indicates auth requirement
];
/**
 * Class-level auth annotations — if present on @RestController/@Controller,
 * all methods inherit auth.
 */
const CLASS_AUTH_PATTERNS = [
    '@PreAuthorize',
    '@PostAuthorize',
    '@Secured',
    '@RolesAllowed',
    '@RequiresAuthentication',
    '@Authenticated',
];
/**
 * Method-level route annotations in Spring Boot.
 *
 * The "shortcut" annotations (Spring 4.3+) cover the common HTTP methods.
 * @RequestMapping is the generic form — can specify method via the `method`
 * parameter.
 *
 *   @GetMapping("/users")           → GET /users
 *   @PostMapping("/users")          → POST /users
 *   @PutMapping("/users/{id}")      → PUT /users/{id}
 *   @DeleteMapping("/users/{id}")   → DELETE /users/{id}
 *   @PatchMapping("/users/{id}")    → PATCH /users/{id}
 *   @RequestMapping("/users")       → ALL methods (no method specified)
 *   @RequestMapping(value="/users", method=RequestMethod.GET)
 */
const ROUTE_ANNOTATIONS = [
    { annotation: 'GetMapping', method: 'GET' },
    { annotation: 'PostMapping', method: 'POST' },
    { annotation: 'PutMapping', method: 'PUT' },
    { annotation: 'DeleteMapping', method: 'DELETE' },
    { annotation: 'PatchMapping', method: 'PATCH' },
    { annotation: 'RequestMapping', method: null }, // generic — needs method= parsing
];
/**
 * Matches class declaration to extract @RequestMapping at class level
 * (sets the base path for all methods in the controller).
 *
 *   @RequestMapping("/api/v1/users")
 *   @RequestMapping(value = "/api/v1/users")
 *   @RequestMapping(path = "/api/v1/users")
 */
const CLASS_REQUEST_MAPPING_REGEX = /@RequestMapping\s*\(\s*(?:value\s*=\s*|path\s*=\s*)?["']([^"']+)["']/;
/**
 * Matches controller class declarations:
 *   @RestController
 *   @Controller
 *   @RestController("beanName")
 *   @Controller("beanName")
 *   @RestController @RequestMapping("/api")  (combined on one line)
 */
const CONTROLLER_REGEX = /@(RestController|Controller)\b/;
/**
 * Detects auth at the class level by scanning all lines above the class
 * declaration (within the same file). If @PreAuthorize, @Secured, etc.
 * appear above a @RestController, ALL methods inherit auth.
 */
function detectClassLevelAuth(lines, classLineIdx) {
    // Scan upward from class declaration until we hit a non-annotation line
    // (i.e. a blank line, comment, or another class)
    for (let i = classLineIdx - 1; i >= 0; i--) {
        const line = lines[i].trim();
        // Stop at package/import/blank line
        if (line === '' || line.startsWith('package ') || line.startsWith('import '))
            break;
        // Stop at another class/enum/interface declaration
        if (/^(public|private|protected)?\s*(class|enum|interface|record)\s+/.test(line))
            break;
        // Check for class-level auth annotation
        for (const p of CLASS_AUTH_PATTERNS) {
            if (line.startsWith(p))
                return true;
        }
    }
    return false;
}
/**
 * Detects auth at the method level by scanning the full annotation block
 * around the route annotation. Spring allows annotations in any order:
 *
 *   @GetMapping("/admin")
 *   @PreAuthorize("hasRole('ADMIN')")     ← below @GetMapping
 *   public AdminData getAdmin() { ... }
 *
 *   @PreAuthorize("hasRole('ADMIN')")     ← above @GetMapping
 *   @GetMapping("/admin")
 *   public AdminData getAdmin() { ... }
 *
 *   @PreAuthorize("...") @GetMapping("/admin") public ... () { ... }  ← same line
 *
 * We scan:
 *   1. The route line itself (for same-line annotations)
 *   2. Upward from the route annotation until we hit a non-annotation line
 *      (method body, blank line that ends the block — but we skip blank
 *      lines to handle separated annotation groups)
 *   3. Downward from the route annotation until we hit the method signature
 */
function detectMethodLevelAuth(lines, routeLineIdx) {
    const isAuthLine = (line) => {
        const trimmed = line.trim();
        for (const p of HARDCODED_METHOD_AUTH_PATTERNS) {
            if (trimmed.startsWith(p) || trimmed.includes(' ' + p) || trimmed.includes('\t' + p)) {
                return true;
            }
        }
        return false;
    };
    // 1. Check the route line itself (same-line annotations)
    if (isAuthLine(lines[routeLineIdx]))
        return true;
    // 2. Scan UPWARD from the route annotation line
    for (let i = routeLineIdx - 1; i >= 0; i--) {
        const line = lines[i].trim();
        // Skip blank lines (don't break — auth may be separated by blank line)
        if (line === '')
            continue;
        // Skip comments
        if (line.startsWith('//') || line.startsWith('/*') || line.startsWith('*'))
            continue;
        // If we hit the previous method or class body, stop
        if (line.startsWith('public ') || line.startsWith('private ') || line.startsWith('protected '))
            break;
        // If we hit another route annotation, stop (it's a different method's block)
        if (/@(Get|Post|Put|Delete|Patch|Request)Mapping\b/.test(line))
            break;
        // Check for method-level auth annotation
        if (isAuthLine(lines[i]))
            return true;
    }
    // 3. Scan DOWNWARD from the route annotation line until we hit the method
    // signature. Other annotations (like @PreAuthorize) may appear between
    // the route annotation and the method.
    for (let i = routeLineIdx + 1; i < Math.min(routeLineIdx + 10, lines.length); i++) {
        const line = lines[i].trim();
        // Skip blank lines
        if (line === '')
            continue;
        // Stop at method signature (we've gone past the annotation block)
        if (line.startsWith('public ') || line.startsWith('private ') || line.startsWith('protected '))
            break;
        // Skip comments
        if (line.startsWith('//') || line.startsWith('/*') || line.startsWith('*'))
            continue;
        // Check for method-level auth annotation
        if (isAuthLine(lines[i]))
            return true;
    }
    return false;
}
/**
 * Extracts the path argument from a Spring annotation line.
 *
 *   @GetMapping("/users")                  → "/users"
 *   @GetMapping(value = "/users")          → "/users"
 *   @GetMapping(path = "/users")           → "/users"
 *   @GetMapping({"/users", "/people"})     → "/users"  (first element)
 *
 * Returns null if no path is specified (annotation is bare @GetMapping()).
 */
function extractAnnotationPath(line) {
    // Match @Annotation("path") — bare string argument
    const bareMatch = line.match(/@(?:Get|Post|Put|Delete|Patch|Request)Mapping\s*\(\s*["']([^"']+)["']/);
    if (bareMatch)
        return bareMatch[1];
    // Match @Annotation(value = "path") or @Annotation(path = "path")
    const kvMatch = line.match(/@(?:Get|Post|Put|Delete|Patch|Request)Mapping\s*\(\s*(?:value|path)\s*=\s*["']([^"']+)["']/);
    if (kvMatch)
        return kvMatch[1];
    // Match @Annotation({"path1", "path2"}) — bare array form, take first
    const arrayMatch = line.match(/@(?:Get|Post|Put|Delete|Patch|Request)Mapping\s*\(\s*\{\s*["']([^"']+)["']/);
    if (arrayMatch)
        return arrayMatch[1];
    // Match @Annotation(value = {"path1", "path2"}) — value= array form, take first
    // This is the idiomatic Spring form when developers anticipate adding more paths.
    const kvArrayMatch = line.match(/@(?:Get|Post|Put|Delete|Patch|Request)Mapping\s*\(\s*(?:value|path)\s*=\s*\{\s*["']([^"']+)["']/);
    if (kvArrayMatch)
        return kvArrayMatch[1];
    return null;
}
/**
 * Extracts the HTTP method from a @RequestMapping annotation.
 *
 *   @RequestMapping("/users")                                    → null (all methods)
 *   @RequestMapping(method = RequestMethod.GET)                  → "GET"
 *   @RequestMapping(value = "/users", method = RequestMethod.GET) → "GET"
 *   @RequestMapping(value = "/users", method = {RequestMethod.GET, RequestMethod.POST})
 *                                                                 → "GET" (first method)
 *
 * Returns null if no method specified (means "all methods").
 */
function extractRequestMappingMethod(line) {
    // Match method = RequestMethod.GET
    const methodMatch = line.match(/method\s*=\s*RequestMethod\.(\w+)/);
    if (methodMatch)
        return methodMatch[1].toUpperCase();
    // Match method = {RequestMethod.GET, RequestMethod.POST} — take first
    const arrayMethodMatch = line.match(/method\s*=\s*\{\s*RequestMethod\.(\w+)/);
    if (arrayMethodMatch)
        return arrayMethodMatch[1].toUpperCase();
    return null;
}
/**
 * Combines a class-level base path with a method-level path.
 *
 *   class: "/api/v1"  +  method: "/users"   →  "/api/v1/users"
 *   class: "/api/v1"  +  method: ""         →  "/api/v1"
 *   class: null       +  method: "/users"   →  "/users"
 *   class: "/"        +  method: "/users"   →  "/users"
 */
function combinePaths(classPath, methodPath) {
    if (!methodPath && !classPath)
        return '/';
    if (!classPath || classPath === '/')
        return methodPath || '/';
    if (!methodPath || methodPath === '/')
        return classPath;
    // Ensure exactly one slash between them
    const left = classPath.endsWith('/') ? classPath.slice(0, -1) : classPath;
    const right = methodPath.startsWith('/') ? methodPath : '/' + methodPath;
    return left + right;
}
/**
 * Parses a Java source string and extracts all Spring Boot routes.
 *
 * Exported for direct unit testing (avoids needing a real filesystem).
 *
 * Strategy:
 *   1. Walk through lines looking for @RestController / @Controller
 *   2. When found, scan upward for class-level @RequestMapping (base path)
 *      and class-level auth annotations
 *   3. Then scan downward through the class body looking for method-level
 *      @GetMapping, @PostMapping, etc.
 *   4. For each method-level route annotation, combine with class-level
 *      base path and check method-level + class-level auth
 *   5. Stop scanning the class when we hit the next class declaration
 */
function parseRoutesFromJava(content, filePath, authPatterns) {
    const lines = content.split('\n');
    const routes = [];
    // User-configured auth patterns (in addition to hardcoded ones)
    const allMethodAuthPatterns = [...HARDCODED_METHOD_AUTH_PATTERNS, ...authPatterns];
    // Walk through the file looking for controller classes
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!CONTROLLER_REGEX.test(line))
            continue;
        // Find the class declaration line (may be many lines below @RestController
        // when there are many stacked annotations like @Slf4j, @Validated, etc.)
        let classLineIdx = i;
        let className = 'Unknown';
        // Look forward for `class ClassName` — scan up to 20 lines to handle
        // controllers with many stacked annotations.
        for (let j = i; j < Math.min(i + 20, lines.length); j++) {
            const classMatch = lines[j].match(/\bclass\s+(\w+)/);
            if (classMatch) {
                classLineIdx = j;
                className = classMatch[1];
                break;
            }
        }
        // Extract class-level @RequestMapping (base path) and class-level auth.
        // The annotation block extends from above @RestController down to the
        // `class` keyword. We scan the entire block [startLine, classLineIdx].
        // startLine = first non-blank line going upward from @RestController.
        let blockStart = i;
        for (let k = i - 1; k >= 0; k--) {
            const upLine = lines[k].trim();
            if (upLine === '' || upLine.startsWith('//'))
                break;
            if (upLine.startsWith('package ') || upLine.startsWith('import '))
                break;
            blockStart = k;
        }
        let classPath = null;
        let classHasAuth = false;
        // Scan the full annotation block (including @RestController line and
        // everything between it and the `class` keyword)
        for (let k = blockStart; k <= classLineIdx; k++) {
            const blockLine = lines[k].trim();
            // Check for class-level @RequestMapping
            if (!classPath) {
                const m = blockLine.match(CLASS_REQUEST_MAPPING_REGEX);
                if (m)
                    classPath = m[1];
            }
            // Check for class-level auth annotations
            if (!classHasAuth) {
                for (const p of CLASS_AUTH_PATTERNS) {
                    if (blockLine.startsWith(p)) {
                        classHasAuth = true;
                        break;
                    }
                }
            }
        }
        logger_1.logger.info(`[springboot] Found controller ${className} at ${filePath}:${classLineIdx + 1} ` +
            `(base path: ${classPath ?? 'none'}, class auth: ${classHasAuth})`);
        // Scan forward through the class body looking for method-level routes
        // Stop at the next class/enum/interface declaration or end of file
        for (let m = classLineIdx + 1; m < lines.length; m++) {
            const methodLine = lines[m];
            // Strip // comments from the line (prevents @GetMapping in comments
            // from being detected as routes). Preserve /* */ and * Javadoc lines
            // by skipping them entirely.
            const strippedLine = methodLine.replace(/\/\/.*$/, '');
            // Skip lines that are inside block comments (/* ... */ or * ...)
            const trimmed = methodLine.trim();
            if (trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('//'))
                continue;
            // Stop if we hit the next class/enum/interface — handle modifiers
            // like `final`, `abstract`, `static` before the class keyword.
            // Examples: `public class X`, `public final class X`, `abstract class X`,
            // `public static class InnerClass`
            if (/^\s*((public|private|protected|final|abstract|static|\s)*)\s*(class|enum|interface|record)\s+\w+/.test(methodLine))
                break;
            // Stop if we hit the closing brace of the class.
            // We require `}` at column 0 (no indentation) — method closing braces
            // are indented and should NOT stop the scan. Optional trailing comment
            // is allowed (e.g. `} // end of class`).
            if (/^\}\s*(\/\/.*)?$/.test(methodLine))
                break;
            // Check each route annotation type
            for (const { annotation, method: defaultMethod } of ROUTE_ANNOTATIONS) {
                const annotationPattern = new RegExp(`@${annotation}\\b`);
                if (!annotationPattern.test(strippedLine))
                    continue;
                // Skip if this @RequestMapping is actually the class-level one
                // (it appears on its own line above the class declaration, not as
                // a method annotation). We detect this by checking if the next
                // non-blank line is the `class` keyword — but since we already
                // found the class and we're scanning INSIDE the class body, any
                // @RequestMapping here is a method annotation. However, nested
                // inner classes with their own @RequestMapping class-level
                // annotation will be matched here — we skip them by checking if
                // the line below is `class`/`static class`/`final class` etc.
                let isClassLevelRequestMapping = false;
                if (annotation === 'RequestMapping') {
                    for (let s = m + 1; s < Math.min(m + 5, lines.length); s++) {
                        const nextLine = lines[s].trim();
                        if (nextLine === '' || nextLine.startsWith('//'))
                            continue;
                        if (/^((public|private|protected|final|abstract|static|\s)*)\s*(class|enum|interface|record)\s+\w+/.test(nextLine)) {
                            isClassLevelRequestMapping = true;
                        }
                        break;
                    }
                }
                if (isClassLevelRequestMapping)
                    continue;
                // Extract path (may be null for bare @RequestMapping())
                const methodPath = extractAnnotationPath(strippedLine);
                // Determine HTTP method
                let httpMethod = defaultMethod;
                if (annotation === 'RequestMapping') {
                    // For @RequestMapping, try to extract method= param
                    const explicitMethod = extractRequestMappingMethod(strippedLine);
                    if (explicitMethod) {
                        httpMethod = explicitMethod;
                    }
                    else {
                        // No method specified — @RequestMapping without method means ALL methods
                        // We emit a single route with method "ANY" which the comparator will
                        // match against any documented method.
                        httpMethod = 'ANY';
                    }
                }
                // Check method visibility — Spring MVC only registers public methods
                // as handler methods. Scan forward for the method signature.
                let methodVisibility = null;
                let methodName = 'unknown';
                for (let s = m; s < Math.min(m + 5, lines.length); s++) {
                    // v1.x bugfix: handle annotations (e.g. @ResponseBody) that appear
                    // BETWEEN the visibility keyword and the return type. Spring's
                    // Spring MVC examples use this form:
                    //   public @ResponseBody Vets showResourcesVetList() { ... }
                    // The previous regex `/\b(?:public|private|protected)\s+\S+\s+(\w+)\s*\(/`
                    // would match `\S+` against `@ResponseBody`, then `(\w+)` against
                    // `Vets`, leaving the method name reported as `unknown()` because
                    // the next token (`showResourcesVetList`) didn't immediately precede `(`.
                    // The `(?:@\w+\s+)*` group skips zero-or-more annotation tokens so
                    // `\S+` lands on the actual return type.
                    const sigMatch = lines[s].match(/\b(public|private|protected)\s+(?:@\w+\s+)*\S+\s+(\w+)\s*\(/);
                    if (sigMatch) {
                        methodVisibility = sigMatch[1];
                        methodName = sigMatch[2];
                        break;
                    }
                }
                // Skip non-public methods (Spring doesn't register them as routes)
                if (methodVisibility && methodVisibility !== 'public') {
                    logger_1.logger.info(`[springboot]   Skipping ${httpMethod} (non-public method: ${methodVisibility} ${methodName}())`);
                    break;
                }
                // Combine class path + method path
                const fullPath = combinePaths(classPath, methodPath);
                // Check method-level auth (scan upward for auth annotations)
                const methodHasAuth = detectMethodLevelAuth(lines, m);
                // Also check user-configured auth patterns in a window
                const windowStart = Math.max(0, m - 5);
                const windowEnd = Math.min(lines.length - 1, m + 3);
                const windowText = lines.slice(windowStart, windowEnd + 1).join('\n');
                const userPatternMatch = authPatterns.some((p) => p && windowText.includes(p));
                const hasAuth = classHasAuth || methodHasAuth || userPatternMatch;
                routes.push({
                    method: httpMethod ?? 'ANY',
                    path: fullPath,
                    file: filePath,
                    line: m + 1, // 1-indexed
                    hasAuth,
                });
                logger_1.logger.info(`[springboot]   ${httpMethod} ${fullPath} → ${className}.${methodName}() ` +
                    `(auth: ${hasAuth})`);
                // Only match one annotation per line (avoid double-counting)
                break;
            }
        }
    }
    return routes;
}
/**
 * Main entry point for the Spring Boot scanner.
 *
 * v1.1.0: Initial Spring Boot scanner implementation.
 *
 * Supports:
 *   - @RestController and @Controller detection
 *   - @RequestMapping at class level (base path prefix)
 *   - Method-level @GetMapping, @PostMapping, @PutMapping, @DeleteMapping, @PatchMapping
 *   - Method-level @RequestMapping with method= parameter
 *   - Spring Security auth detection: @PreAuthorize, @Secured, @RolesAllowed
 *   - Class-level auth inheritance (if @PreAuthorize is on the class, all methods inherit)
 *   - User-configured custom auth patterns (via .shadowaudit.yml)
 *
 * Limitations (tracked for future versions):
 *   - Does NOT parse SecurityFilterChain beans (Spring Security XML-style or Java config).
 *     Routes that rely solely on SecurityFilterChain URL patterns will be marked as
 *     "no auth" even if Spring Security protects them. Workaround: use method-level
 *     annotations (@PreAuthorize, @Secured) for accurate detection.
 *   - Does NOT parse Spring Data REST repositories (would auto-expose /entities endpoints).
 *   - Does NOT handle @RequestMapping with multiple paths via array syntax.
 *
 * @param dir       Project root directory
 * @param ignore    Glob patterns to ignore (node_modules, etc.)
 * @param authPatterns  User-configured additional auth patterns
 * @param concurrency  Parallel file read concurrency
 * @returns         Array of detected routes
 */
async function scanSpringBoot(dir, ignore, authPatterns, concurrency = parallel_1.DEFAULT_CONCURRENCY) {
    const ignoreSet = new Set(ignore);
    const ignorePatterns = ignoreSet.has('*')
        ? []
        : Array.from(ignoreSet).map((i) => `**/${i}/**`);
    // Find all .java files in the project.
    // Ignore:
    //   - target/ and build/ (compiled output)
    //   - .gradle/ (Gradle cache)
    //   - src/test/java/ and src/test/kotlin/ (test-only controllers,
    //     @TestConfiguration mocks — should NOT be reported as production routes)
    const javaFiles = await glob('**/*.java', {
        cwd: dir,
        ignore: [
            '**/node_modules/**',
            '**/target/**',
            '**/build/**',
            '**/.gradle/**',
            '**/src/test/java/**',
            '**/src/test/kotlin/**',
            '**/test/**',
            ...ignorePatterns,
        ],
        absolute: true,
        nodir: true,
    });
    if (javaFiles.length === 0) {
        logger_1.logger.warn(`No .java files found in ${dir}. Is this a Spring Boot project?`);
        return [];
    }
    logger_1.logger.info(`Found ${javaFiles.length} Java file(s) to scan`);
    // Read all files in parallel
    const fileContents = await (0, parallel_1.readFilesParallel)(javaFiles, concurrency);
    const allRoutes = [];
    for (let i = 0; i < fileContents.length; i++) {
        const { content } = fileContents[i];
        const filePath = path.relative(dir, fileContents[i].absPath);
        if (content === null) {
            logger_1.logger.warn(`Could not read ${filePath}`);
            continue;
        }
        // Quick filter: skip files without any controller/route annotations
        // (massive speedup — most Java files are services/repos/models, not controllers)
        if (!content.includes('@RestController') &&
            !content.includes('@Controller') &&
            !content.includes('@GetMapping') &&
            !content.includes('@PostMapping') &&
            !content.includes('@PutMapping') &&
            !content.includes('@DeleteMapping') &&
            !content.includes('@PatchMapping') &&
            !content.includes('@RequestMapping')) {
            continue;
        }
        const routes = parseRoutesFromJava(content, filePath, authPatterns);
        allRoutes.push(...routes);
    }
    return allRoutes;
}
//# sourceMappingURL=springboot.js.map