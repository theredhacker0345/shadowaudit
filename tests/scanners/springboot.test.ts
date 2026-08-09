import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { scanSpringBoot, parseRoutesFromJava } from '../../src/scanners/springboot';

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

describe('Spring Boot scanner', () => {
  const tmpDirs: string[] = [];

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // best-effort
      }
    }
  });

  function makeTmpDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'shadowaudit-springboot-'));
    tmpDirs.push(dir);
    return dir;
  }

  // ============================================================
  // BASIC ROUTE DETECTION
  // ============================================================

  it('detects basic @GetMapping on @RestController', async () => {
    const code = `
package com.example.demo;

import org.springframework.web.bind.annotation.*;

@RestController
public class UserController {

    @GetMapping("/users")
    public List<User> getUsers() {
        return userRepository.findAll();
    }
}
`;
    const routes = await parseRoutesFromJava(code, 'UserController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/users');
    expect(routes[0].file).toBe('UserController.java');
  });

  it('detects all five shortcut method annotations', async () => {
    const code = `
@RestController
public class MultiMethodController {

    @GetMapping("/items")
    public List<Item> list() { return null; }

    @PostMapping("/items")
    public Item create(@RequestBody Item item) { return null; }

    @PutMapping("/items/{id}")
    public Item update(@PathVariable Long id, @RequestBody Item item) { return null; }

    @DeleteMapping("/items/{id}")
    public void delete(@PathVariable Long id) { }

    @PatchMapping("/items/{id}")
    public Item patch(@PathVariable Long id) { return null; }
}
`;
    const routes = await parseRoutesFromJava(code, 'MultiMethodController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(5);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/items');
    expect(routes[1].method).toBe('POST');
    expect(routes[1].path).toBe('/items');
    expect(routes[2].method).toBe('PUT');
    expect(routes[2].path).toBe('/items/{id}');
    expect(routes[3].method).toBe('DELETE');
    expect(routes[3].path).toBe('/items/{id}');
    expect(routes[4].method).toBe('PATCH');
    expect(routes[4].path).toBe('/items/{id}');
  });

  // ============================================================
  // CLASS-LEVEL @RequestMapping (base path)
  // ============================================================

  it('combines class-level @RequestMapping with method-level paths', async () => {
    const code = `
@RestController
@RequestMapping("/api/v1")
public class ApiController {

    @GetMapping("/users")
    public List<User> users() { return null; }

    @GetMapping("/products")
    public List<Product> products() { return null; }
}
`;
    const routes = await parseRoutesFromJava(code, 'ApiController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/api/v1/users');
    expect(routes[1].path).toBe('/api/v1/products');
  });

  it('handles class-level @RequestMapping with value= syntax', async () => {
    const code = `
@RestController
@RequestMapping(value = "/api/v2")
public class ApiController {

    @GetMapping("/orders")
    public List<Order> orders() { return null; }
}
`;
    const routes = await parseRoutesFromJava(code, 'ApiController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/api/v2/orders');
  });

  // ============================================================
  // @RequestMapping at method level
  // ============================================================

  it('treats bare @RequestMapping without method as ANY', async () => {
    const code = `
@RestController
public class GenericController {

    @RequestMapping("/generic")
    public String handle() { return "ok"; }
}
`;
    const routes = await parseRoutesFromJava(code, 'GenericController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('ANY');
    expect(routes[0].path).toBe('/generic');
  });

  it('extracts HTTP method from @RequestMapping(method=RequestMethod.GET)', async () => {
    const code = `
@RestController
public class ExplicitMethodController {

    @RequestMapping(value = "/explicit", method = RequestMethod.GET)
    public String get() { return "ok"; }

    @RequestMapping(value = "/explicit", method = RequestMethod.POST)
    public String post() { return "ok"; }
}
`;
    const routes = await parseRoutesFromJava(code, 'ExplicitMethodController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/explicit');
    expect(routes[1].method).toBe('POST');
    expect(routes[1].path).toBe('/explicit');
  });

  // ============================================================
  // AUTH DETECTION
  // ============================================================

  it('detects @PreAuthorize method-level auth', async () => {
    const code = `
@RestController
public class SecureController {

    @GetMapping("/admin")
    @PreAuthorize("hasRole('ADMIN')")
    public AdminData getAdmin() { return null; }

    @GetMapping("/public")
    public PublicData getPublic() { return null; }
}
`;
    const routes = await parseRoutesFromJava(code, 'SecureController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].hasAuth).toBe(true);
    expect(routes[1].hasAuth).toBe(false);
  });

  it('detects class-level @PreAuthorize (inheritance to all methods)', async () => {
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
    const routes = await parseRoutesFromJava(code, 'AdminController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].hasAuth).toBe(true);
    expect(routes[1].hasAuth).toBe(true);
  });

  it('detects @Secured annotation for auth', async () => {
    const code = `
@RestController
public class SecuredController {

    @GetMapping("/protected")
    @Secured("ROLE_ADMIN")
    public String protectedEndpoint() { return "ok"; }
}
`;
    const routes = await parseRoutesFromJava(code, 'SecuredController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('detects @RolesAllowed annotation for auth', async () => {
    const code = `
@RestController
public class RolesAllowedController {

    @GetMapping("/manager")
    @RolesAllowed("MANAGER")
    public String managerEndpoint() { return "ok"; }
}
`;
    const routes = await parseRoutesFromJava(code, 'RolesAllowedController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  it('detects user-configured auth patterns in route window', async () => {
    const code = `
@RestController
public class CustomAuthController {

    @GetMapping("/custom")
    @MyCustomAuth
    public String custom() { return "ok"; }
}
`;
    const userPatterns = [...DEFAULT_PATTERNS, '@MyCustomAuth'];
    const routes = await parseRoutesFromJava(code, 'CustomAuthController.java', userPatterns);

    expect(routes).toHaveLength(1);
    expect(routes[0].hasAuth).toBe(true);
  });

  // ============================================================
  // CONTROLLER TYPES
  // ============================================================

  it('detects @Controller (not just @RestController)', async () => {
    const code = `
@Controller
public class ViewController {

    @GetMapping("/dashboard")
    public String dashboard() { return "dashboard"; }
}
`;
    const routes = await parseRoutesFromJava(code, 'ViewController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/dashboard');
  });

  it('skips non-controller classes (services, repositories)', async () => {
    const code = `
@Service
public class UserService {

    public User findById(Long id) { return null; }

    @Transactional
    public User save(User user) { return null; }
}
`;
    const routes = await parseRoutesFromJava(code, 'UserService.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(0);
  });

  it('handles multiple controllers in the same file', async () => {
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
    const routes = await parseRoutesFromJava(code, 'MultiController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/api/users');
    expect(routes[1].path).toBe('/api/products');
  });

  // ============================================================
  // PATH VARIATIONS
  // ============================================================

  it('handles empty path on @GetMapping (uses class-level only)', async () => {
    const code = `
@RestController
@RequestMapping("/api/users")
public class UserController {

    @GetMapping
    public List<User> list() { return null; }
}
`;
    const routes = await parseRoutesFromJava(code, 'UserController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/api/users');
  });

  it('handles value= syntax on @GetMapping', async () => {
    const code = `
@RestController
public class ValueSyntaxController {

    @GetMapping(value = "/value-test")
    public String test() { return "ok"; }
}
`;
    const routes = await parseRoutesFromJava(code, 'ValueSyntaxController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/value-test');
  });

  it('handles path= syntax on @PostMapping', async () => {
    const code = `
@RestController
public class PathSyntaxController {

    @PostMapping(path = "/path-test")
    public String test() { return "ok"; }
}
`;
    const routes = await parseRoutesFromJava(code, 'PathSyntaxController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/path-test');
  });

  // ============================================================
  // FILESYSTEM-BASED TESTS (scanSpringBoot)
  // ============================================================

  it('scanSpringBoot scans a directory of .java files', async () => {
    const dir = makeTmpDir();
    mkdirSync(path.join(dir, 'src', 'main', 'java', 'com', 'example'), { recursive: true });

    writeFileSync(
      path.join(dir, 'src', 'main', 'java', 'com', 'example', 'UserController.java'),
      `package com.example;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/users")
public class UserController {

    @GetMapping
    public List<User> list() { return null; }

    @PostMapping
    public User create(@RequestBody User user) { return null; }
}
`,
    );

    // Add a non-controller file to verify it's filtered out
    writeFileSync(
      path.join(dir, 'src', 'main', 'java', 'com', 'example', 'UserService.java'),
      `package com.example;

import org.springframework.stereotype.Service;

@Service
public class UserService {
    public User findById(Long id) { return null; }
}
`,
    );

    const routes = await scanSpringBoot(dir, [], DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    expect(routes[0].path).toBe('/api/users');
    expect(routes[0].method).toBe('GET');
    expect(routes[1].path).toBe('/api/users');
    expect(routes[1].method).toBe('POST');
  });

  it('scanSpringBoot returns empty array when no .java files', async () => {
    const dir = makeTmpDir();
    writeFileSync(path.join(dir, 'README.md'), '# Not a Java project');
    const routes = await scanSpringBoot(dir, [], DEFAULT_PATTERNS);
    expect(routes).toHaveLength(0);
  });

  it('scanSpringBoot ignores target/ and build/ directories', async () => {
    const dir = makeTmpDir();
    mkdirSync(path.join(dir, 'target', 'classes'), { recursive: true });
    mkdirSync(path.join(dir, 'src', 'main', 'java'), { recursive: true });

    // This file in target/ should be ignored (compiled output)
    writeFileSync(
      path.join(dir, 'target', 'classes', 'GeneratedController.class.java'),
      `@RestController
public class GeneratedController {
    @GetMapping("/should-not-appear")
    public String test() { return "ok"; }
}
`,
    );

    // This file in src/ should be scanned
    writeFileSync(
      path.join(dir, 'src', 'main', 'java', 'RealController.java'),
      `@RestController
public class RealController {
    @GetMapping("/real")
    public String test() { return "ok"; }
}
`,
    );

    const routes = await scanSpringBoot(dir, [], DEFAULT_PATTERNS);
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/real');
  });

  // ============================================================
  // LINE NUMBERS
  // ============================================================

  it('records correct line number for each route', async () => {
    const code = `
package com.example;

import org.springframework.web.bind.annotation.*;

@RestController
public class LineNumberController {

    @GetMapping("/first")
    public String first() { return "ok"; }

    @GetMapping("/second")
    public String second() { return "ok"; }
}
`;
    const routes = await parseRoutesFromJava(code, 'LineNumberController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(2);
    // Line 9 is @GetMapping("/first") — 1-indexed
    expect(routes[0].line).toBe(9);
    // Line 12 is @GetMapping("/second")
    expect(routes[1].line).toBe(12);
  });

  // ============================================================
  // REAL-WORLD SCENARIOS
  // ============================================================

  it('parses a realistic Spring Boot controller with mixed auth', async () => {
    const code = `
package com.example.bank;

import org.springframework.web.bind.annotation.*;
import org.springframework.security.access.prepost.PreAuthorize;

@RestController
@RequestMapping("/api/v1/accounts")
public class AccountController {

    @GetMapping
    public List<Account> listAccounts() {
        return accountService.findAll();
    }

    @GetMapping("/{id}")
    public Account getAccount(@PathVariable Long id) {
        return accountService.findById(id);
    }

    @PostMapping
    @PreAuthorize("hasRole('TELLER')")
    public Account createAccount(@RequestBody Account account) {
        return accountService.save(account);
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasRole('MANAGER')")
    public void deleteAccount(@PathVariable Long id) {
        accountService.delete(id);
    }
}
`;
    const routes = await parseRoutesFromJava(code, 'AccountController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(4);
    expect(routes[0].path).toBe('/api/v1/accounts');
    expect(routes[0].method).toBe('GET');
    expect(routes[0].hasAuth).toBe(false);
    expect(routes[1].path).toBe('/api/v1/accounts/{id}');
    expect(routes[1].method).toBe('GET');
    expect(routes[1].hasAuth).toBe(false);
    expect(routes[2].path).toBe('/api/v1/accounts');
    expect(routes[2].method).toBe('POST');
    expect(routes[2].hasAuth).toBe(true); // @PreAuthorize
    expect(routes[3].path).toBe('/api/v1/accounts/{id}');
    expect(routes[3].method).toBe('DELETE');
    expect(routes[3].hasAuth).toBe(true); // @PreAuthorize
  });

  // ============================================================
  // v1.x: @ResponseBody between visibility keyword and return type
  // ============================================================
  //
  // Bug: when a Spring Boot method had @ResponseBody (or any other
  // annotation) BETWEEN the visibility keyword and the return type, the
  // old method-signature regex (`/\b(?:public|private|protected)\s+\S+\s+(\w+)\s*\(/`)
  // would match `\S+` against `@ResponseBody` and `(\w+)` against the
  // return type, leaving the method name as `unknown()` in the log.
  //
  // Real-world example from the Spring MVC vet-clinic sample:
  //   public @ResponseBody Vets showResourcesVetList() { ... }

  it('extracts method name when @ResponseBody appears before return type', async () => {
    const code = `
@RestController
@RequestMapping("/api/vets")
public class VetController {

    @GetMapping("/vets")
    public @ResponseBody Vets showResourcesVetList() {
        return null;
    }
}
`;
    const routes = await parseRoutesFromJava(code, 'VetController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/api/vets/vets');
  });

  it('extracts method name when multiple annotations precede return type', async () => {
    // Same bug class — handle the general case of N annotations between
    // `public` and the return type.
    const code = `
@RestController
public class MultiAnnoController {

    @GetMapping("/multi")
    public @ResponseBody @Validated Result multi() {
        return null;
    }
}
`;
    const routes = await parseRoutesFromJava(code, 'MultiAnnoController.java', DEFAULT_PATTERNS);

    expect(routes).toHaveLength(1);
    expect(routes[0].method).toBe('GET');
    expect(routes[0].path).toBe('/multi');
  });
});
