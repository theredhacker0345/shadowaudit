import { Route } from '../types';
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
export declare function parseRoutesFromJava(content: string, filePath: string, authPatterns: string[]): Route[];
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
export declare function scanSpringBoot(dir: string, ignore: string[], authPatterns: string[], concurrency?: number): Promise<Route[]>;
//# sourceMappingURL=springboot.d.ts.map