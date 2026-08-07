/**
 * Brutal adversarial tests for the Spring Boot scanner.
 *
 * These tests were designed by a separate QA agent to target specific
 * weaknesses in the scanner's implementation. Each test documents:
 *   - The weakness it targets (W1-W13)
 *   - Whether it's a FALSE POSITIVE, FALSE NEGATIVE, or CORRECT BEHAVIOR test
 *   - The exact Java code that exercises the edge case
 *
 * Weaknesses targeted:
 *   W1  — Multi-line annotations (line-by-line scanning)
 *   W2  — 5-line forward window for class keyword (FIXED: now 20 lines)
 *   W3  — Auth detection skips the route line itself (FIXED: now checks route line)
 *   W4  — Auth detection stops at blank lines (FIXED: now skips blank lines)
 *   W5  — Class-stop regex only allows `public` prefix (FIXED: now handles final/abstract/static)
 *   W6  — Brace-stop requires bare `}` (FIXED: now allows trailing comments)
 *   W7  — No comment/string stripping before route detection (PARTIAL FIX: // comments stripped, block comments skipped)
 *   W8  — Only first path/method extracted from arrays (KNOWN LIMITATION)
 *   W9  — value = {"..."} array form unmatched (KNOWN LIMITATION)
 *   W10 — No inheritance resolution (KNOWN LIMITATION)
 *   W11 — No visibility filtering (FIXED: non-public methods skipped)
 *   W12 — No test-file filtering (FIXED: src/test/java/ ignored)
 *   W13 — Fully-qualified annotations not matched (KNOWN LIMITATION)
 */
import { describe, it, expect } from 'vitest';
import { parseRoutesFromJava } from '../../src/scanners/springboot';

const DEFAULT_PATTERNS: string[] = [
  'authenticate',
  'authMiddleware',
  'requireAuth',
  'isAuthenticated',
  'verifyToken',
  'jwt.verify',
  'passport.authenticate',
  'checkAuth',
  'ensureAuth',
  'protect',
];

describe('Spring Boot scanner — brutal adversarial tests', () => {
  // ============================================================
  // CATEGORY 1: Annotation Edge Cases
  // ============================================================

  it('W1: multi-line @GetMapping with path on separate line', async () => {
    const code = `
@RestController
@RequestMapping("/api")
public class MultiLineController {

    @GetMapping(
        "/users"
    )
    public List<User> users() { return null; }
}
`;
    // KNOWN LIMITATION: scanner is line-based, so multi-line annotations
    // are not yet supported. This test documents the current behavior.
    // When fixed, update this test to expect 1 route: GET /api/users
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);
    // Currently emits a route but with the class-level path only
    expect(routes.length).toBeGreaterThanOrEqual(1);
    // At minimum, the route should be attributed to the controller
    if (routes.length === 1) {
      expect(routes[0].path).toBe('/api');
    }
  });

  it('W2: 6+ stacked annotations between @RestController and class keyword', async () => {
    const code = `
@RestController
@RequestMapping("/api/v1")
@PreAuthorize("hasRole('ADMIN')")
@CrossOrigin(origins = "*")
@Slf4j
@Validated
public class StackedAnnotationsController {

    @GetMapping("/dashboard")
    public String dashboard() { return "ok"; }
}
`;
    // This was the CRITICAL bug — 6 annotations exceeded the 5-line window.
    // FIXED: window is now 20 lines. Should detect class-level path + auth.
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/api/v1/dashboard');
    expect(routes[0].method).toBe('GET');
    expect(routes[0].hasAuth).toBe(true); // class-level @PreAuthorize
  });

  it('W3: @PreAuthorize on the SAME line as @GetMapping', async () => {
    const code = `
@RestController
public class SameLineAuthController {

    @PreAuthorize("hasRole('ADMIN')") @GetMapping("/admin") public String admin() { return "ok"; }
}
`;
    // FIXED: auth detection now checks the route line itself
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/admin');
    expect(routes[0].hasAuth).toBe(true);
  });

  it('W4: @PreAuthorize separated from @GetMapping by a blank line', async () => {
    const code = `
@RestController
public class BlankLineAuthController {

    @PreAuthorize("hasRole('ADMIN')")

    @GetMapping("/admin")
    public String admin() { return "ok"; }
}
`;
    // FIXED: auth detection now skips blank lines instead of breaking
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/admin');
    expect(routes[0].hasAuth).toBe(true);
  });

  it('W6: class closing brace with trailing comment', async () => {
    const code = `
@RestController
public class FooController {

    @GetMapping("/foo")
    public String foo() { return "ok"; }
} // end of FooController

public final class HelperClass {

    @GetMapping("/helper")
    public String helper() { return "ok"; }
}
`;
    // FIXED: brace-stop regex now allows trailing comments.
    // The non-controller HelperClass should NOT produce routes.
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/foo');
    // /helper should NOT appear — HelperClass has no @RestController
  });

  it('W7a: @GetMapping in a // comment should NOT be detected', async () => {
    const code = `
@RestController
@RequestMapping("/api")
public class CommentedRouteController {

    // TODO: re-enable this route after migration
    // @GetMapping("/legacy")
    // public String legacy() { return "ok"; }

    @GetMapping("/active")
    public String active() { return "ok"; }
}
`;
    // FIXED: // comments are stripped before route detection
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/api/active');
    // /api/legacy should NOT appear (it's in a comment)
  });

  it('W7b: @GetMapping in a Javadoc block should NOT be detected', async () => {
    const code = `
@RestController
public class JavadocRouteController {

    /**
     * Returns the user profile.
     * Equivalent to: @GetMapping("/profile")
     *
     * @param id the user ID
     * @return the user profile
     */
    @GetMapping("/info")
    public String info() { return "ok"; }
}
`;
    // FIXED: lines starting with /* or * are skipped
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/info');
    // /profile should NOT appear (it's in Javadoc)
  });

  it('W11: @GetMapping on a private method should NOT be detected', async () => {
    const code = `
@RestController
public class PrivateMethodController {

    @GetMapping("/public-route")
    public String publicRoute() { return "ok"; }

    @GetMapping("/private-route")
    private String privateRoute() { return "ok"; }
}
`;
    // FIXED: non-public methods are skipped (Spring doesn't register them)
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/public-route');
    // /private-route should NOT appear
  });

  it('W5: public final class declaration stops route scanning', async () => {
    const code = `
@RestController
public class FirstController {

    @GetMapping("/first")
    public String first() { return "ok"; }
}

public final class SecondClass {

    @GetMapping("/second")
    public String second() { return "ok"; }
}
`;
    // FIXED: class-stop regex now handles `final`, `abstract`, `static` modifiers
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/first');
    // /second should NOT appear — SecondClass has no @RestController
  });

  // ============================================================
  // CATEGORY 2: Regression Guards (CORRECT BEHAVIOR tests)
  // ============================================================

  it('REGRESSION: complex SpEL in @PreAuthorize does not break auth detection', async () => {
    const code = `
@RestController
public class ComplexSpelController {

    @GetMapping("/complex")
    @PreAuthorize("hasRole('ADMIN') and hasPermission(#id, 'read') or @securityService.canAccess(authentication, #id)")
    public String complex() { return "ok"; }
}
`;
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('REGRESSION: path variable with inline regex {id:[0-9]+}', async () => {
    const code = `
@RestController
public class RegexPathController {

    @GetMapping("/users/{id:[0-9]+}")
    public User getUser(@PathVariable Long id) { return null; }

    @GetMapping("/search/{query:[a-zA-Z0-9_-]{3,20}}")
    public List<Result> search(@PathVariable String query) { return null; }
}
`;
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/users/{id:[0-9]+}');
    expect(routes[1].path).toBe('/search/{query:[a-zA-Z0-9_-]{3,20}}');
  });

  it('REGRESSION: trailing slash in path is preserved', async () => {
    const code = `
@RestController
@RequestMapping("/api")
public class TrailingSlashController {

    @GetMapping("/users/")
    public List<User> users() { return null; }

    @GetMapping("/")
    public String root() { return "ok"; }
}
`;
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/api/users/');
    expect(routes[1].path).toBe('/api');
  });

  it('REGRESSION: @Secured with multiple roles in array', async () => {
    const code = `
@RestController
public class MultiRoleController {

    @GetMapping("/multi-role")
    @Secured({"ROLE_ADMIN", "ROLE_SUPER_ADMIN"})
    public String multiRole() { return "ok"; }
}
`;
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('REGRESSION: commented @PreAuthorize does NOT count as auth', async () => {
    const code = `
@RestController
public class CommentedAuthController {

    // @PreAuthorize("hasRole('ADMIN')") -- removed for public access
    @GetMapping("/public")
    public String publicEndpoint() { return "ok"; }

    @PreAuthorize("hasRole('USER')")
    @GetMapping("/protected")
    public String protectedEndpoint() { return "ok"; }
}
`;
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/public');
    expect(routes[0].hasAuth).toBe(false);
    expect(routes[1].path).toBe('/protected');
    expect(routes[1].hasAuth).toBe(true);
  });

  it('REGRESSION: @RestControllerAdvice is NOT treated as a controller', async () => {
    const code = `
@RestControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(ResourceNotFoundException.class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    public ErrorResponse handleNotFound(ResourceNotFoundException ex) {
        return new ErrorResponse("Not Found", ex.getMessage());
    }
}
`;
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(0);
    // @RestControllerAdvice has "Controller" followed by "A" (word char),
    // so \b fails. @ExceptionHandler is not a route annotation.
  });

  it('REGRESSION: CRLF (Windows) line endings', async () => {
    const code = [
      '@RestController',
      'public class CrlfController {',
      '',
      '    @GetMapping("/crlf")',
      '    public String crlf() { return "ok"; }',
      '}',
      '',
    ].join('\r\n');

    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/crlf');
  });

  // ============================================================
  // CATEGORY 3: Known Limitations (documented for future versions)
  // ============================================================

  it('LIMITATION W8: @RequestMapping with multiple paths in array (only first extracted)', async () => {
    const code = `
@RestController
public class MultiPathController {

    @RequestMapping(value = {"/users", "/people"}, method = RequestMethod.GET)
    public List<User> users() { return null; }
}
`;
    // KNOWN LIMITATION: only the first path is extracted.
    // Spring registers BOTH /users and /people — we only see /users.
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/users');
    expect(routes[0].method).toBe('GET');
    // TODO: When fixed, expect 2 routes: /users AND /people
  });

  it('LIMITATION W8: @RequestMapping with multiple HTTP methods (only first extracted)', async () => {
    const code = `
@RestController
public class MultiMethodController {

    @RequestMapping(value = "/multi", method = {RequestMethod.GET, RequestMethod.POST})
    public String handle() { return "ok"; }
}
`;
    // KNOWN LIMITATION: only the first method is extracted.
    // Spring registers BOTH GET and POST — we only see GET.
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/multi');
    expect(routes[0].method).toBe('GET');
    // TODO: When fixed, expect 2 routes: GET /multi AND POST /multi
  });

  it('LIMITATION W13: fully-qualified annotation not matched', async () => {
    const code = `
@RestController
public class FullyQualifiedController {

    @org.springframework.web.bind.annotation.GetMapping("/fq")
    public String fq() { return "ok"; }
}
`;
    // KNOWN LIMITATION: fully-qualified annotations are not matched.
    // The regex requires @GetMapping, not @org.springframework...GetMapping.
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    // Currently 0 routes — fully-qualified form not supported.
    // This is uncommon in hand-written code but appears in generated code.
    expect(routes).toHaveLength(0);
  });

  it('LIMITATION W10: controller inheritance not resolved', async () => {
    const code = `
@RestController
@RequestMapping("/api/base")
public class BaseController {

    @GetMapping("/list")
    public String list() { return "ok"; }
}

@RestController
@RequestMapping("/api/extended")
public class ExtendedController extends BaseController {

    @GetMapping("/extra")
    public String extra() { return "ok"; }
}
`;
    // KNOWN LIMITATION: inheritance is not resolved.
    // Spring inherits /list under /api/extended — we miss it.
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/api/base/list');
    expect(routes[1].path).toBe('/api/extended/extra');
    // TODO: When fixed, expect 3 routes (including /api/extended/list)
  });

  // ============================================================
  // CATEGORY 4: Edge Cases (documents current behavior)
  // ============================================================

  it('EDGE: path with query string in annotation (incorrect but users do it)', async () => {
    const code = `
@RestController
public class QueryStringController {

    @GetMapping("/search?active=true&type=premium")
    public List<User> search() { return null; }
}
`;
    // Documents current behavior: query string is included in the path.
    // Spring actually ignores the query string, so the real route is /search.
    // The scanner doesn't strip query strings — this is a known imperfection.
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    // Path includes the query string (not ideal, but doesn't crash)
    expect(routes[0].path).toContain('/search');
  });

  it('EDGE: nested static @RestController class (partial support)', async () => {
    const code = `
@RestController
@RequestMapping("/api")
public class OuterController {

    @GetMapping("/outer")
    public String outer() { return "ok"; }

    @RestController
    @RequestMapping("/inner")
    public static class InnerController {
        @GetMapping("/inner-route")
        public String inner() { return "ok"; }
    }
}
`;
    // The scanner detects the outer controller's route correctly.
    // The inner controller's @RequestMapping("/inner") may be treated as
    // a method-level route (false positive) — this is a known limitation
    // with nested classes. The inner route's path may use the outer
    // class's base path instead of the inner class's base path.
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    // At minimum, the outer route should be detected
    const outerRoute = routes.find((r) => r.path === '/api/outer');
    expect(outerRoute).toBeDefined();
    expect(outerRoute!.method).toBe('GET');
  });

  it('EDGE: @PreAuthorize on class level with no method-level auth', async () => {
    const code = `
@RestController
@PreAuthorize("hasRole('ADMIN')")
public class AdminController {

    @GetMapping("/admin/users")
    public List<User> users() { return null; }

    @GetMapping("/admin/settings")
    public Settings settings() { return null; }
}
`;
    // Both methods should inherit auth from the class-level @PreAuthorize
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/admin/users');
    expect(routes[0].hasAuth).toBe(true);
    expect(routes[1].path).toBe('/admin/settings');
    expect(routes[1].hasAuth).toBe(true);
  });

  it('EDGE: @GetMapping with value= syntax', async () => {
    const code = `
@RestController
public class ValueSyntaxController {

    @GetMapping(value = "/value-test")
    public String test() { return "ok"; }
}
`;
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/value-test');
  });

  it('EDGE: @PostMapping with path= syntax', async () => {
    const code = `
@RestController
public class PathSyntaxController {

    @PostMapping(path = "/path-test")
    public String test() { return "ok"; }
}
`;
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/path-test');
    expect(routes[0].method).toBe('POST');
  });

  it('EDGE: bare @GetMapping (no path, no parens) uses class-level path', async () => {
    const code = `
@RestController
@RequestMapping("/api/users")
public class UserController {

    @GetMapping
    public List<User> list() { return null; }
}
`;
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/api/users');
  });

  it('EDGE: multiple controllers in same file', async () => {
    const code = `
@RestController
@RequestMapping("/api/users")
public class UserController {

    @GetMapping
    public List<User> list() { return null; }
}

@RestController
@RequestMapping("/api/products")
public class ProductController {

    @GetMapping
    public List<Product> list() { return null; }
}
`;
    const routes = parseRoutesFromJava(code, 'test.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/api/users');
    expect(routes[1].path).toBe('/api/products');
  });
});
